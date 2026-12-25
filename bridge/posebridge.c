// posebridge: Luma Ultra の頭の姿勢を WebSocket でブラウザへ流す。設計は docs/bridge-design.md。

#include <arpa/inet.h>
#include <errno.h>
#include <fcntl.h>
#include <math.h>
#include <netinet/in.h>
#include <netinet/tcp.h>
#include <signal.h>
#include <stdarg.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include <sys/event.h>
#include <sys/socket.h>
#include <sys/types.h>
#include <unistd.h>

#include <CommonCrypto/CommonDigest.h>

#include "carina.h"

#define MAX_CLIENTS 16
#define INBUF 8192  // クライアントから届くのは短い制御メッセージだけ
#define OUTBUF 65536
#define MAX_ORIGINS 8
#define HANDSHAKE_TIMEOUT_S 5.0
#define PROTOCOL_VERSION 1

enum { TIMER_PUBLISH = 1, TIMER_HOUSEKEEP = 2 };

typedef enum { C_FREE = 0, C_HANDSHAKE, C_OPEN } cstate_t;

typedef struct {
    int fd;
    cstate_t st;
    double since;
    char in[INBUF + 1];  // +1 はハンドシェイクを文字列として読むための終端
    size_t in_len;
    char out[OUTBUF];
    size_t out_len;
    size_t out_off;
    bool want_write;
    bool closing;  // 送り残しを出し切ったら閉じる
    double predict;
    char peer[32];
} client_t;

static client_t g_cl[MAX_CLIENTS];
static int g_kq = -1;
static int g_listen = -1;

static struct {
    int port;
    double hz;
    bool fake;
    bool six_dof;
    bool verbose;
    const char* origins[MAX_ORIGINS];
    int n_origins;
} g_opt = {.port = 8765, .hz = 250, .six_dof = true};

static carina_t g_dev;
static bool g_dev_open;
static int g_fail_ticks;  // 姿勢の読み取りが続けて失敗した送信回数

static double g_fake_t0;
static double g_fake_yaw0;  // recenter で原点を移すためのオフセット
static double g_fake_pos0[3];

static void logf_(const char* fmt, ...) __attribute__((format(printf, 1, 2)));
static void logf_(const char* fmt, ...)
{
    va_list ap;
    va_start(ap, fmt);
    fprintf(stderr, "[%.3f] ", carina_now());
    vfprintf(stderr, fmt, ap);
    fputc('\n', stderr);
    va_end(ap);
}

static void kq_set(int fd, int filter, int flags, client_t* c)
{
    struct kevent ev;
    EV_SET(&ev, fd, filter, flags, 0, 0, c);
    if (kevent(g_kq, &ev, 1, NULL, 0, NULL) < 0) logf_("kevent: %s", strerror(errno));
}

// ---- 送信 -----------------------------------------------------------------------------

static void client_close(client_t* c)
{
    if (c->st == C_FREE) return;
    if (g_opt.verbose || c->st == C_OPEN) logf_("切断 %s", c->peer);
    close(c->fd);  // 閉じた fd の kevent は自動で消える
    memset(c, 0, sizeof *c);
    c->fd = -1;
}

// 送れなかった分だけ c->out に残し、書き込めるようになったら続きを送る。
static void raw_send(client_t* c, const void* data, size_t len)
{
    if (c->st == C_FREE) return;
    const char* p = data;
    if (c->out_len == 0) {
        ssize_t n = send(c->fd, p, len, 0);
        if (n < 0) {
            if (errno != EAGAIN && errno != EWOULDBLOCK) {
                client_close(c);
                return;
            }
            n = 0;
        }
        p += n;
        len -= (size_t)n;
        if (len == 0) return;
    }
    if (c->out_len + len > sizeof c->out) {
        // 姿勢は詰まっている間は送らないので、ここに来るのは相手が読まずに止まっているとき。
        logf_("送信が詰まったので切断 %s", c->peer);
        client_close(c);
        return;
    }
    memcpy(c->out + c->out_len, p, len);
    c->out_len += len;
    if (!c->want_write) {
        kq_set(c->fd, EVFILT_WRITE, EV_ADD | EV_ENABLE, c);
        c->want_write = true;
    }
}

