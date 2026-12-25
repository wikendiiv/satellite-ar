// ISS の TimeStamp は、前の年の 12 月 31 日 0 時（UTC）からの時間（h）。1 月 1 日 0 時が 24.0。
// 年は書かれていないので、受け取った時刻にいちばん近くなる年を選ぶ（年をまたぐ前後でずれないように）。

const HOUR_MS = 3600e3;
const base = (year) => Date.UTC(year - 1, 11, 31);

export function issHoursToMs(hours, nearMs = Date.now()) {
  const y = new Date(nearMs).getUTCFullYear();
  let best = NaN;
  for (const year of [y - 1, y, y + 1]) {
    const t = base(year) + hours * HOUR_MS;
    if (Number.isNaN(best) || Math.abs(t - nearMs) < Math.abs(best - nearMs)) best = t;
  }
  return best;
}

export function msToIssHours(ms) {
  return (ms - base(new Date(ms).getUTCFullYear())) / HOUR_MS;
}
