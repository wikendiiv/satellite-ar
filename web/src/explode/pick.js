// 光線が最初に当たる部品を探す。three.js の Raycaster は三角形を全部調べるので、最大 17 ms かかる。
// 形ごとに三角形を箱の木に整理しておき、毎コマ探しても遅れないようにする。
import * as THREE from "three";

const LEAF = 12;

export class TriTree {
  constructor(geometry) {
    const p = geometry.attributes.position, ix = geometry.index;
    const n = (ix ? ix.count : p.count) / 3;
    const pos = (this.pos = new Float32Array(n * 9));
    const cen = new Float32Array(n * 3);
    for (let i = 0; i < n * 3; i++) {
      const v = ix ? ix.getX(i) : i;
      pos[i * 3] = p.getX(v); pos[i * 3 + 1] = p.getY(v); pos[i * 3 + 2] = p.getZ(v);
    }
    for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) cen[i * 3 + k] = (pos[i * 9 + k] + pos[i * 9 + 3 + k] + pos[i * 9 + 6 + k]) / 3;
    const tri = (this.tri = new Uint32Array(n));
    for (let i = 0; i < n; i++) tri[i] = i;
    const box = [], node = [];
    const build = (a, b) => {
      const id = node.length / 2, lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity], cl = [Infinity, Infinity, Infinity], ch = [-Infinity, -Infinity, -Infinity];
      for (let i = a; i < b; i++) for (let k = 0; k < 3; k++) {
        const t = tri[i], c = cen[t * 3 + k];
        if (c < cl[k]) cl[k] = c; if (c > ch[k]) ch[k] = c;
        for (let j = 0; j < 3; j++) { const v = pos[t * 9 + j * 3 + k]; if (v < lo[k]) lo[k] = v; if (v > hi[k]) hi[k] = v; }
      }
      box.push(...lo, ...hi); node.push(0, 0);
      const s = [ch[0] - cl[0], ch[1] - cl[1], ch[2] - cl[2]], ax = s[0] > s[1] ? (s[0] > s[2] ? 0 : 2) : s[1] > s[2] ? 1 : 2;
      let m = a;
      if (b - a > LEAF && s[ax] > 0) {
        const mid = (cl[ax] + ch[ax]) / 2;
        for (let i = a; i < b; i++) if (cen[tri[i] * 3 + ax] < mid) { const t = tri[i]; tri[i] = tri[m]; tri[m++] = t; }
      }
      // 葉：[-(始まり + 1), 数]、枝：[左, 右]
      if (m === a || m === b) { node[id * 2] = -(a + 1); node[id * 2 + 1] = b - a; return id; }
      const l = build(a, m), r = build(m, b);
      node[id * 2] = l; node[id * 2 + 1] = r;
      return id;
    };
    if (n) build(0, n);
    this.box = new Float32Array(box); this.node = new Int32Array(node);
  }

  // 当たった所までの距離（向きの長さを 1 とした倍率）。best より遠ければ best を返す
  hit(o, d, best = Infinity) {
    const { box, node, pos, tri } = this;
    if (!node.length) return best;
    const inv = [1 / d.x, 1 / d.y, 1 / d.z], org = [o.x, o.y, o.z], stack = [0];
    while (stack.length) {
      const i = stack.pop();
      if (boxHit(box, i * 6, org, inv) >= best) continue;
      const a = node[i * 2], b = node[i * 2 + 1];
      if (a >= 0) { stack.push(a, b); continue; }
      for (let j = -a - 1, e = j + b; j < e; j++) { const t = triHit(pos, tri[j] * 9, o, d); if (t < best) best = t; }
    }
    return best;
  }
}

function boxHit(b, i, o, inv) {
  let t0 = 0, t1 = Infinity;
  for (let k = 0; k < 3; k++) {
    let a = (b[i + k] - o[k]) * inv[k], c = (b[i + 3 + k] - o[k]) * inv[k];
    if (a > c) { const t = a; a = c; c = t; }
    if (a > t0) t0 = a; if (c < t1) t1 = c;
  }
  return t0 <= t1 ? t0 : Infinity;
}
// Möller–Trumbore 法。表裏は区別しない
function triHit(p, i, o, d) {
  const ax = p[i], ay = p[i + 1], az = p[i + 2];
  const e1x = p[i + 3] - ax, e1y = p[i + 4] - ay, e1z = p[i + 5] - az, e2x = p[i + 6] - ax, e2y = p[i + 7] - ay, e2z = p[i + 8] - az;
  const hx = d.y * e2z - d.z * e2y, hy = d.z * e2x - d.x * e2z, hz = d.x * e2y - d.y * e2x;
  const det = e1x * hx + e1y * hy + e1z * hz;
  if (det > -1e-14 && det < 1e-14) return Infinity;
  const f = 1 / det, sx = o.x - ax, sy = o.y - ay, sz = o.z - az;
  const u = f * (sx * hx + sy * hy + sz * hz);
  if (u < 0 || u > 1) return Infinity;
  const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
  const v = f * (d.x * qx + d.y * qy + d.z * qz);
  if (v < 0 || u + v > 1) return Infinity;
  const t = f * (e2x * qx + e2y * qy + e2z * qz);
  return t > 0 ? t : Infinity;
}

export class Picker {
  constructor(meshes) {
    this.meshes = meshes;
    this.trees = new Map();
    this.todo = [...new Set(meshes.map((m) => m.geometry))];
    for (const g of this.todo) if (!g.boundingBox) g.computeBoundingBox();
  }
  tree(g) { let t = this.trees.get(g); if (!t) this.trees.set(g, (t = new TriTree(g))); return t; }
  // 木を作る手間（全部で 1 秒あまり）を、少しずつ前もって済ませる
  warm(budgetMs) {
    const t0 = performance.now();
    while (this.todo.length && performance.now() - t0 < budgetMs) this.tree(this.todo.pop());
    return this.todo.length;
  }
  // 部品と同じ座標の光線で、いちばん手前の部品を返す
  pick(ray, accept) {
    const cand = [];
    for (const m of this.meshes) {
      if (!accept(m)) continue;
      _i.copy(m.matrixWorld).invert();
      _o.copy(ray.origin).applyMatrix4(_i);
      _e.copy(ray.origin).add(ray.direction).applyMatrix4(_i).sub(_o);
      const b = m.geometry.boundingBox;
      _b.set([b.min.x, b.min.y, b.min.z, b.max.x, b.max.y, b.max.z]);
      const t = boxHit(_b, 0, [_o.x, _o.y, _o.z], [1 / _e.x, 1 / _e.y, 1 / _e.z]);
      if (t < Infinity) cand.push({ m, t, o: _o.clone(), d: _e.clone() });
    }
    cand.sort((a, b) => a.t - b.t);
    let best = Infinity, mesh = null;
    for (const c of cand) {
      if (c.t >= best) break;
      const t = this.tree(c.m.geometry).hit(c.o, c.d, best);
      if (t < best) { best = t; mesh = c.m; }
    }
    return mesh ? { mesh, t: best } : null;
  }
}
const _i = new THREE.Matrix4(), _o = new THREE.Vector3(), _e = new THREE.Vector3(), _b = new Float32Array(6);