static void flush_out(client_t* c)
{
    while (c->out_off < c->out_len) {
        ssize_t n = send(c->fd, c->out + c->out_off, c->out_len - c->out_off, 0);
        if (n < 0) {
            if (errno == EAGAIN || errno == EWOULDBLOCK) return;
            client_close(c);
            return;
        }
        c->out_off += (size_t)n;
    }
    c->out_off = c->out_len = 0;
    if (c->want_write) {
        kq_set(c->fd, EVFILT_WRITE, EV_DISABLE, c);
        c->want_write = false;
    }
    if (c->closing) client_close(c);
}

static void ws_send(client_t* c, int opcode, const void* data, size_t len)
{
    unsigned char frame[4 + 1024];
    size_t h = 0;
    if (len > sizeof frame - 4) return;  // このブリッジが送るメッセージは 1KB 未満
    frame[h++] = (unsigned char)(0x80 | opcode);
    if (len < 126) {
        frame[h++] = (unsigned char)len;
    } else {
        frame[h++] = 126;
        frame[h++] = (unsigned char)(len >> 8);
        frame[h++] = (unsigned char)len;
    }
    memcpy(frame + h, data, len);
    raw_send(c, frame, h + len);
}

static void ws_text(client_t* c, const char* s) { ws_send(c, 0x1, s, strlen(s)); }

static void ws_close(client_t* c, uint16_t code)
{
    unsigned char b[2] = {(unsigned char)(code >> 8), (unsigned char)code};
    ws_send(c, 0x8, b, 2);
    c->closing = true;
    if (c->st != C_FREE && c->out_len == 0) client_close(c);
}

static void broadcast(const char* s)
{
    for (int i = 0; i < MAX_CLIENTS; i++)
        if (g_cl[i].st == C_OPEN && !g_cl[i].closing) ws_text(&g_cl[i], s);
}

static void json_escape(char* out, size_t n, const char* in)
{
    size_t o = 0;
    for (; *in && o + 7 < n; in++) {
        unsigned char ch = (unsigned char)*in;
        if (ch == '"' || ch == '\\') {
            out[o++] = '\\';
            out[o++] = (char)ch;
        } else if (ch < 0x20) {
            o += (size_t)snprintf(out + o, n - o, "\\u%04x", ch);
        } else {
            out[o++] = (char)ch;
        }
    }
    out[o] = 0;
}

static void device_msg(char* buf, size_t n)
{
    char dev[128], fw[256];
    bool on = g_opt.fake || g_dev_open;
    json_escape(dev, sizeof dev, g_opt.fake ? "fake" : (g_dev_open ? g_dev.market : ""));
    json_escape(fw, sizeof fw, g_dev_open ? g_dev.firmware : "");
    snprintf(buf, n, "{\"type\":\"device\",\"state\":\"%s\",\"device\":\"%s\",\"firmware\":\"%s\"}",
             on ? "connected" : "searching", dev, fw);
}

static void send_hello(client_t* c)
{
    char buf[512];
    snprintf(buf, sizeof buf,
             "{\"type\":\"hello\",\"version\":%d,\"source\":\"%s\",\"sdk\":\"%s\",\"rate\":%g,"
             "\"clock\":\"CLOCK_UPTIME_RAW\"}",
             PROTOCOL_VERSION, g_opt.fake ? "fake" : "device", carina_sdk_version(), g_opt.hz);
    ws_text(c, buf);
    device_msg(buf, sizeof buf);
    ws_text(c, buf);
}

// ---- 姿勢 -------------------------------------------------------------------------------

// グラスなしで Web 側を作るための、ゆっくり動く姿勢。先読みの確認にも使えるよう、時刻の式で出す。
static void fake_raw(double t, double* yaw, double* pitch, double pos[3])
{
    double s = t - g_fake_t0;
    *yaw = 0.5 * sin(2 * M_PI * 0.1 * s);
    *pitch = 0.15 * sin(2 * M_PI * 0.07 * s);
    pos[0] = 0.10 * sin(2 * M_PI * 0.05 * s);
    pos[1] = 0.03 * sin(2 * M_PI * 0.11 * s);
    pos[2] = 0.05 * cos(2 * M_PI * 0.05 * s);
}

