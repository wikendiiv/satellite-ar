// carina: Luma Ultra（Carina 系）の SDK 手順を posecap と posebridge で共有する。
#pragma once

#include <stdbool.h>
#include <stdint.h>

#include "viture_glasses_provider.h"
#include "viture_device_carina.h"

typedef struct {
    XRDeviceProviderHandle h;
    int pid;
    char market[64];
    char firmware[128];
    int display_mode;
} carina_t;

// CLOCK_UPTIME_RAW の秒。SDK のタイムスタンプと同じ時計（計測 A で確認）。
double carina_now(void);

const char* carina_sdk_version(void);

// USB 上の VITURE グラスの PID。見つからなければ -1。
int carina_find_pid(void);

// create → set_dof → initialize → コールバック登録 → start。失敗したら後始末して負の値を返す。
// コールバックは start より前に登録しないと VIO エンジンに取り込まれないので、ここで受け取る。
int carina_open(carina_t* c, int pid, bool six_dof, XRPoseCallback pose_cb, XRVSyncCallback vsync_cb,
                XRImuCallback imu_cb);

void carina_close(carina_t* c);

// SDK は先読みを 50 ms ほどで頭打ちにする。先読みされるのは向きだけで、位置は読んだ時点の値（計測 D）。
#define CARINA_PREDICT_MAX_S 0.05

// predict_s は秒。SDK に渡す単位への変換はこの関数の中だけで行う。
int carina_get_pose(carina_t* c, float pose[7], double predict_s, int* status);
