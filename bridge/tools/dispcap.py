#!/usr/bin/env python3
"""グラスのディスプレイを一定の間隔で撮る（計測 E：SpaceWalker のズレを測る）。

SpaceWalker は SDK と同時に使えないので、姿勢の数字は取れない。代わりに、SpaceWalker がグラスに描いた映像を
Mac から撮り、映した図（tools/target.html）の点が画像の中でどれだけ動いたかで測る。
印は posecap と同じく、文字を打って Enter。記録は bridge/logs/<日時>-<ラベル>-cap/ に入る。
"""
import argparse
import os
import struct
import subprocess
import sys
import threading
import time
from datetime import datetime

HERE = os.path.dirname(os.path.abspath(__file__))


def png_size(path):
    try:
        with open(path, "rb") as f:
            head = f.read(24)
    except OSError:
        return None
    if len(head) < 24 or head[:8] != b"\x89PNG\r\n\x1a\n":
        return None
    return struct.unpack(">II", head[16:24])


def capture(display, path):
    r = subprocess.run(["screencapture", "-x", "-D", str(display), "-t", "png", path], capture_output=True, text=True)
    return r.returncode == 0 and os.path.exists(path)


def find_glasses(tmp_dir):
    # グラスは高さ 1200 ピクセルの画面として見える（2D は 1920×1200、3D は 3840×1200）。
    for n in range(1, 7):
        p = os.path.join(tmp_dir, f"probe-{n}.png")
        size = png_size(p) if capture(n, p) else None
        if os.path.exists(p):
            os.remove(p)
        if size and size[1] == 1200:
            return n, size
    return None, None


def main():
    ap = argparse.ArgumentParser(description="グラスのディスプレイを一定の間隔で撮る（計測 E）")
    ap.add_argument("--display", type=int, help="screencapture -D の番号（省略すると高さ 1200 の画面を探す）")
    ap.add_argument("--interval", type=float, default=0.5, help="撮る間隔（秒）")
    ap.add_argument("--secs", type=float, default=0, help="撮る長さ（秒）。0 なら Ctrl-C まで")
    ap.add_argument("--label", default="")
    ap.add_argument("--once", action="store_true", help="1 枚だけ撮って終わる（撮れるかの確認）")
    a = ap.parse_args()

    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    out = os.path.normpath(os.path.join(HERE, "..", "logs", f"{stamp}{'-' + a.label if a.label else ''}-cap"))
    os.makedirs(out)

    display, size = (a.display, None) if a.display else find_glasses(out)
    if not display:
        print("グラスの画面が見つからない（高さ 1200 の画面がない、または撮る許可がない）", file=sys.stderr)
        os.rmdir(out)
        return 1
    print(f"グラスの画面: -D {display}" + (f"（{size[0]}×{size[1]}）" if size else ""), file=sys.stderr)
    print(f"記録先: {out}", file=sys.stderr)

    if a.once:
        p = os.path.join(out, "once.png")
        ok = capture(display, p)
        print(f"{'撮れた' if ok else '撮れなかった'}: {p}  {png_size(p) if ok else ''}", file=sys.stderr)
        return 0 if ok else 1

    t0 = time.monotonic()
    mark = [0]
    lock = threading.Lock()
    marks = open(os.path.join(out, "marks.csv"), "w")
    marks.write("t,mark,label\n")

    def read_marks():
        for line in sys.stdin:
            label = line.strip().replace(",", " ")
            with lock:
                mark[0] += 1
                marks.write(f"{time.monotonic() - t0:.3f},{mark[0]},{label}\n")
                marks.flush()
                n = mark[0]
            print(f"== 印 {n} {label}", file=sys.stderr)

    threading.Thread(target=read_marks, daemon=True).start()
    print("Enter で印、Ctrl-C で終了。", file=sys.stderr)

    frames = open(os.path.join(out, "frames.csv"), "w")
    frames.write("i,t,dur,file,mark\n")
    i, failed, next_t, last_report = 0, 0, t0, t0
    try:
        while not a.secs or time.monotonic() - t0 < a.secs:
            t = time.monotonic()
            name = f"{i:05d}.png"
            ok = capture(display, os.path.join(out, name))
            with lock:
                m = mark[0]
            if ok:
                frames.write(f"{i},{t - t0:.3f},{time.monotonic() - t:.3f},{name},{m}\n")
                frames.flush()
                i += 1
            else:
                failed += 1
            if t - last_report >= 5:
                print(f"[{t - t0:4.0f}s] {i} 枚（失敗 {failed}）", file=sys.stderr)
                last_report = t
            next_t += a.interval
            time.sleep(max(0.0, next_t - time.monotonic()))
    except KeyboardInterrupt:
        pass
    frames.close()
    with lock:
        marks.close()
    print(f"\n終了: {i} 枚（失敗 {failed}）\n記録先: {out}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