static void fake_pose(double t, float pose[7])
{
    double yaw, pitch, pos[3];
    fake_raw(t, &yaw, &pitch, pos);
    yaw -= g_fake_yaw0;
    for (int i = 0; i < 3; i++) pose[i] = (float)(pos[i] - g_fake_pos0[i]);
    // yaw（Y 軸）のあと pitch（X 軸）。Three.js の Euler 'YXZ' と同じ順。
    double cy = cos(yaw / 2), sy = sin(yaw / 2), cp = cos(pitch / 2), sp = sin(pitch / 2);
    pose[3] = (float)(cy * cp);
    pose[4] = (float)(cy * sp);
    pose[5] = (float)(sy * cp);
    pose[6] = (float)(-sy * sp);
}

static int read_pose(double t, double predict, float pose[7], int* status)
{
    if (g_opt.fake) {
        fake_pose(t + predict, pose);
        *status = 0;
        return 0;
    }
    if (!g_dev_open) return -1;
    return carina_get_pose(&g_dev, pose, predict, status);
}

static void publish(void)
{
    double t = carina_now();
    // 同じ先読み時間のクライアントには同じ値を送り、SDK を呼ぶ回数を減らす。
    double last_predict = -1;
    float pose[7] = {0};
    int status = 1, rc = -1;
    bool tried = false, ok = false;

    for (int i = 0; i < MAX_CLIENTS; i++) {
        client_t* c = &g_cl[i];
        if (c->st != C_OPEN || c->closing || c->out_len > 0) continue;  // 詰まっている相手に古い姿勢を溜めない
        if (c->predict != last_predict) {
            rc = read_pose(t, c->predict, pose, &status);
            last_predict = c->predict;
            tried = true;
            if (rc == 0) ok = true;
        }
        if (rc != 0) continue;
        char buf[384];
        snprintf(buf, sizeof buf,
                 "{\"type\":\"pose\",\"t\":%.6f,\"position\":[%.6f,%.6f,%.6f],\"quaternion\":[%.7f,%.7f,%.7f,%.7f],"
                 "\"status\":%d,\"predict\":%.4f}",
                 t, pose[0], pose[1], pose[2], pose[4], pose[5], pose[6], pose[3], status, c->predict);
        ws_text(c, buf);
    }
    if (g_dev_open && tried) g_fail_ticks = ok ? 0 : g_fail_ticks + 1;
}

static void recenter(void)
{
    if (g_opt.fake) {
        fake_raw(carina_now(), &g_fake_yaw0, &(double){0}, g_fake_pos0);
        logf_("原点を合わせ直した（偽データ）");
        return;
    }
    if (!g_dev_open) return;
    float p[7];
    int st;
    if (carina_get_pose(&g_dev, p, 0.0, &st) != 0) return;
    int rc = xr_device_provider_reset_origin_carina(g_dev.h, p);
    logf_("原点を合わせ直した: %d", rc);
}

// ---- 機器 ---------------------------------------------------------------------------------

static void device_changed(void)
{
    char buf[512];
    device_msg(buf, sizeof buf);
    broadcast(buf);
}

static void device_lost(const char* why)
{
    logf_("グラスを見失った（%s）。探し直す", why);
    carina_close(&g_dev);
    g_dev_open = false;
    g_fail_ticks = 0;
    device_changed();
}

static void housekeep(void)
{
    double now = carina_now();
    for (int i = 0; i < MAX_CLIENTS; i++)
        if (g_cl[i].st == C_HANDSHAKE && now - g_cl[i].since > HANDSHAKE_TIMEOUT_S) client_close(&g_cl[i]);

    if (g_opt.fake) return;
    int pid = carina_find_pid();
    if (g_dev_open) {
        if (pid < 0) device_lost("USB から消えた");
        else if (g_fail_ticks >= (int)g_opt.hz) device_lost("読み取りが 1 秒続けて失敗");
        return;
    }
    if (pid < 0) return;
    // initialize に 1.5 秒ほどかかり、その間イベントループは止まる。送る姿勢がない時間なので許容する。
    int rc = carina_open(&g_dev, pid, g_opt.six_dof, NULL, NULL, NULL);
    if (rc != 0) {
        logf_("グラスを開けない: %d（SpaceWalker など別のアプリが使っていないか確認して）", rc);
        return;
    }
    g_dev_open = true;
    g_fail_ticks = 0;
    logf_("接続: %s (PID 0x%04X) ファーム %s 表示モード 0x%02X", g_dev.market, g_dev.pid, g_dev.firmware,
          g_dev.display_mode);
    device_changed();
}

// ---- ハンドシェイク -------------------------------------------------------------------------

