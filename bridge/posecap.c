// posecap: Luma Ultra の姿勢を CSV に記録する（ステップ1「ブレとズレの計測」専用）。
// ブラウザへ流すのは posebridge.c。SDK の手順は carina.c で共有している。

#include <stdint.h>
#include <stdatomic.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <signal.h>
#include <time.h>
#include <math.h>
#include <pthread.h>
#include <libgen.h>
#include <limits.h>
#include <sys/stat.h>
#include <unistd.h>

#include "carina.h"

#define now_s carina_now

// ---- SDK コールバック → 記録スレッドの受け渡し ----------------------------------
// コールバックの中でファイル I/O をすると SDK のスレッドを止めるので、
// 単一生産者・単一消費者のリングに積んで、メインループで書き出す。

#define RING_CAP 65536u  // IMU が 1kHz でも 1 分ぶん溜まる

typedef struct {
    double sdk_t;
    double host_t;
    float v[7];
} sample_t;

typedef struct {
    sample_t buf[RING_CAP];
    _Atomic size_t head;
    _Atomic size_t tail;
    _Atomic uint64_t total;
    _Atomic uint64_t dropped;
} ring_t;

static ring_t g_vio, g_imu, g_vsync;

static void ring_push(ring_t* r, double sdk_t, const float* v, int n)
{
    atomic_fetch_add_explicit(&r->total, 1, memory_order_relaxed);
    size_t h = atomic_load_explicit(&r->head, memory_order_relaxed);
    size_t t = atomic_load_explicit(&r->tail, memory_order_acquire);
    if (h - t >= RING_CAP) {
        atomic_fetch_add_explicit(&r->dropped, 1, memory_order_relaxed);
        return;
    }
    sample_t* s = &r->buf[h & (RING_CAP - 1)];
    s->sdk_t = sdk_t;
    s->host_t = now_s();
    memset(s->v, 0, sizeof s->v);
    if (v) memcpy(s->v, v, (size_t)n * sizeof(float));
    atomic_store_explicit(&r->head, h + 1, memory_order_release);
}

static void ring_drain(ring_t* r, FILE* f, int n)
{
    size_t t = atomic_load_explicit(&r->tail, memory_order_relaxed);
    size_t h = atomic_load_explicit(&r->head, memory_order_acquire);
    for (; t != h; t++) {
        const sample_t* s = &r->buf[t & (RING_CAP - 1)];
        fprintf(f, "%.6f,%.6f", s->host_t, s->sdk_t);
        for (int i = 0; i < n; i++) fprintf(f, ",%.7g", s->v[i]);
        fputc('\n', f);
    }
    atomic_store_explicit(&r->tail, t, memory_order_release);
}

static void on_vio_pose(float* pose, double ts) { ring_push(&g_vio, ts, pose, 7); }
static void on_imu(float* imu, double ts) { ring_push(&g_imu, ts, imu, 6); }
static void on_vsync(double ts) { ring_push(&g_vsync, ts, NULL, 0); }

static FILE* g_sdk_log;
static void on_sdk_log(int level, const char* tag, const char* msg)
{
    if (g_sdk_log) fprintf(g_sdk_log, "%.6f [%d] %s: %s\n", now_s(), level, tag ? tag : "", msg ? msg : "");
}

// ---- 印（Enter キー） -----------------------------------------------------------
// ズレの計測では「出発点」と「戻った時点」の姿勢を比べるので、その瞬間を記録する。

static _Atomic int g_mark;
// 不安定な間の位置は SDK が出す決まった値で、ズレの基準にならない。印を押した時点で気づけるようにする。
static _Atomic int g_pose_ok;
static FILE* g_marks;
static pthread_mutex_t g_marks_mtx = PTHREAD_MUTEX_INITIALIZER;

