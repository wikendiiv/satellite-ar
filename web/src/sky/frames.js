// 空モードの座標。画面の世界は X 東、Y 上、Z 南（北が −Z。Three.js のカメラの前が −Z なので、北を向くと前になる）。
const norm = (v) => { const n = Math.hypot(...v); return v.map((c) => c / n); };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const D2R = Math.PI / 180;

// 方位角（北から東回り）と高度から、世界での向き。
export function azElToWorld(azDeg, elDeg) {
  const a = azDeg * D2R, e = elDeg * D2R;
  return [Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e)];
}

// 地球中心の慣性座標（ECI）の向きを、観測する場所の世界の向きにする。
export function eciDirToWorld(v, gmst, { latitude: phi, longitude: lam }) {
  const c = Math.cos(gmst), s = Math.sin(gmst);
  const f = [v[0] * c + v[1] * s, -v[0] * s + v[1] * c, v[2]];
  const E = [-Math.sin(lam), Math.cos(lam), 0];
  const N = [-Math.sin(phi) * Math.cos(lam), -Math.sin(phi) * Math.sin(lam), Math.cos(phi)];
  const U = [Math.cos(phi) * Math.cos(lam), Math.cos(phi) * Math.sin(lam), Math.sin(phi)];
  return [dot(E, f), dot(U, f), -dot(N, f)];
}

const quatToMat = ([w, x, y, z]) => [
  [1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y)],
  [2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x)],
  [2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)],
];
const mul = (A, B) => A.map((r) => [0, 1, 2].map((j) => r[0] * B[0][j] + r[1] * B[1][j] + r[2] * B[2][j]));
// モデルの座標（前 +X、天頂 +Y、右舷 +Z）から機体の座標（前 +X、右舷 +Y、天底 +Z）へ
const MODEL_TO_BODY = [[1, 0, 0], [0, 0, 1], [0, -1, 0]];

// モデルを、空の世界でどう回すか（3×3、行ごと）。
// 機体の向き = LVLH（位置と速度から）× テレメトリの姿勢。LVLH は Z が地球の中心、Y が軌道面の法線の逆向き。
export function issModelMatrix(rEci, vEci, gmst, obsGeo, attitudeQ = [1, 0, 0, 0]) {
  const r = [rEci.x, rEci.y, rEci.z], v = [vEci.x, vEci.y, vEci.z];
  const z = norm(r.map((c) => -c));
  const y = norm(cross(v, r));
  const x = cross(y, z);
  const W = [x, y, z].map((a) => eciDirToWorld(a, gmst, obsGeo));
  const lvlhToWorld = [0, 1, 2].map((i) => [W[0][i], W[1][i], W[2][i]]);
  return mul(mul(lvlhToWorld, quatToMat(attitudeQ)), MODEL_TO_BODY);
}

// 北合わせ。頭の向き（部屋の座標の四元数 [x, y, z, w]、ブリッジと同じ並び）で北を向いているとして、部屋を世界に回す角度を返す。
export function northOffsetRad([x, y, z, w]) {
  // 頭の前（−Z）を回した向きの水平成分
  const fx = -2 * (x * z + w * y), fz = -(1 - 2 * (x * x + y * y));
  return -Math.atan2(-fx, -fz);
}