static void base64(const unsigned char* in, size_t n, char* out)
{
    static const char* tbl = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    size_t o = 0;
    for (size_t i = 0; i < n; i += 3) {
        uint32_t v = (uint32_t)in[i] << 16;
        if (i + 1 < n) v |= (uint32_t)in[i + 1] << 8;
        if (i + 2 < n) v |= in[i + 2];
        out[o++] = tbl[(v >> 18) & 63];
        out[o++] = tbl[(v >> 12) & 63];
        out[o++] = i + 1 < n ? tbl[(v >> 6) & 63] : '=';
        out[o++] = i + 2 < n ? tbl[v & 63] : '=';
    }
    out[o] = 0;
}

// 1: 見つかった, 0: ない, -1: 長すぎる（「ない」と区別しないと、長い Origin で検査をすり抜けられる）
static int header_value(const char* req, const char* name, char* out, size_t n)
{
    size_t nl = strlen(name);
    const char* p = strstr(req, "\r\n");
    while (p) {
        p += 2;
        const char* eol = strstr(p, "\r\n");
        if (!eol || eol == p) return 0;
        if ((size_t)(eol - p) > nl && strncasecmp(p, name, nl) == 0 && p[nl] == ':') {
            const char* v = p + nl + 1;
            while (*v == ' ' || *v == '\t') v++;
            size_t len = (size_t)(eol - v);
            while (len && (v[len - 1] == ' ' || v[len - 1] == '\t')) len--;
            if (len >= n) return -1;
            memcpy(out, v, len);
            out[len] = 0;
            return 1;
        }
        p = eol;
    }
    return 0;
}

static bool origin_ok(const char* o)
{
    for (int i = 0; i < g_opt.n_origins; i++)
        if (!strcmp(o, g_opt.origins[i])) return true;
    const char* hosts[] = {"http://localhost", "http://127.0.0.1"};
    for (size_t i = 0; i < sizeof hosts / sizeof hosts[0]; i++) {
        size_t n = strlen(hosts[i]);
        if (strncmp(o, hosts[i], n) != 0) continue;
        const char* r = o + n;
        if (*r == 0) return true;
        if (*r++ != ':' || *r == 0) continue;
        while (*r >= '0' && *r <= '9') r++;
        if (*r == 0) return true;
    }
    return false;
}

static void http_reply(client_t* c, const char* status, const char* body)
{
    char buf[512];
    int n = snprintf(buf, sizeof buf,
                     "HTTP/1.1 %s\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: %zu\r\n"
                     "Connection: close\r\n\r\n%s",
                     status, strlen(body), body);
    c->closing = true;
    raw_send(c, buf, (size_t)n);
    if (c->st != C_FREE && c->out_len == 0) client_close(c);
}

static void handshake(client_t* c)
{
    char* end = strstr(c->in, "\r\n\r\n");
    if (!end) {
        if (c->in_len >= INBUF) http_reply(c, "431 Request Header Fields Too Large", "too large\n");
        return;
    }
    size_t req_len = (size_t)(end - c->in) + 4;
    char saved = end[2];
    end[2] = 0;  // ヘッダーの範囲だけを文字列として調べる

    char upgrade[64], key[64], version[8], origin[256];
    int has_origin = header_value(c->in, "Origin", origin, sizeof origin);
    const char* err = NULL;
    const char* body = "";
    if (strncmp(c->in, "GET ", 4) != 0) {
        err = "405 Method Not Allowed";
    } else if (header_value(c->in, "Upgrade", upgrade, sizeof upgrade) != 1 || !strcasestr(upgrade, "websocket")) {
        err = "426 Upgrade Required";
        body = "posebridge: connect with WebSocket\n";
    } else if (header_value(c->in, "Sec-WebSocket-Key", key, sizeof key) != 1 ||
               header_value(c->in, "Sec-WebSocket-Version", version, sizeof version) != 1 || strcmp(version, "13")) {
        err = "400 Bad Request";
    } else if (has_origin < 0 || (has_origin == 1 && !origin_ok(origin))) {
        err = "403 Forbidden";
        logf_("Origin を拒否 %s: %s", c->peer, has_origin < 0 ? "(長すぎる)" : origin);
    }
    end[2] = saved;
    if (err) {
        http_reply(c, err, body);
        return;
    }

    char cat[64 + 37];
    snprintf(cat, sizeof cat, "%s258EAFA5-E914-47DA-95CA-C5AB0DC85B11", key);
    unsigned char sha[CC_SHA1_DIGEST_LENGTH];
    CC_SHA1(cat, (CC_LONG)strlen(cat), sha);
    char accept_key[32];
    base64(sha, sizeof sha, accept_key);
    char resp[256];
    int n = snprintf(resp, sizeof resp,
                     "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                     "Sec-WebSocket-Accept: %s\r\n\r\n",
                     accept_key);
    raw_send(c, resp, (size_t)n);
    if (c->st == C_FREE) return;

    memmove(c->in, c->in + req_len, c->in_len - req_len);
    c->in_len -= req_len;
    c->in[c->in_len] = 0;
    c->st = C_OPEN;
    logf_("接続 %s（Origin %s）", c->peer, has_origin == 1 ? origin : "なし");
    send_hello(c);
}

