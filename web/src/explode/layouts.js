// 分解したときの置き場所。座標は、分解していないときのモデルの座標（メートル）。
// 各項目は { c: 中心, r: 半径 } を持ち、戻り値は { t: 置く中心, f: 縮める倍率 }。
import * as THREE from "three";

// 中心にほぼ重なる部品は向きが決まらないので、球の上に均等に散らした向きを使う
function fallbackDir(i, n) {
  const y = 1 - (2 * (i + 0.5)) / Math.max(n, 1);
  const a = i * 2.39996;
  const r = Math.sqrt(1 - y * y);
  return new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r);
}

function dirFrom(center, c, i, n, minLen) {
  const d = c.clone().sub(center);
  const L = d.length();
  return L > minLen ? d.divideScalar(L) : fallbackDir(i, n);
}

// 案A・C：中心から外へ、同じ幅の隙間をあけて広げる。離れたものほど遠くへ飛ばすと全体が大きくなりすぎるため。
export function spreadRadial(parent, kids, gap = 0.5) {
  return kids.map((k, i) => {
    if (k.kind === "body") return { t: k.c.clone(), f: 1 };
    const n = dirFrom(parent.c, k.c, i, kids.length, 0.12 * parent.r);
    return { t: k.c.clone().addScaledVector(n, gap * parent.r + 0.4 * k.r), f: 1 };
  });
}
