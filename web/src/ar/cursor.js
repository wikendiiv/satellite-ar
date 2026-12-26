// グラスの中のポインタ。部屋の 1 点に置き、頭を動かしてもその場に残る。
// 視野の外へ出そうになったら、縁に引っかけて連れてくる（見失わないように）。
import * as THREE from "three";

const v = new THREE.Vector3(), qi = new THREE.Quaternion();

// 頭から見た方向（右、上。前へ 1 進むごとのずれ）
export function toView(p, head, out = {}) {
  v.copy(p).sub(head.position).applyQuaternion(qi.copy(head.quaternion).invert());
  out.front = v.z < -0.01;
  out.x = v.x / -v.z; out.y = v.y / -v.z;
  return out;
}

export class Cursor {
  constructor() { this.p = new THREE.Vector3(0, 0, -1.5); this.view = {}; }
  // dx, dy：動かす量（頭から見た右・上）。limX, limY：視野の端。動いたら true
  update(head, dist, dx, dy, limX, limY) {
    const s = toView(this.p, head, this.view);
    let x = s.front ? s.x + dx : 0, y = s.front ? s.y + dy : 0;
    x = Math.min(Math.max(x, -limX), limX); y = Math.min(Math.max(y, -limY), limY);
    const moved = !s.front || Math.abs(x - s.x) > 1e-6 || Math.abs(y - s.y) > 1e-6;
    if (moved) this.p.set(x, y, -1).normalize().multiplyScalar(dist).applyQuaternion(head.quaternion).add(head.position);
    return moved;
  }
  aim(ray, head) { ray.origin.copy(head.position); ray.direction.copy(this.p).sub(head.position).normalize(); return ray; }
}