// ---- 受信メッセージ -----------------------------------------------------------------------

static const char* json_value(const char* s, const char* key)
{
    char pat[40];
    snprintf(pat, sizeof pat, "\"%s\"", key);
    const char* p = strstr(s, pat);
    if (!p) return NULL;
    p += strlen(pat);
    while (*p == ' ' || *p == '\t' || *p == '\r' || *p == '\n') p++;
    if (*p++ != ':') return NULL;
    while (*p == ' ' || *p == '\t' || *p == '\r' || *p == '\n') p++;
    return p;
}

static bool json_str(const char* s, const char* key, char* out, size_t n)
{
    const char* v = json_value(s, key);
    if (!v || *v++ != '"') return false;
    size_t i = 0;
    while (*v && *v != '"' && i + 1 < n) out[i++] = *v++;
    if (*v != '"') return false;
    out[i] = 0;
    return true;
}

static bool json_num(const char* s, const char* key, double* out)
{
    const char* v = json_value(s, key);
    if (!v) return false;
    char* e;
    double d = strtod(v, &e);
    if (e == v || !isfinite(d)) return false;
    *out = d;
    return true;
}

// ping の id は、ブラウザ側で送信時刻として使うので、丸めずに文字のまま返す。
static void json_num_token(const char* s, const char* key, char* out, size_t n)
{
    const char* v = json_value(s, key);
    size_t i = 0;
    if (v)
        while (i + 1 < n && ((*v >= '0' && *v <= '9') || *v == '-' || *v == '+' || *v == '.' || *v == 'e' ||
                             *v == 'E'))
            out[i++] = *v++;
    if (i == 0) out[i++] = '0';
    out[i] = 0;
}

static void handle_text(client_t* c, const char* msg, size_t len)
{
    char s[1024];
    if (len >= sizeof s) return;
    memcpy(s, msg, len);
    s[len] = 0;
    char type[32];
    if (!json_str(s, "type", type, sizeof type)) return;
    if (!strcmp(type, "ping")) {
        char id[40], buf[128];
        json_num_token(s, "id", id, sizeof id);
        snprintf(buf, sizeof buf, "{\"type\":\"pong\",\"id\":%s,\"t\":%.6f}", id, carina_now());
        ws_text(c, buf);
    } else if (!strcmp(type, "predict")) {
        double sec;
        // 上限を超えた値をそのまま返すと、送る predict が実際の先読みと食い違う。
        if (json_num(s, "seconds", &sec)) c->predict = sec < 0 ? 0 : (sec > CARINA_PREDICT_MAX_S ? CARINA_PREDICT_MAX_S : sec);
    } else if (!strcmp(type, "recenter")) {
        recenter();
    }
}

