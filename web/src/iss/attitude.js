// 四元数は成分 0 がスカラー。yaw・pitch・roll は 3-2-1 の順で、ISS Mimic のダッシュボードと同じ式。
// 配信の値は丸められていて長さが 1 からわずかにずれるので、先に長さ 1 にそろえる。

export const norm = (q) => Math.hypot(...q);

export function yprDeg(q) {
  const n = norm(q);
  const [q0, q1, q2, q3] = q.map((c) => c / n);
  const c11 = q0 * q0 + q1 * q1 - q2 * q2 - q3 * q3;
  const c12 = 2 * (q1 * q2 + q0 * q3);
  const c13 = 2 * (q1 * q3 - q0 * q2);
  const c23 = 2 * (q2 * q3 + q0 * q1);
  const c33 = q0 * q0 - q1 * q1 - q2 * q2 + q3 * q3;
  const d = 180 / Math.PI;
  return {
    yaw: Math.atan2(c12, c11) * d,
    pitch: Math.asin(Math.max(-1, Math.min(1, -c13))) * d,
    roll: Math.atan2(c23, c33) * d,
  };
}
