// 向きの矢印と、その先の文字。文字は HTML で重ねる（3D の文字より軽く、読みやすい）。
import * as THREE from "three";

export function addAxes(scene, list, { length = 45, origin = [0, 0, 0] } = {}) {
  const o = new THREE.Vector3(...origin);
  const items = list.map((a) => {
    const len = a.length ?? length;
    const arrow = new THREE.ArrowHelper(new THREE.Vector3(...a.dir).normalize(), o, len, a.color, 3, 1.5);
    scene.add(arrow);
    const el = Object.assign(document.createElement("div"), { className: "axis", textContent: a.text });
    el.style.color = a.color;
    document.body.append(el);
    return { ...a, len, arrow, el };
  });
  const v = new THREE.Vector3();
  return {
    items,
    setDir(i, dir) { items[i].dir = dir; items[i].arrow.setDirection(new THREE.Vector3(...dir).normalize()); },
    update(camera) {
      for (const a of items) {
        v.set(...a.dir).normalize().multiplyScalar(a.len + 4).add(o).project(camera);
        a.el.style.display = v.z < 1 ? "" : "none";
        a.el.style.left = `${(v.x + 1) / 2 * innerWidth}px`;
        a.el.style.top = `${(1 - v.y) / 2 * innerHeight}px`;
      }
    },
  };
}