static void* mark_thread(void* arg)
{
    (void)arg;
    char line[256];
    while (fgets(line, sizeof line, stdin)) {
        line[strcspn(line, "\r\n")] = 0;
        for (char* p = line; *p; p++)
            if (*p == ',' || *p == '"') *p = ' ';
        int n = atomic_fetch_add(&g_mark, 1) + 1;
        pthread_mutex_lock(&g_marks_mtx);
        if (g_marks) {
            fprintf(g_marks, "%.6f,%d,%s\n", now_s(), n, line);
            fflush(g_marks);
        }
        pthread_mutex_unlock(&g_marks_mtx);
        if (atomic_load(&g_pose_ok))
            fprintf(stderr, "== 印 %d %s\n", n, line);
        else
            fprintf(stderr, "== 印 %d %s ※いまは「不安定」。この印は基準に使えない。「安定」になってから押し直す\n", n, line);
    }
    return NULL;
}

// ---- 表示用の角度 -----------------------------------------------------------------
// Three.js の Euler 'YXZ' と同じ分解にして、後で画面の値と見比べられるようにする。

static void quat_to_ypr_deg(const float* p, double* yaw, double* pitch, double* roll)
{
    double w = p[3], x = p[4], y = p[5], z = p[6];
    double m13 = 2 * (x * z + w * y), m33 = 1 - 2 * (x * x + y * y);
    double m21 = 2 * (x * y + w * z), m22 = 1 - 2 * (x * x + z * z);
    double m23 = 2 * (y * z - w * x);
    double s = -m23;
    if (s > 1) s = 1;
    if (s < -1) s = -1;
    const double k = 180.0 / M_PI;
    *pitch = asin(s) * k;
    *yaw = atan2(m13, m33) * k;
    *roll = atan2(m21, m22) * k;
}

// ---- 本体 ---------------------------------------------------------------------------

static volatile sig_atomic_t g_stop;
static void on_signal(int sig) { (void)sig; g_stop = 1; }

static void usage(void)
{
    fprintf(stderr,
            "使い方: posecap [--secs N] [--hz N] [--predict 秒] [--dof 6|3] [--label 名前] [--pid 0xNNNN] [--out DIR]\n"
            "  --secs N      N 秒で終了（既定 0 = Ctrl-C まで）\n"
            "  --hz N        姿勢を読む頻度（既定 120）\n"
            "  --predict X   先読み X を渡した姿勢も同時に記録する（単位の確認用）\n"
            "  --dof 6|3     既定 6\n"
            "  --label 名前  記録フォルダ名に付ける\n"
            "記録中に Enter を押すと印が付く（文字を打ってから Enter で名前付き）。\n");
}

static FILE* open_csv(const char* dir, const char* name, const char* header)
{
    char path[PATH_MAX];
    snprintf(path, sizeof path, "%s/%s", dir, name);
    FILE* f = fopen(path, "w");
    if (!f) {
        perror(path);
        exit(1);
    }
    fprintf(f, "%s\n", header);
    return f;
}

