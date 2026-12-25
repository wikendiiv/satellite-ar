// 配信が止まっている間（通信が切れている間も含む）に使う近似。
// 数字は ISS Mimic の録画（実データ 24 時間、MIT ライセンス）で見たもの。

// SARJ は太陽を追って、軌道 1 周で 1 回転する。録画では 92.9 分だった。
export const ORBIT_S = 92.9 * 60;
export const SARJ_DEG_PER_S = 360 / ORBIT_S;

// 録画の 8 枚の BGA は、1 つの角度から決まる対称な形だった（2A = 4B = b、4A = 2B = 360 − b、1A = 3B = 180 − b、3A = 1B = 180 + b）。
export const DEFAULT_BGA_DEG = 37.85;
export const DEFAULT_TRRJ_DEG = 49.93;

// 進行方向と地球の方向（LVLH）にそろえた姿勢（+XVV）。ふだんの ISS は、ここから 10 度ほどずれた姿勢（TEA）で飛ぶ。
export const LVLH_ALIGNED_Q = [1, 0, 0, 0];

const wrap = (deg) => ((deg % 360) + 360) % 360;

// 左舷は角度が減り、右舷は増える（右舷 = 360 − 左舷）。
// last があれば、そこから回し続ける。なければ時刻から位相を決める（開き直しても同じ角度になるように）。
export function sarjDeg(side, nowMs, last = null) {
  const dir = side === "port" ? -1 : 1;
  if (last) return wrap(last.value + dir * SARJ_DEG_PER_S * ((nowMs - last.t) / 1000));
  return wrap(dir * SARJ_DEG_PER_S * (nowMs / 1000));
}

export function defaultBgaDeg(key) {
  const b = DEFAULT_BGA_DEG;
  return { bga2A: b, bga4B: b, bga4A: 360 - b, bga2B: 360 - b, bga1A: 180 - b, bga3B: 180 - b, bga3A: 180 + b, bga1B: 180 + b }[key];
}
