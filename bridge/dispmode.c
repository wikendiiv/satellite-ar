// dispmode: グラスの表示モードを読む・変える（立体視は 3840 幅の SBS モードにする必要がある）。
// ブリッジと同時には使えない（USB を取り合う）ので、ブリッジを起動する前に使う。
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

#include "carina.h"
#include "viture_protocol_public.h"

static const struct { int mode; const char* name; } MODES[] = {
    {0x31, "1920x1080@60"}, {0x32, "3840x1080@60 (3D)"}, {0x33, "1920x1080@90"}, {0x34, "1920x1080@120"},
    {0x35, "3840x1080@90 (3D)"}, {0x41, "1920x1200@60"}, {0x42, "3840x1200@60 (3D)"}, {0x43, "1920x1200@90"},
    {0x44, "1920x1200@120"}, {0x45, "3840x1200@90 (3D)"},
};

static const char* mode_name(int m)
{
    for (size_t i = 0; i < sizeof MODES / sizeof MODES[0]; i++)
        if (MODES[i].mode == m) return MODES[i].name;
    return "?";
}

int main(int argc, char** argv)
{
    int want = -1;
    if (argc > 1) {
        if (!strcmp(argv[1], "3d")) want = 0x42;
        else if (!strcmp(argv[1], "3d90")) want = 0x45;
        else if (!strcmp(argv[1], "2d")) want = 0x44;
        else want = (int)strtol(argv[1], NULL, 0);
        if (!strcmp(mode_name(want), "?")) {
            fprintf(stderr, "使い方: dispmode [3d | 3d90 | 2d | 0x42 など]\n");
            return 2;
        }
    }
    int pid = carina_find_pid();
    if (pid < 0) { fprintf(stderr, "グラスが見つからない\n"); return 1; }
    carina_t c;
    if (carina_open(&c, pid, false, NULL, NULL, NULL) < 0) { fprintf(stderr, "SDK を開けなかった\n"); return 1; }
    printf("いま: 0x%02X %s\n", c.display_mode, mode_name(c.display_mode));
    int rc = 0;
    if (want >= 0 && want != c.display_mode) {
        rc = xr_device_provider_set_display_mode(c.h, want);
        // 切り替えた直後は、読み直しても古い値が返ることがあるので少し待つ
        usleep(1500 * 1000);
        int now = xr_device_provider_get_display_mode(c.h);
        printf("変更: 0x%02X %s → 結果 %d、読み直し 0x%02X %s\n", want, mode_name(want), rc, now, mode_name(now));
    }
    carina_close(&c);
    return rc == 0 ? 0 : 1;
}
