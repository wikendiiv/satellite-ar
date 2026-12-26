// 手の 21 点（MediaPipe の並び）から、操作に使う手の形を見分ける。
// 0 手首、1〜4 親指、5〜8 人差し指、9〜12 中指、13〜16 薬指、17〜20 小指（各指は付け根→先）。
// 画像の座標ではなく、MediaPipe の 3D 座標（worldLandmarks、メートル）を渡す。
// 画像の上で長さを見ると、指をカメラへ向けたときに伸びた指も短く映り、曲がっていると見間違えるため。

const sub = (a, b) => [a.x - b.x, a.y - b.y, (a.z ?? 0) - (b.z ?? 0)];
const len = (v) => Math.hypot(...v);
const d = (a, b) => len(sub(a, b));
function angleDeg(u, v) {
  const c = (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / Math.max(len(u) * len(v), 1e-9);
  return (Math.acos(Math.min(1, Math.max(-1, c))) * 180) / Math.PI;
}

export const FINGERS = { thumb: [1, 2, 3, 4], index: [5, 6, 7, 8], middle: [9, 10, 11, 12], ring: [13, 14, 15, 16], pinky: [17, 18, 19, 20] };

// 指の曲がり：付け根から先までの 2 つの関節の曲がり角の合計（まっすぐで 0°、握ると 150° 以上）
export function bends(p) {
  const out = {};
  for (const [name, [a, b, c, e]] of Object.entries(FINGERS)) {
    out[name] = angleDeg(sub(p[b], p[a]), sub(p[c], p[b])) + angleDeg(sub(p[c], p[b]), sub(p[e], p[c]));
  }
  return out;
}

// 手の大きさ（手首〜中指の付け根）で割る：手の大きさの個人差によらず同じしきい値で見る
export function handScale(p) { return Math.max(d(p[0], p[9]), 1e-6); }
export function pinchRatio(p) { return d(p[4], p[8]) / handScale(p); }

// 2026-12-26 の採点 2 回（各形 4 秒、約 100 コマずつ）から決めた。
// - 人差し指はパーでも 50〜70° と出るので、ほかの指より甘く見る。
// - つまむときはほかの指も曲がるので、つまみの近さだけで決める（グーは中央 0.40、つまむは 0.12）。
// - 指さしの小指は、ほかの指の陰に隠れて 20〜150° と暴れるので見ない。中指と薬指の曲がりで決める。
export const TH = {
  pinch: 0.25,
  open: { index: 75, other: 60 },
  fist: { index: 90, other: 90 },
  // 伸びた指が人差し指 1 本だけなら指さし（中指・薬指は「伸びていない」で足りる）
  point: { index: 60, middle: 60, ring: 60 },
};

export function classify(p, th = TH) {
  const b = bends(p);
  const others = [b.middle, b.ring, b.pinky];
  if (pinchRatio(p) < th.pinch) return "pinch";
  if (b.index < th.open.index && others.every((x) => x < th.open.other)) return "open";
  if (b.index > th.fist.index && others.every((x) => x > th.fist.other)) return "fist";
  if (b.index < th.point.index && b.middle >= th.point.middle && b.ring >= th.point.ring) return "point";
  return "other";
}

// 同じ形が続いたときだけ確定する：一瞬の見間違いで分解や結合が起きないように
export class GestureFilter {
  constructor(holdMs = 250) { this.holdMs = holdMs; this.raw = null; this.since = 0; this.stable = "none"; }
  update(g, nowMs) {
    if (g !== this.raw) { this.raw = g; this.since = nowMs; }
    if (nowMs - this.since >= this.holdMs) this.stable = g;
    return this.stable;
  }
}