static void parse_frames(client_t* c)
{
    while (c->st == C_OPEN && !c->closing) {
        unsigned char* b = (unsigned char*)c->in;
        size_t n = c->in_len;
        if (n < 2) return;
        bool fin = b[0] & 0x80;
        int rsv = b[0] & 0x70;
        int op = b[0] & 0x0F;
        bool masked = b[1] & 0x80;
        uint64_t len = b[1] & 0x7F;
        size_t h = 2;
        if (len == 126) {
            if (n < 4) return;
            len = ((uint64_t)b[2] << 8) | b[3];
            h = 4;
        } else if (len == 127) {
            if (n < 10) return;
            len = 0;
            for (int i = 0; i < 8; i++) len = (len << 8) | b[2 + i];
            h = 10;
        }
        if (!masked || rsv) {  // クライアントからのフレームは必ずマスクされている（RFC 6455）
            ws_close(c, 1002);
            return;
        }
        if (len > INBUF - h - 4) {
            ws_close(c, 1009);
            return;
        }
        size_t total = h + 4 + (size_t)len;
        if (n < total) return;
        unsigned char* mask = b + h;
        unsigned char* pl = b + h + 4;
        for (size_t i = 0; i < len; i++) pl[i] ^= mask[i & 3];

        if (!fin || op == 0x0) {  // 分割フレームは使わないので受け付けない
            ws_close(c, 1003);
            return;
        }
        switch (op) {
            case 0x1: handle_text(c, (const char*)pl, (size_t)len); break;
            case 0x2: break;
            case 0x8:
                ws_send(c, 0x8, pl, len >= 2 ? 2 : 0);
                c->closing = true;
                break;
            case 0x9:
                if (len <= 125) ws_send(c, 0xA, pl, (size_t)len);
                break;
            case 0xA: break;
            default: ws_close(c, 1002); return;
        }
        if (c->st == C_FREE) return;
        memmove(c->in, c->in + total, n - total);
        c->in_len = n - total;
        if (c->closing && c->out_len == 0) client_close(c);
    }
}

static void on_readable(client_t* c)
{
    if (c->in_len >= INBUF) {  // 前回までに 1 フレームとして読めないほど溜まった
        if (c->st == C_HANDSHAKE) http_reply(c, "431 Request Header Fields Too Large", "too large\n");
        else ws_close(c, 1009);
        return;
    }
    ssize_t n = recv(c->fd, c->in + c->in_len, INBUF - c->in_len, 0);
    if (n == 0) {
        client_close(c);
        return;
    }
    if (n < 0) {
        if (errno != EAGAIN && errno != EWOULDBLOCK) client_close(c);
        return;
    }
    c->in_len += (size_t)n;
    c->in[c->in_len] = 0;
    if (c->st == C_HANDSHAKE) handshake(c);
    if (c->st == C_OPEN) parse_frames(c);
}

static void accept_clients(void)
{
    for (;;) {
        struct sockaddr_in a;
        socklen_t al = sizeof a;
        int fd = accept(g_listen, (struct sockaddr*)&a, &al);
        if (fd < 0) return;
        client_t* c = NULL;
        for (int i = 0; i < MAX_CLIENTS && !c; i++)
            if (g_cl[i].st == C_FREE) c = &g_cl[i];
        if (!c) {
            logf_("接続数が上限（%d）なので断った", MAX_CLIENTS);
            close(fd);
            continue;
        }
        fcntl(fd, F_SETFL, fcntl(fd, F_GETFL) | O_NONBLOCK);
        int one = 1;
        setsockopt(fd, IPPROTO_TCP, TCP_NODELAY, &one, sizeof one);
        setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &one, sizeof one);
        memset(c, 0, sizeof *c);
        c->fd = fd;
        c->st = C_HANDSHAKE;
        c->since = carina_now();
        char ip[INET_ADDRSTRLEN] = "?";
        inet_ntop(AF_INET, &a.sin_addr, ip, sizeof ip);
        snprintf(c->peer, sizeof c->peer, "%s:%d", ip, ntohs(a.sin_port));
        kq_set(fd, EVFILT_READ, EV_ADD, c);
    }
}

// ---- 本体 ---------------------------------------------------------------------------------

static void usage(void)
{
    fprintf(stderr,
            "使い方: posebridge [--port 8765] [--hz 250] [--fake] [--dof 6|3] [--allow-origin URL]... [--verbose]\n"
            "  --fake          グラスなしで、ゆっくり動く偽の姿勢を流す\n"
            "  --allow-origin  localhost / 127.0.0.1 以外に接続を許すページの Origin（例 http://mini.local:5173）\n");
}