int main(int argc, char** argv)
{
    double secs = 0, hz = 120, predict = 0;
    bool use_predict = false;
    int dof = 6, pid = -1;
    const char* label = NULL;
    const char* out = NULL;

    for (int i = 1; i < argc; i++) {
        const char* a = argv[i];
        const char* v = (i + 1 < argc) ? argv[i + 1] : NULL;
        if (!strcmp(a, "--secs") && v) secs = atof(argv[++i]);
        else if (!strcmp(a, "--hz") && v) hz = atof(argv[++i]);
        else if (!strcmp(a, "--predict") && v) { predict = atof(argv[++i]); use_predict = true; }
        else if (!strcmp(a, "--dof") && v) dof = atoi(argv[++i]);
        else if (!strcmp(a, "--label") && v) label = argv[++i];
        else if (!strcmp(a, "--pid") && v) pid = (int)strtol(argv[++i], NULL, 0);
        else if (!strcmp(a, "--out") && v) out = argv[++i];
        else { usage(); return 2; }
    }
    if (hz <= 0 || (dof != 6 && dof != 3)) { usage(); return 2; }

    if (pid < 0) pid = carina_find_pid();
    if (pid < 0) {
        fprintf(stderr, "VITURE のグラスが USB に見つからない。接続を確認して。\n");
        return 1;
    }

    // 既定の出力先は bridge/logs（実行ファイルは bridge/build にある）。
    char logs_dir[PATH_MAX];
    if (out) snprintf(logs_dir, sizeof logs_dir, "%s", out);
    else {
        char exe[PATH_MAX];
        if (!realpath(argv[0], exe)) snprintf(exe, sizeof exe, "./posecap");
        snprintf(logs_dir, sizeof logs_dir, "%s/../logs", dirname(exe));
    }
    mkdir(logs_dir, 0755);
    char stamp[32];
    time_t wall = time(NULL);
    strftime(stamp, sizeof stamp, "%Y%m%d-%H%M%S", localtime(&wall));
    char dir[PATH_MAX];
    snprintf(dir, sizeof dir, "%s/%s%s%s", logs_dir, stamp, label ? "-" : "", label ? label : "");
    if (mkdir(dir, 0755) != 0) { perror(dir); return 1; }

    char path[PATH_MAX];
    snprintf(path, sizeof path, "%s/sdk.log", dir);
    g_sdk_log = fopen(path, "w");
    xr_device_provider_set_log_hook(on_sdk_log);
    xr_device_provider_set_log_level(LOG_LEVEL_INFO);

    carina_t dev;
    int rc = carina_open(&dev, pid, dof == 6, on_vio_pose, on_vsync, on_imu);
    if (rc != VITURE_GLASSES_SUCCESS) {
        fprintf(stderr, "グラスを開けない: %d（SpaceWalker など別のアプリが使っていないか確認して）\n", rc);
        return 1;
    }
    XRDeviceProviderHandle h = dev.h;
    const char* market = dev.market;
    const char* fw = dev.firmware;
    int display_mode = dev.display_mode;
    fprintf(stderr, "見つかった: %s (PID 0x%04X), SDK %s\n", market, pid, carina_sdk_version());

    snprintf(path, sizeof path, "%s/meta.txt", dir);
    FILE* meta = fopen(path, "w");
    if (meta) {
        fprintf(meta, "device=%s\npid=0x%04X\nsdk=%s\nfirmware=%s\ndisplay_mode=0x%02X\n", market, pid,
                carina_sdk_version(), fw, display_mode);
        fprintf(meta, "dof=%d\nhz=%g\npredict=%s%g\nstart_host_t=%.6f\nstart_wall=%s\n", dof, hz,
                use_predict ? "" : "none:", predict, now_s(), stamp);
        fprintf(meta, "args=");
        for (int i = 1; i < argc; i++) fprintf(meta, "%s%s", i > 1 ? " " : "", argv[i]);
        fprintf(meta, "\n");
        fclose(meta);
    }

    FILE* poll = open_csv(dir, "poll.csv",
                          use_predict ? "host_t,rc,status,px,py,pz,qw,qx,qy,qz,mark,prc,pstatus,ppx,ppy,ppz,pqw,pqx,pqy,pqz"
                                      : "host_t,rc,status,px,py,pz,qw,qx,qy,qz,mark");
    FILE* vio = open_csv(dir, "vio.csv", "host_t,sdk_t,px,py,pz,qw,qx,qy,qz");
    FILE* imu = open_csv(dir, "imu.csv", "host_t,sdk_t,ax,ay,az,gx,gy,gz");
    FILE* vsync = open_csv(dir, "vsync.csv", "host_t,sdk_t");
    g_marks = open_csv(dir, "marks.csv", "host_t,mark,label");

    signal(SIGINT, on_signal);
    signal(SIGTERM, on_signal);
    pthread_t mt;
    pthread_create(&mt, NULL, mark_thread, NULL);
    pthread_detach(mt);

    fprintf(stderr,
            "記録先: %s\n表示モード: 0x%02X  ファーム: %s\nEnter で印、Ctrl-C で終了。\n"
            "1秒ごとの表示: 状態 / VIO の頻度 / 位置 cm（x 右, y 上, z 後ろ）/ 向き 度（yaw, pitch, roll）\n",
            dir, display_mode, fw);

    const double period = 1.0 / hz;
    double t0 = now_s(), next = t0, last_report = t0;
    uint64_t polls = 0, unstable = 0, errors = 0;
    uint64_t vio_at = 0;
    float p[7] = {0}, q[7] = {0};

    while (!g_stop) {
        double t = now_s();
        int st = 1;
        int prc = xr_device_provider_get_gl_pose_carina(h, p, 0.0, &st);
        atomic_store(&g_pose_ok, prc == VITURE_GLASSES_SUCCESS && st == 0);
        fprintf(poll, "%.6f,%d,%d,%.7g,%.7g,%.7g,%.7g,%.7g,%.7g,%.7g,%d", t, prc, st, p[0], p[1], p[2], p[3], p[4],
                p[5], p[6], atomic_load(&g_mark));
        if (use_predict) {
            // 単位を確かめるための値なので、carina_get_pose の単位変換を通さずそのまま渡す。
            int qst = 1;
            int qrc = xr_device_provider_get_gl_pose_carina(h, q, predict, &qst);
            fprintf(poll, ",%d,%d,%.7g,%.7g,%.7g,%.7g,%.7g,%.7g,%.7g", qrc, qst, q[0], q[1], q[2], q[3], q[4], q[5],
                    q[6]);
        }
        fputc('\n', poll);
        polls++;
        if (prc != VITURE_GLASSES_SUCCESS) errors++;
        else if (st != 0) unstable++;

        ring_drain(&g_vio, vio, 7);
        ring_drain(&g_imu, imu, 6);
        ring_drain(&g_vsync, vsync, 0);

        if (t - last_report >= 1.0) {
            double dt = t - last_report;
            uint64_t nv = atomic_load(&g_vio.total);
            double yaw, pitch, roll;
            quat_to_ypr_deg(p, &yaw, &pitch, &roll);
            uint64_t drops = atomic_load(&g_vio.dropped) + atomic_load(&g_imu.dropped) + atomic_load(&g_vsync.dropped);
            char drop_note[32] = "";
            if (drops) snprintf(drop_note, sizeof drop_note, " 欠落%llu", (unsigned long long)drops);
            // \r で同じ行を上書きすると、端末の幅を超えた行が折り返して崩れる。1秒ごとに改行する。
            fprintf(stderr, "[%3.0fs] %s VIO%3.0fHz 位置 %+6.1f %+6.1f %+6.1f 向き %+6.1f %+5.1f %+6.1f%s\n",
                    t - t0, prc != 0 ? "エラー" : (st == 0 ? "安定  " : "不安定"), (nv - vio_at) / dt, p[0] * 100,
                    p[1] * 100, p[2] * 100, yaw, pitch, roll, drop_note);
            vio_at = nv;
            last_report = t;
            fflush(poll);
        }

        if (secs > 0 && t - t0 >= secs) break;
        next += period;
        double sl = next - now_s();
        if (sl > 0) {
            struct timespec ts = {(time_t)sl, (long)((sl - (time_t)sl) * 1e9)};
            nanosleep(&ts, NULL);
        } else {
            next = now_s();  // 遅れを取り戻そうと連続で読むと、計測した間隔が歪むので捨てる
        }
    }

    // SDK の終了処理の中で落ちることがある（監視スレッドが、閉じた USB を読みに行く。2026-12-23 に 1 回）。
    // 記録を失わないよう、こちらのファイルを先に閉じてから SDK を閉じる。閉じたあとのコールバックはリングに溜まるだけ。
    ring_drain(&g_vio, vio, 7);
    ring_drain(&g_imu, imu, 6);
    ring_drain(&g_vsync, vsync, 0);
    fclose(poll);
    fclose(vio);
    fclose(imu);
    fclose(vsync);
    pthread_mutex_lock(&g_marks_mtx);
    fclose(g_marks);
    g_marks = NULL;
    pthread_mutex_unlock(&g_marks_mtx);
    if (g_sdk_log) fflush(g_sdk_log);
    fprintf(stderr, "\n終了: 読取 %llu 回（エラー %llu、不安定 %llu）\n記録先: %s\n", (unsigned long long)polls,
            (unsigned long long)errors, (unsigned long long)unstable, dir);

    carina_close(&dev);
    xr_device_provider_set_log_hook(NULL);
    if (g_sdk_log) fclose(g_sdk_log);
    return 0;
}
