#!/usr/bin/env python3
"""dispcap.py の記録を解析する（計測 E：SpaceWalker のズレとブレ）。

グラスを台に置いて動かさない間は、映像の点も止まる。止まった区間を自動で探し、最初と最後の区間の
点の位置の差（ズレ）と、区間の中の揺れ（ブレ）を、ピクセルと角度で出す。
--sdk-log に posecap の記録（C：同じ台で印 1 と印 2）を渡すと、SDK の姿勢を同じ物差し（画面の中央の点の見え方）に直して比べる。
"""
import argparse
import csv
import math
import os
import statistics as st
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
BLOBS = os.path.normpath(os.path.join(HERE, "..", "build", "blobs"))

# 仕様の視野角（対角 52°。Best Buy・Road to VR などの掲載値）。1920×1200 なら、中心付近で 1° ≈ 40.5 ピクセル。
# SpaceWalker が別の視野角で描いていれば、角度はその割合でずれる。比べる目安（半分〜倍）には足りる。
DIAG_FOV_DEG = 52.0


def detect(files, thr, min_area):
    out = {p: [] for p in files}
    for k in range(0, len(files), 200):
        chunk = files[k:k + 200]
        r = subprocess.run([BLOBS, "-t", str(thr), "-a", str(min_area), *chunk], capture_output=True, text=True, check=True)
        for line in r.stdout.splitlines():
            parts = line.split("\t")
            if len(parts) >= 5:
                out[parts[0]].append((float(parts[1]), float(parts[2]), int(parts[3])))
    return out


def order_pattern(pts):
    # 中央の点を先頭に、残りを中央から見た角度の順に並べる。図がずれても回っても、同じ点が同じ順になる。
    cx = st.fmean(p[0] for p in pts)
    cy = st.fmean(p[1] for p in pts)
    center = min(pts, key=lambda p: math.hypot(p[0] - cx, p[1] - cy))
    rest = sorted((p for p in pts if p is not center), key=lambda p: math.atan2(p[1] - center[1], p[0] - center[0]))
    return [center] + rest


def pattern(blobs, k, half, max_area, area_ratio):
    b = [(x, y, area) for x, y, area in blobs if area <= max_area and x < half]
    if len(b) != k:
        return None
    areas = [area for _, _, area in b]
    # 図の点はどれも同じ大きさ。ターミナルの文字や枠が映った画像は、数が偶然そろっても大きさがばらばらなので外せる。
    if max(areas) > area_ratio * min(areas):
        return None
    return order_pattern([(x, y) for x, y, _ in b])


def rotation_scale(ref, cur):
    # 中央の点から見た外側の点の向きと距離を比べ、図の回転（度）と大きさの比を出す。
    rots, scales = [], []
    for p0, p1 in zip(ref[1:], cur[1:]):
        a0 = math.atan2(p0[1] - ref[0][1], p0[0] - ref[0][0])
        a1 = math.atan2(p1[1] - cur[0][1], p1[0] - cur[0][0])
        rots.append(math.degrees(math.atan2(math.sin(a1 - a0), math.cos(a1 - a0))))
        scales.append(math.hypot(p1[0] - cur[0][0], p1[1] - cur[0][1]) / math.hypot(p0[0] - ref[0][0], p0[1] - ref[0][1]))
    return st.fmean(rots), st.fmean(scales)


def runs(flags):
    out, start = [], None
    for i, f in enumerate(flags + [False]):
        if f and start is None:
            start = i
        if not f and start is not None:
            out.append((start, i))
            start = None
    return out


def rot(q):
    w, x, y, z = q
    return [[1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y)],
            [2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x)],
            [2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)]]


def qmean(qs):
    # analyze.py と同じ。符号をそろえて足し、正規化する（近い向きどうしなら十分）。
    acc = [0.0] * 4
    for q in qs:
        s = 1.0 if sum(a * b for a, b in zip(q, qs[0])) >= 0 else -1.0
        for i in range(4):
            acc[i] += s * q[i]
    n = math.sqrt(sum(x * x for x in acc)) or 1.0
    return tuple(x / n for x in acc)


