#!/usr/bin/env python3
"""posecap の記録を集計する（ステップ1：ブレとズレ、更新レート、先読みの単位）。

使い方: python3 -I tools/analyze.py logs/<記録フォルダ> [--skip 3] [--from 秒] [--to 秒]
numpy が無い環境（システムの Python 3.9）で動くよう、標準ライブラリだけで書いている。
"""

import argparse
import csv
import math
import os
import statistics as st
import sys


def read_csv(path):
    if not os.path.exists(path):
        return []
    with open(path, newline="", encoding="utf-8") as f:
        rows = []
        for r in csv.DictReader(f):
            row = {}
            for k, v in r.items():
                try:
                    row[k] = float(v)
                except (TypeError, ValueError):
                    row[k] = v
            rows.append(row)
        return rows


def read_meta(path):
    meta = {}
    if os.path.exists(path):
        with open(path, encoding="utf-8") as f:
            for line in f:
                if "=" in line:
                    k, v = line.rstrip("\n").split("=", 1)
                    meta[k] = v
    return meta


def pct(xs, p):
    if not xs:
        return float("nan")
    s = sorted(xs)
    i = min(len(s) - 1, max(0, int(round(p / 100 * (len(s) - 1)))))
    return s[i]


def quat(r, pre=""):
    return (r[pre + "qw"], r[pre + "qx"], r[pre + "qy"], r[pre + "qz"])


def pos(r, pre=""):
    return (r[pre + "px"], r[pre + "py"], r[pre + "pz"])


def qdot(a, b):
    return sum(x * y for x, y in zip(a, b))


def qangle_deg(a, b):
    d = min(1.0, abs(qdot(a, b)) / (math.sqrt(qdot(a, a) * qdot(b, b)) or 1.0))
    return math.degrees(2 * math.acos(d))


def qmean(qs):
    # 散らばりが小さい前提の平均。符号の向きを先頭にそろえてから足して正規化する。
    ref = qs[0]
    acc = [0.0, 0.0, 0.0, 0.0]
    for q in qs:
        s = 1.0 if qdot(q, ref) >= 0 else -1.0
        for i in range(4):
            acc[i] += s * q[i]
    n = math.sqrt(sum(x * x for x in acc)) or 1.0
    return tuple(x / n for x in acc)


def ypr_deg(q):
    # posecap.c と同じく Three.js の Euler 'YXZ' で分解する。
    w, x, y, z = q
    m13, m33 = 2 * (x * z + w * y), 1 - 2 * (x * x + y * y)
    m21, m22 = 2 * (x * y + w * z), 1 - 2 * (x * x + z * z)
    m23 = 2 * (y * z - w * x)
    pitch = math.degrees(math.asin(max(-1.0, min(1.0, -m23))))
    return math.degrees(math.atan2(m13, m33)), pitch, math.degrees(math.atan2(m21, m22))


def wrap180(a):
    return (a + 180.0) % 360.0 - 180.0


def dist(a, b):
    return math.sqrt(sum((x - y) ** 2 for x, y in zip(a, b)))


def slope(ts, ys):
    n = len(ts)
    if n < 2:
        return float("nan")
    mt, my = sum(ts) / n, sum(ys) / n
    den = sum((t - mt) ** 2 for t in ts)
    return sum((t - mt) * (y - my) for t, y in zip(ts, ys)) / den if den else float("nan")


def stream_report(name, rows):
    if len(rows) < 3:
        print(f"  {name:6s}: データなし")
        return
    dts = [b["sdk_t"] - a["sdk_t"] for a, b in zip(rows, rows[1:]) if b["sdk_t"] > a["sdk_t"]]
    lag = [r["host_t"] - r["sdk_t"] for r in rows]
    hz = 1.0 / st.median(dts) if dts else float("nan")
    print(
        f"  {name:6s}: {hz:7.1f} Hz（SDK 時刻の間隔の中央値）  "
        f"host_t − sdk_t: 中央値 {st.median(lag) * 1000:+.2f} ms, 5〜95% {pct(lag, 5) * 1000:+.2f}〜{pct(lag, 95) * 1000:+.2f} ms"
    )


