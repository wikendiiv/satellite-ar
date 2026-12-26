// 十字キー：今の場所から、押した向きにいちばん近いものを選ぶ。横にそれるほど遠いとみなす。
export function nearestToward(from, cands, dx, dy, min = 8) {
  let best = null, bestCost = Infinity;
  for (const c of cands) {
    const vx = c.x - from.x, vy = c.y - from.y;
    if (vx * dx + vy * dy < min) continue;
    const cost = Math.hypot(vx, vy) + 2.5 * Math.abs(vx * dy - vy * dx);
    if (cost < bestCost) { bestCost = cost; best = c; }
  }
  return best;
}