def sdk_view(log, dists):
    """印 1 の直前 2 秒の平均の姿勢で、正面 d m に画面の中央があるとする。その点の見える向きが、
    印 2 の直前 2 秒でどれだけ動いたか（ズレ）と、印 2 のあと台に置いたままの間にどれだけ揺れたか（ブレ）を出す。"""
    rows = [r for r in csv.DictReader(open(os.path.join(log, "poll.csv"))) if r["rc"] == "0" and r["status"] == "0"]
    T = [float(r["host_t"]) for r in rows]
    P = [tuple(float(r[k]) for k in ("px", "py", "pz")) for r in rows]
    Q = [tuple(float(r[k]) for k in ("qw", "qx", "qy", "qz")) for r in rows]
    m1, m2 = (float(m["host_t"]) for m in list(csv.DictReader(open(os.path.join(log, "marks.csv"))))[:2])
    sel = lambda lo, hi: [i for i in range(len(T)) if lo <= T[i] <= hi]

    def mean_pose(idx):
        return [st.fmean(P[i][k] for i in idx) for k in range(3)], rot(qmean([Q[i] for i in idx]))

    def view(target, p, R):
        dv = [target[k] - p[k] for k in range(3)]
        v = [sum(R[k][j] * dv[k] for k in range(3)) for j in range(3)]
        # 右と下を + にそろえる（画像と同じ向き）。OpenGL の座標なので、正面は -z、上は +y。
        return math.degrees(math.atan2(v[0], -v[2])), math.degrees(math.atan2(-v[1], -v[2])), math.sqrt(sum(c * c for c in v))

    p0, R0 = mean_pose(sel(m1 - 2, m1))
    p1, R1 = mean_pose(sel(m2 - 2, m2))
    # 台を離れていた間＝置く前の場所からも、戻した場所からも 5 mm 以上離れていた時間。
    away = [T[i] for i in sel(m1, m2) if math.dist(P[i], p0) > 0.005 and math.dist(P[i], p1) > 0.005]
    still = [i for i in sel(m2, m2 + 30) if math.dist(P[i], p1) < 0.005]
    out = []
    for d in dists:
        target = [p0[k] - R0[k][2] * d for k in range(3)]
        h, v, dist = view(target, p1, R1)
        hv = [view(target, P[i], rot(Q[i]))[:2] for i in still]
        mh, mv = st.fmean(a for a, _ in hv), st.fmean(b for _, b in hv)
        jit = math.sqrt(st.fmean((a - mh) ** 2 + (b - mv) ** 2 for a, b in hv))
        out.append((d, h, v, d / dist, jit))
    return out, (away[-1] - away[0]) if away else 0.0, (T[still[-1]] - T[still[0]]) if still else 0.0


