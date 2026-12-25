#include "carina.h"

#include <stdio.h>
#include <string.h>
#include <time.h>

#include <CoreFoundation/CoreFoundation.h>
#include <IOKit/IOKitLib.h>

#include "viture_protocol_public.h"

// viture_version.h は C++ でしか読めないので、必要な宣言だけ置く。
const char* GetVersionString(void);

#define VITURE_VID 0x35CA

// 単位は秒（ヘッダーの記載どおり）。計測 D で、0.016 を渡すと 16.5 ms 先の向きになった。
// 説明ページの例の 16e6 は、上限（CARINA_PREDICT_MAX_S）で頭打ちになるだけ。
#define PREDICT_UNITS_PER_SECOND 1.0

double carina_now(void) { return (double)clock_gettime_nsec_np(CLOCK_UPTIME_RAW) * 1e-9; }

const char* carina_sdk_version(void) { return GetVersionString(); }

static int usb_prop(io_service_t svc, const char* key)
{
    CFStringRef k = CFStringCreateWithCString(kCFAllocatorDefault, key, kCFStringEncodingUTF8);
    CFTypeRef v = IORegistryEntryCreateCFProperty(svc, k, kCFAllocatorDefault, 0);
    CFRelease(k);
    int out = -1;
    if (v) {
        if (CFGetTypeID(v) == CFNumberGetTypeID()) CFNumberGetValue((CFNumberRef)v, kCFNumberIntType, &out);
        CFRelease(v);
    }
    return out;
}

// Luma Ultra の制御インターフェースは hidapi では列挙できないことがあると SDK に書かれているので、
// IOKit で USB デバイスを直接見る。Apple Silicon では IOUSBHostDevice、古い経路では IOUSBDevice。
int carina_find_pid(void)
{
    const char* classes[] = {"IOUSBHostDevice", "IOUSBDevice"};
    for (size_t i = 0; i < sizeof classes / sizeof classes[0]; i++) {
        io_iterator_t it = 0;
        if (IOServiceGetMatchingServices(0, IOServiceMatching(classes[i]), &it) != KERN_SUCCESS) continue;
        io_service_t svc;
        int found = -1;
        while ((svc = IOIteratorNext(it))) {
            if (found < 0 && usb_prop(svc, "idVendor") == VITURE_VID) {
                int pid = usb_prop(svc, "idProduct");
                if (pid > 0 && xr_device_provider_is_product_id_valid(pid)) found = pid;
            }
            IOObjectRelease(svc);
        }
        IOObjectRelease(it);
        if (found > 0) return found;
    }
    return -1;
}

int carina_open(carina_t* c, int pid, bool six_dof, XRPoseCallback pose_cb, XRVSyncCallback vsync_cb,
                XRImuCallback imu_cb)
{
    memset(c, 0, sizeof *c);
    c->pid = pid;
    snprintf(c->market, sizeof c->market, "?");
    snprintf(c->firmware, sizeof c->firmware, "?");
    int len = (int)sizeof c->market;
    xr_device_provider_get_market_name(pid, c->market, &len);

    c->h = xr_device_provider_create(pid);
    if (!c->h) return VITURE_GLASSES_ERROR_USB_UNAVAILABLE;
    if (xr_device_provider_get_device_type(c->h) != XR_DEVICE_TYPE_VITURE_CARINA) {
        xr_device_provider_destroy(c->h);
        c->h = NULL;
        return VITURE_GLASSES_ERROR_NOT_SUPPORTED;
    }
    int rc = xr_device_provider_set_dof_type_carina(c->h, six_dof ? 1 : 0);
    if (rc == VITURE_GLASSES_SUCCESS) rc = xr_device_provider_initialize(c->h, NULL, NULL);
    if (rc != VITURE_GLASSES_SUCCESS) {
        xr_device_provider_destroy(c->h);
        c->h = NULL;
        return rc;
    }
    if (pose_cb || vsync_cb || imu_cb)
        xr_device_provider_register_callbacks_carina(c->h, pose_cb, vsync_cb, imu_cb, NULL);
    rc = xr_device_provider_start(c->h);
    if (rc != VITURE_GLASSES_SUCCESS) {
        xr_device_provider_shutdown(c->h);
        xr_device_provider_destroy(c->h);
        c->h = NULL;
        return rc;
    }
    len = (int)sizeof c->firmware;
    if (xr_device_provider_get_glasses_version(c->h, c->firmware, &len) != VITURE_GLASSES_SUCCESS)
        snprintf(c->firmware, sizeof c->firmware, "?");
    c->display_mode = xr_device_provider_get_display_mode(c->h);
    return VITURE_GLASSES_SUCCESS;
}

void carina_close(carina_t* c)
{
    if (!c->h) return;
    xr_device_provider_stop(c->h);
    xr_device_provider_shutdown(c->h);
    xr_device_provider_destroy(c->h);
    c->h = NULL;
}

int carina_get_pose(carina_t* c, float pose[7], double predict_s, int* status)
{
    if (!c->h) return VITURE_GLASSES_ERROR_INVALID_STATE;
    return xr_device_provider_get_gl_pose_carina(c->h, pose, predict_s * PREDICT_UNITS_PER_SECOND, status);
}
