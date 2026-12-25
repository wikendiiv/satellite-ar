// blobs: 画像の中の明るい点を探し、重心と面積を出す（計測 E の解析用。SDK は使わない）。
// 1 枚ごとに、点の数だけ「ファイル名\t重心x\t重心y\t面積\t最大の明るさ」を出す。点がなければ「ファイル名\t-」。
// 重心は明るさで重み付けする。点の縁はなめらかに暗くなるので、境目の画素も半端な重みで効き、1 画素より細かく位置が取れる。
#include <CoreFoundation/CoreFoundation.h>
#include <CoreGraphics/CoreGraphics.h>
#include <ImageIO/ImageIO.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static unsigned char* load_gray(const char* path, int* w, int* h)
{
    CFURLRef url = CFURLCreateFromFileSystemRepresentation(NULL, (const UInt8*)path, (CFIndex)strlen(path), false);
    CGImageSourceRef src = url ? CGImageSourceCreateWithURL(url, NULL) : NULL;
    if (url) CFRelease(url);
    if (!src) return NULL;
    CGImageRef img = CGImageSourceCreateImageAtIndex(src, 0, NULL);
    CFRelease(src);
    if (!img) return NULL;
    *w = (int)CGImageGetWidth(img);
    *h = (int)CGImageGetHeight(img);
    unsigned char* buf = calloc((size_t)*w * (size_t)*h, 1);
    CGColorSpaceRef cs = CGColorSpaceCreateDeviceGray();
    CGContextRef ctx = CGBitmapContextCreate(buf, (size_t)*w, (size_t)*h, 8, (size_t)*w, cs, (CGBitmapInfo)kCGImageAlphaNone);
    CGColorSpaceRelease(cs);
    if (ctx) {
        CGContextDrawImage(ctx, CGRectMake(0, 0, *w, *h), img);
        CGContextRelease(ctx);
    }
    CGImageRelease(img);
    return buf;
}

int main(int argc, char** argv)
{
    int thr = 128, min_area = 8, i = 1;
    for (; i < argc && argv[i][0] == '-'; i += 2) {
        if (i + 1 >= argc) break;
        if (!strcmp(argv[i], "-t")) thr = atoi(argv[i + 1]);
        else if (!strcmp(argv[i], "-a")) min_area = atoi(argv[i + 1]);
        else {
            fprintf(stderr, "使い方: blobs [-t しきい値 128] [-a 最小面積 8] 画像...\n");
            return 2;
        }
    }
    for (; i < argc; i++) {
        int w = 0, h = 0;
        unsigned char* g = load_gray(argv[i], &w, &h);
        if (!g) {
            printf("%s\t!\n", argv[i]);
            continue;
        }
        size_t n = (size_t)w * (size_t)h;
        unsigned char* seen = calloc(n, 1);
        int* stack = malloc(sizeof(int) * n);
        int found = 0;
        for (size_t p0 = 0; p0 < n; p0++) {
            if (seen[p0] || g[p0] < thr) continue;
            double sw = 0, sx = 0, sy = 0;
            int area = 0, peak = 0, top = 0;
            stack[top++] = (int)p0;
            seen[p0] = 1;
            while (top) {
                int p = stack[--top], x = p % w, y = p / w, v = g[p];
                double wt = v - thr + 1;
                sw += wt;
                sx += wt * x;
                sy += wt * y;
                area++;
                if (v > peak) peak = v;
                int nb[4] = {x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1};
                for (int k = 0; k < 4; k++) {
                    int q = nb[k];
                    if (q >= 0 && !seen[q] && g[q] >= thr) {
                        seen[q] = 1;
                        stack[top++] = q;
                    }
                }
            }
            if (area < min_area) continue;
            printf("%s\t%.3f\t%.3f\t%d\t%d\n", argv[i], sx / sw, sy / sw, area, peak);
            found++;
        }
        if (!found) printf("%s\t-\n", argv[i]);
        free(stack);
        free(seen);
        free(g);
    }
    return 0;
}