def main():
    ap = argparse.ArgumentParser(description="dispcap.py の記録を解析する（計測 E）")
    ap.add_argument("dir")
    ap.add_argument("--dots", type=int, default=5, help="図の点の数（target.html は 5）")
    ap.add_argument("--thr", type=int, default=128, help="点とみなす明るさ（0〜255）")
    ap.add_argument("--min-area", type=int, default=30, help="点とみなす最小の面積（ピクセル）")
    ap.add_argument("--max-area", type=int, default=20000)
    ap.add_argument("--area-ratio", type=float, default=2.5, help="1 枚の中の点の面積の、最大と最小の比の上限")
    ap.add_argument("--static-px", type=float, default=2.0,
                    help="図全体の動き（前の 1 枚から。前後 5 枚の中央値）がこれ以下なら、止まっているとみなす")
    ap.add_argument("--min-static", type=int, default=10, help="止まった区間とみなす最小の枚数")
    ap.add_argument("--sdk-log", help="比べる posecap の記録（C：同じ台で印 1 と印 2 を押したもの）")
    ap.add_argument("--distance", type=float, help="SpaceWalker の画面までの距離（m）。省略すると 2・3・4 m で比べる")
    a = ap.parse_args()

    with open(os.path.join(a.dir, "frames.csv")) as f:
        frames = list(csv.DictReader(f))
    if not frames:
        print("撮った画像がない", file=sys.stderr)
        return 1
    files = [os.path.join(a.dir, r["file"]) for r in frames]
    t = [float(r["t"]) for r in frames]
    found = detect(files, a.thr, a.min_area)

    with open(files[0], "rb") as f:
        head = f.read(24)
    w, h = int.from_bytes(head[16:20], "big"), int.from_bytes(head[20:24], "big")
    # 3D（左右の目の画像が横に並ぶ 3840×1200）なら、左目の半分だけを見る。
    half = w // 2 if w >= 3000 else w
    fpx = math.hypot(half, h) / 2 / math.tan(math.radians(DIAG_FOV_DEG / 2))
    deg = lambda px: math.degrees(math.atan(px / fpx))
    ax = lambda x: math.degrees(math.atan((x - half / 2) / fpx))
    ay = lambda y: math.degrees(math.atan((y - h / 2) / fpx))

    ordered = [pattern(found[p], a.dots, half, a.max_area, a.area_ratio) for p in files]
    n = len(ordered)
    print(f"# {os.path.basename(os.path.normpath(a.dir))}")
    print(f"{n} 枚（{t[-1]:.0f} 秒）、画像 {w}×{h}、点が {a.dots} 個そろった画像 {sum(1 for o in ordered if o)} 枚")
    print(f"角度への換算: 中心で 1° ≈ {fpx * math.tan(math.radians(1)):.1f} px（仕様の視野角 対角 {DIAG_FOV_DEG:.0f}° から）")

    # 前の 1 枚からの図全体の動き。点ごとの重心は明るさの境目で揺れるので、全部の点の平均で見る。
    motion = [math.inf] * n
    for i in range(1, n):
        if ordered[i] and ordered[i - 1]:
            dx = st.fmean(p[0] - q[0] for p, q in zip(ordered[i], ordered[i - 1]))
            dy = st.fmean(p[1] - q[1] for p, q in zip(ordered[i], ordered[i - 1]))
            motion[i] = math.hypot(dx, dy)
    # 置いたままでも、ときどき大きめの跳びがある（A で最大 0.11° ≈ 4.5 px）。1 回の跳びで区間が切れないよう、前後 5 枚の中央値で見る。
    still = [ordered[i] is not None and st.median(motion[max(0, i - 2):i + 3]) <= a.static_px for i in range(n)]
    windows = [r for r in runs(still) if r[1] - r[0] >= a.min_static]
    if len(windows) < 2:
        print(f"止まっていた区間が 2 つ見つからない（{len(windows)} つ）。置く前と戻した後の両方に、"
              f"{a.min_static} 枚（{a.min_static * (t[-1] / max(1, n - 1)):.0f} 秒）以上、点が全部映っている必要がある。", file=sys.stderr)
        return 1

    def summarize(s, e):
        # ブレは中央の点で測る。SDK の姿勢を直すときも中央の点で比べるため。
        sel = [ordered[i] for i in range(s, e)]
        mean = [(st.fmean(f[j][0] for f in sel), st.fmean(f[j][1] for f in sel)) for j in range(a.dots)]
        jit = math.sqrt(st.fmean((f[0][0] - mean[0][0]) ** 2 + (f[0][1] - mean[0][1]) ** 2 for f in sel))
        return mean, jit

    sums = [summarize(*wi) for wi in windows]
    m0, j0 = sums[0]
    m1, j1 = sums[-1]
    print("\n## 止まっていた区間（中央の点の位置は、最初の区間との差。右と下が +。ブレは中央の点の揺れの RMS）")
    for (s, e), (m, jit) in zip(windows, sums):
        where = "基準" if m is m0 else f"横 {ax(m[0][0]) - ax(m0[0][0]):+.2f}°、縦 {ay(m[0][1]) - ay(m0[0][1]):+.2f}°"
        print(f"  {t[s]:5.1f}〜{t[e - 1]:5.1f} 秒（{e - s:3d} 枚）: {where}、ブレ {jit:.2f} px（{deg(jit):.4f}°）")

    dx_deg = ax(m1[0][0]) - ax(m0[0][0])
    dy_deg = ay(m1[0][1]) - ay(m0[0][1])
    drift = math.hypot(dx_deg, dy_deg)
    rot_deg, scale = rotation_scale(m0, m1)
    # 戻した時刻は、最後の区間と同じ位置になった最初の区間の始まり。途中でかけたまま止まった区間があっても、それとは位置が違う。
    back = next(k for k in range(1, len(windows)) if math.hypot(ax(sums[k][0][0][0]) - ax(m1[0][0]), ay(sums[k][0][0][1]) - ay(m1[0][1])) < 0.05)
    away_e = t[windows[back][0]] - t[windows[0][1] - 1]
    print(f"\n## ズレ（最初の区間 → 最後の区間。台を離れていたのは約 {away_e:.0f} 秒）")
    print(f"  中央の点: 横 {m1[0][0] - m0[0][0]:+.1f} px（{dx_deg:+.2f}°）、縦 {m1[0][1] - m0[0][1]:+.1f} px（{dy_deg:+.2f}°）、合わせて {drift:.2f}°")
    print(f"  図の回転 {rot_deg:+.2f}°、大きさ ×{scale:.4f}（大きくなっていれば、画面に近づいたと推定している）")

    walk = [rotation_scale(m0, ordered[i])[1] for i in range(windows[0][1], windows[back][0]) if ordered[i]]
    print("\n## 歩いている間の図の大きさ（最初の区間との比）")
    if walk:
        print(f"  ×{min(walk):.3f}〜×{max(walk):.3f}（{len(walk)} 枚）。位置も追っていれば、画面に近づくと大きく、離れると小さくなる。"
              "ほとんど変わらなければ、向きだけを追っている。")
    else:
        print("  歩いている間に、点が全部映った画像がない。")

    if not a.sdk_log:
        return 0
    rows, away_sdk, still_sdk = sdk_view(a.sdk_log, [a.distance] if a.distance else [2.0, 3.0, 4.0])
    print(f"\n## SDK と比べる（{os.path.basename(os.path.normpath(a.sdk_log))}。同じ距離の画面で、中央の点がどう見えるかに直す）")
    print(f"  台を離れていた時間: SpaceWalker 約 {away_e:.0f} 秒、SDK {away_sdk:.0f} 秒。SDK のブレは、戻した後に台に置いたままの {still_sdk:.0f} 秒")
    for d, hh, vv, sc, jit in rows:
        tot = math.hypot(hh, vv)
        per = (drift / away_e) / (tot / away_sdk) if away_e and away_sdk else float("nan")
        print(f"  {d:.1f} m: SDK のズレ {tot:.2f}°（横 {hh:+.2f}°、縦 {vv:+.2f}°、大きさ ×{sc:.4f}）、ブレ {jit:.4f}°")
        print(f"         SpaceWalker ÷ SDK: ズレ ×{drift / tot:.2f}（1 秒あたり ×{per:.2f}）、ブレ ×{deg(j1) / jit:.2f}（戻した後どうし）")
    print("  半分〜倍なら同じくらい。")
    return 0


if __name__ == "__main__":
    sys.exit(main())