int main(int argc, char** argv)
{
    for (int i = 1; i < argc; i++) {
        const char* a = argv[i];
        bool has_v = i + 1 < argc;
        if (!strcmp(a, "--port") && has_v) g_opt.port = atoi(argv[++i]);
        else if (!strcmp(a, "--hz") && has_v) g_opt.hz = atof(argv[++i]);
        else if (!strcmp(a, "--fake")) g_opt.fake = true;
        else if (!strcmp(a, "--dof") && has_v) g_opt.six_dof = atoi(argv[++i]) != 3;
        else if (!strcmp(a, "--allow-origin") && has_v && g_opt.n_origins < MAX_ORIGINS)
            g_opt.origins[g_opt.n_origins++] = argv[++i];
        else if (!strcmp(a, "--verbose")) g_opt.verbose = true;
        else {
            usage();
            return 2;
        }
    }
    if (g_opt.port <= 0 || g_opt.port > 65535 || g_opt.hz < 1 || g_opt.hz > 1000) {
        usage();
        return 2;
    }
    for (int i = 0; i < MAX_CLIENTS; i++) g_cl[i].fd = -1;

    signal(SIGPIPE, SIG_IGN);
    signal(SIGINT, SIG_IGN);  // kqueue の EVFILT_SIGNAL で受けて、SDK を正しく止めてから終わる
    signal(SIGTERM, SIG_IGN);
    xr_device_provider_set_log_level(LOG_LEVEL_ERROR);

    g_listen = socket(AF_INET, SOCK_STREAM, 0);
    int one = 1;
    setsockopt(g_listen, SOL_SOCKET, SO_REUSEADDR, &one, sizeof one);
    struct sockaddr_in addr = {.sin_family = AF_INET, .sin_port = htons((uint16_t)g_opt.port)};
    addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    if (bind(g_listen, (struct sockaddr*)&addr, sizeof addr) < 0 || listen(g_listen, 16) < 0) {
        logf_("ポート %d で待ち受けられない: %s", g_opt.port, strerror(errno));
        return 1;
    }
    fcntl(g_listen, F_SETFL, fcntl(g_listen, F_GETFL) | O_NONBLOCK);

    g_kq = kqueue();
    struct kevent evs[5];
    EV_SET(&evs[0], g_listen, EVFILT_READ, EV_ADD, 0, 0, NULL);
    EV_SET(&evs[1], TIMER_PUBLISH, EVFILT_TIMER, EV_ADD, NOTE_USECONDS | NOTE_CRITICAL,
           (intptr_t)llround(1e6 / g_opt.hz), NULL);
    EV_SET(&evs[2], TIMER_HOUSEKEEP, EVFILT_TIMER, EV_ADD, NOTE_SECONDS, 1, NULL);
    EV_SET(&evs[3], SIGINT, EVFILT_SIGNAL, EV_ADD, 0, 0, NULL);
    EV_SET(&evs[4], SIGTERM, EVFILT_SIGNAL, EV_ADD, 0, 0, NULL);
    if (kevent(g_kq, evs, 5, NULL, 0, NULL) < 0) {
        logf_("kqueue の設定に失敗: %s", strerror(errno));
        return 1;
    }

    logf_("待ち受け ws://127.0.0.1:%d（%s、%g Hz、SDK %s）", g_opt.port, g_opt.fake ? "偽データ" : "グラス", g_opt.hz,
          carina_sdk_version());
    if (g_opt.fake) g_fake_t0 = carina_now();
    housekeep();

    bool running = true;
    while (running) {
        struct kevent ev[32];
        int n = kevent(g_kq, NULL, 0, ev, 32, NULL);
        if (n < 0) {
            if (errno == EINTR) continue;
            logf_("kevent: %s", strerror(errno));
            break;
        }
        for (int i = 0; i < n; i++) {
            struct kevent* e = &ev[i];
            if (e->filter == EVFILT_SIGNAL) {
                running = false;
            } else if (e->filter == EVFILT_TIMER) {
                if (e->ident == TIMER_PUBLISH) publish();
                else housekeep();
            } else if (e->udata == NULL) {
                accept_clients();
            } else {
                client_t* c = e->udata;
                if (c->st == C_FREE || c->fd != (int)e->ident) continue;  // 同じ回の処理で閉じた相手
                if (e->filter == EVFILT_READ) {
                    if ((e->flags & EV_EOF) && e->data == 0) client_close(c);
                    else on_readable(c);
                } else if (e->filter == EVFILT_WRITE) {
                    flush_out(c);
                }
            }
        }
    }

    for (int i = 0; i < MAX_CLIENTS; i++)
        if (g_cl[i].st == C_OPEN) ws_close(&g_cl[i], 1001);
    for (int i = 0; i < MAX_CLIENTS; i++) client_close(&g_cl[i]);
    close(g_listen);
    if (g_dev_open) carina_close(&g_dev);
    logf_("終了");
    return 0;
}
