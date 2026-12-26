// テレメトリの関節と、NASA モデル（IGOAL 版）の回転部品の対応。
// 回転の中心はモデルの側で、すでに関節の位置に置かれている。軸は部品自身の座標で、SARJ と BGA は Z、TRRJ は X。
//
// 部品の回転 = sign × (テレメトリの角度 − zeroDeg)。根拠は notes/step4-integration.md。
// - SARJ: 物理から sign = −1（右舷は機体の +Y まわりに増え、左舷は減る。部品の Z 軸はどちらも内向き）。
//   録画で日陰の中央の角度は右舷 187.7°・左舷 172.3°。そのとき羽の軸は前後を向くはずで、それがモデルの初期の形。
//   7.7° のずれは姿勢（TEA）の傾きと見て、姿勢の側で回すので、zeroDeg は 180°。
// - BGA: 8 枚が同じ太陽を向くには zeroDeg が 0/90/180/270 のどれかでないといけない。どれかは実データで決める。仮に 180°。
// - TRRJ: 決め手がない。仮の値。
export const MODEL_JOINTS = {
  sarjPort: { node: "PORT_ALPHA_ROT", axis: "z", sign: -1, zeroDeg: 180 },
  sarjStbd: { node: "STBD_ALPHA_ROT", axis: "z", sign: -1, zeroDeg: 180 },
  bga2A: { node: "PORT_BETA_ROT_2A", axis: "z", sign: -1, zeroDeg: 180 },
  bga4A: { node: "PORT_BETA_ROT_4A", axis: "z", sign: -1, zeroDeg: 180 },
  bga2B: { node: "PORT_BETA_ROT_2B", axis: "z", sign: -1, zeroDeg: 180 },
  bga4B: { node: "PORT_BETA_ROT_4B", axis: "z", sign: -1, zeroDeg: 180 },
  bga1A: { node: "STBD_BETA_ROT_1A", axis: "z", sign: -1, zeroDeg: 180 },
  bga3A: { node: "STBD_BETA_ROT_3A", axis: "z", sign: -1, zeroDeg: 180 },
  bga1B: { node: "STBD_BETA_ROT_1B", axis: "z", sign: -1, zeroDeg: 180 },
  bga3B: { node: "STBD_BETA_ROT_3B", axis: "z", sign: -1, zeroDeg: 180 },
  trrjPort: { node: "PORT_TRRJ_GAMMA_ROT", axis: "x", sign: -1, zeroDeg: 0 },
  trrjStbd: { node: "STBD_TRRJ_GAMMA_ROT", axis: "x", sign: -1, zeroDeg: 0 },
};

export const GROUPS = { sarj: /^sarj/, bga: /^bga/, trrj: /^trrj/ };

// 実データと見比べて直せるよう、グループごとに上書きできる。
export function modelAngleDeg(key, telemetryDeg, override = {}) {
  const j = MODEL_JOINTS[key];
  const g = Object.keys(GROUPS).find((k) => GROUPS[k].test(key));
  const sign = override[g]?.sign ?? j.sign;
  const zero = override[g]?.zeroDeg ?? j.zeroDeg;
  const d = sign * (telemetryDeg - zero);
  return ((d % 360) + 540) % 360 - 180;
}

// 四元数はテレメトリと同じ並び（成分 0 がスカラー）。
const qmul = ([aw, ax, ay, az], [bw, bx, by, bz]) => [
  aw * bw - ax * bx - ay * by - az * bz,
  aw * bx + ax * bw + ay * bz - az * by,
  aw * by - ax * bz + ay * bw + az * bx,
  aw * bz + ax * by - ay * bx + az * bw,
];
const S = Math.SQRT1_2;
// LVLH（前 +X、右 +Y、地球 +Z）から画面（前 +X、上 +Y、右 +Z）へ。X まわり +90°。
const Q_DISPLAY = [S, S, 0, 0];
const Q_DISPLAY_INV = [S, -S, 0, 0];

// テレメトリの姿勢（LVLH から見た機体の向き）を、画面の座標での回転にする。
// モデルはすでに画面の座標で作ってあるので、同じ座標の変換で挟む。
export function attitudeToDisplay(q) {
  const n = Math.hypot(...q);
  return qmul(qmul(Q_DISPLAY, q.map((c) => c / n)), Q_DISPLAY_INV);
}

// 回転をベクトルに当てる（試験と矢印の向きに使う）。
export function rotate(q, [x, y, z]) {
  const [, rx, ry, rz] = qmul(qmul(q, [0, x, y, z]), [q[0], -q[1], -q[2], -q[3]]);
  return [rx, ry, rz];
}