def pose_at(polls, t):
    # 時刻 t に最も近い記録を返す（読取間隔が数 ms なので補間はしない）。
    lo, hi = 0, len(polls) - 1
    while lo < hi:
        mid = (lo + hi) // 2
        if polls[mid]["host_t"] < t:
            lo = mid + 1
        else:
            hi = mid
    best = lo
    if lo > 0 and abs(polls[lo - 1]["host_t"] - t) < abs(polls[lo]["host_t"] - t):
        best = lo - 1
    return polls[best]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("dir")
    ap.add_argument("--skip", type=float, default=3.0, help="冒頭の除外秒数（VIO の立ち上がり）")
    ap.add_argument("--from", dest="t_from", type=float, default=None, help="静止区間の開始（記録開始からの秒）")
    ap.add_argument("--to", dest="t_to", type=float, default=None, help="静止区間の終了（記録開始からの秒）")
    ap.add_argument("--all", action="store_true", help="不安定（pose_status=1）の点も集計に含める")
    a = ap.parse_args()

    meta = read_meta(os.path.join(a.dir, "meta.txt"))
    polls = read_csv(os.path.join(a.dir, "poll.csv"))
    if not polls:
        sys.exit("poll.csv が空")
    t0 = polls[0]["host_t"]

    print(f"# {os.path.basename(os.path.normpath(a.dir))}")
    print(
        f"機器 {meta.get('device', '?')}  ファーム {meta.get('firmware', '?')}  SDK {meta.get('sdk', '?')}  "
        f"表示モード {meta.get('display_mode', '?')}  DoF {meta.get('dof', '?')}"
    )

    # ---- 読取 ----
    dts = [(b["host_t"] - a_["host_t"]) * 1000 for a_, b in zip(polls, polls[1:])]
    dur = polls[-1]["host_t"] - t0
    errs = sum(1 for r in polls if r["rc"] != 0)
    unstable = sum(1 for r in polls if r["rc"] == 0 and r["status"] != 0)
    print(f"\n## 読取（{dur:.1f} 秒, {len(polls)} 回）")
    print(f"  実効 {len(polls) / dur if dur else float('nan'):.1f} Hz  間隔 中央値 {st.median(dts):.2f} ms, 99% {pct(dts, 99):.2f} ms, 最大 {max(dts):.2f} ms")
    print(f"  エラー {errs} 回, 不安定 {unstable} 回（{100 * unstable / len(polls):.1f}%）")

    ok = [r for r in polls if r["rc"] == 0]
    changes = [b["host_t"] for a_, b in zip(ok, ok[1:]) if pos(a_) != pos(b) or quat(a_) != quat(b)]
    if len(changes) > 2:
        cd = [(y - x) * 1000 for x, y in zip(changes, changes[1:])]
        print(
            f"  姿勢が変わった読取 {100 * len(changes) / max(1, len(ok) - 1):.1f}%  "
            f"変化の間隔 中央値 {st.median(cd):.2f} ms → 実質 {1000 / st.median(cd):.0f} Hz 以上で更新"
        )
    else:
        print("  姿勢がほとんど変化していない（値が固定のまま？）")

    # ---- 各ストリーム ----
    print("\n## SDK からのストリーム（host_t − sdk_t がほぼ一定なら、同じ時計で比べられる）")
    stream_report("VIO", read_csv(os.path.join(a.dir, "vio.csv")))
    stream_report("IMU", read_csv(os.path.join(a.dir, "imu.csv")))
    stream_report("VSync", read_csv(os.path.join(a.dir, "vsync.csv")))

    # ---- 静止区間のブレ ----
    lo = t0 + (a.t_from if a.t_from is not None else a.skip)
    hi = t0 + a.t_to if a.t_to is not None else polls[-1]["host_t"]
    win = [r for r in ok if lo <= r["host_t"] <= hi and (a.all or r["status"] == 0)]
    kind = "全" if a.all else "安定の"
    print(f"\n## ブレ（{lo - t0:.1f}〜{hi - t0:.1f} 秒、{kind} {len(win)} 点。静止させていた区間でだけ意味がある）")
    if len(win) >= 10:
        ps = [pos(r) for r in win]
        mean = tuple(sum(p[i] for p in ps) / len(ps) for i in range(3))
        dev = [dist(p, mean) * 1000 for p in ps]
        sd = [st.pstdev([p[i] for p in ps]) * 1000 for i in range(3)]
        qs = [quat(r) for r in win]
        qm = qmean(qs)
        ang = [qangle_deg(q, qm) for q in qs]
        ts = [r["host_t"] - t0 for r in win]
        sl = [slope(ts, [p[i] for p in ps]) * 1000 * 60 for i in range(3)]
        yaws = [ypr_deg(q)[0] for q in qs]
        yaw_unwrapped = [yaws[0]]
        for y in yaws[1:]:
            yaw_unwrapped.append(yaw_unwrapped[-1] + wrap180(y - yaw_unwrapped[-1]))
        print(f"  位置: 標準偏差 x {sd[0]:.2f} / y {sd[1]:.2f} / z {sd[2]:.2f} mm、平均からの距離 RMS {math.sqrt(sum(d * d for d in dev) / len(dev)):.2f} mm、最大 {max(dev):.2f} mm")
        print(f"  向き: 平均からの角度 RMS {math.sqrt(sum(x * x for x in ang) / len(ang)):.3f}°、最大 {max(ang):.3f}°")
        print(f"  ズレの速さ（直線近似）: 位置 {math.sqrt(sum(s * s for s in sl)):.1f} mm/分（x {sl[0]:+.1f}, y {sl[1]:+.1f}, z {sl[2]:+.1f}）、yaw {slope(ts, yaw_unwrapped) * 60:+.3f}°/分")
    else:
        print("  点が足りない")

    # ---- 印（ズレ） ----
    marks = read_csv(os.path.join(a.dir, "marks.csv"))
    if marks:
        print("\n## 印ごとの姿勢（印 1 との差。同じ場所・同じ向きに戻して押したなら、これがズレ）")
        base = None
        for m in marks:
            seg = [r for r in ok if m["host_t"] - 0.5 <= r["host_t"] <= m["host_t"] and (a.all or r["status"] == 0)]
            if not seg:
                print(f"  印 {int(m['mark'])} {m.get('label', '')}: 直前 0.5 秒に安定した姿勢がない")
                continue
            p = tuple(st.median([pos(r)[i] for r in seg]) for i in range(3))
            q = qmean([quat(r) for r in seg])
            y = ypr_deg(q)[0]
            if base is None:
                base = (p, q, y, m["host_t"])
                print(f"  印 {int(m['mark'])} {m.get('label', '')}: 基準（{m['host_t'] - t0:.1f} 秒）")
                continue
            dp = [(p[i] - base[0][i]) * 1000 for i in range(3)]
            print(
                f"  印 {int(m['mark'])} {m.get('label', '')}: {m['host_t'] - base[3]:.1f} 秒後  "
                f"位置 {math.sqrt(sum(d * d for d in dp)):.1f} mm（x {dp[0]:+.1f}, y {dp[1]:+.1f}, z {dp[2]:+.1f}）  "
                f"向き {qangle_deg(q, base[1]):.2f}°（yaw {wrap180(y - base[2]):+.2f}°）"
            )

    # ---- 先読み ----
    if "ppx" in polls[0] and not meta.get("predict", "").startswith("none"):
        X = float(meta["predict"])
        print(f"\n## 先読み（predict_time = {X:g} を渡した姿勢）")
        horizons_p, horizons_a, err_pred, err_naive = [], [], [], []
        # 隣の点だけで速度を出すとノイズで速度が大きく出て、先読み時間を短く見積もる。前後 25 ms 離す。
        step = st.median([b["host_t"] - a_["host_t"] for a_, b in zip(ok, ok[1:])]) or 0.008
        k = max(1, round(0.025 / step))
        for i in range(k, len(ok) - k):
            r, prev, nxt = ok[i], ok[i - k], ok[i + k]
            if r.get("prc", 1) != 0:
                continue
            dt = nxt["host_t"] - prev["host_t"]
            if dt <= 0:
                continue
            v = [(pos(nxt)[k] - pos(prev)[k]) / dt for k in range(3)]
            speed = math.sqrt(sum(x * x for x in v))
            w = math.radians(qangle_deg(quat(nxt), quat(prev))) / dt
            dpos = dist(pos(r, "p"), pos(r))
            dang = math.radians(qangle_deg(quat(r, "p"), quat(r)))
            if speed > 0.15:
                horizons_p.append(dpos / speed)
            if w > math.radians(20):
                horizons_a.append(dang / w)
            if 0 < X < 1:
                fut = pose_at(ok, r["host_t"] + X)
                if abs(fut["host_t"] - (r["host_t"] + X)) < 0.01:
                    err_pred.append(dist(pos(r, "p"), pos(fut)) * 1000)
                    err_naive.append(dist(pos(r), pos(fut)) * 1000)
        if horizons_p:
            print(f"  位置のずらし量 ÷ 速度 = 実際の先読み時間: 中央値 {st.median(horizons_p) * 1000:.1f} ms（{len(horizons_p)} 点）")
        if horizons_a:
            print(f"  角度のずらし量 ÷ 角速度 = 実際の先読み時間: 中央値 {st.median(horizons_a) * 1000:.1f} ms（{len(horizons_a)} 点）")
        if not horizons_p and not horizons_a:
            print("  動きが小さくて判定できない。頭を左右に振りながら記録する")
        print("  → 中央値が渡した値（秒）とほぼ同じなら単位は秒。極端に大きい・壊れているならナノ秒など別単位を疑う")
        if err_pred:
            print(
                f"  {X * 1000:.0f} ms 後の実測との差: 先読みあり RMS {math.sqrt(sum(e * e for e in err_pred) / len(err_pred)):.2f} mm / "
                f"先読みなし RMS {math.sqrt(sum(e * e for e in err_naive) / len(err_naive)):.2f} mm"
            )


if __name__ == "__main__":
    main()
