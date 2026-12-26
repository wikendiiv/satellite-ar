// 部品を分けたまま、材質ごとに 1 回でまとめて描く（BatchedMesh）。
// 分解では部品ごとに動かして色も変えるので mergeRigid は使えず、1 つずつ描くと左右で 2800 回の指示になり間に合わないため。
import * as THREE from "three";

// 部品ごとの色の 4 番目の値を、光らせる強さとして使う（1 で光らない）
function withGlow(material) {
  const m = material.clone();
  m.onBeforeCompile = (s) => {
    s.fragmentShader = s.fragmentShader
      .replace("#include <color_fragment>", "diffuseColor.rgb *= vColor.rgb;")
      .replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\n\ttotalEmissiveRadiance += ( vColor.a - 1.0 ) * vec3( 0.12, 0.25, 0.5 );");
  };
  m.customProgramCacheKey = () => "glow";
  return m;
}

const layout = (g) => Object.keys(g.attributes).sort().map((n) => {
  const a = g.attributes[n];
  return `${n}${a.itemSize}${a.array.constructor.name}${a.normalized}`;
}).join() + (g.index ? "i" : "n");

export class Batches {
  // meshes の置き場所は root から見たもの（root は単位行列で、シーンには入れない）
  constructor(meshes) {
    this.group = new THREE.Group();
    this.slot = new Map(); // mesh → { batch, id }
    const by = new Map();
    for (const o of meshes) {
      const k = `${o.material.uuid}|${layout(o.geometry)}`;
      if (!by.has(k)) by.set(k, []);
      by.get(k).push(o);
    }
    const white = new THREE.Vector4(1, 1, 1, 1);
    for (const list of by.values()) {
      const shapes = new Map();
      let v = 0, x = 0;
      for (const o of list) {
        // 鏡に映した部品は面の表裏が逆になるので、並びを戻した形を使う
        const neg = o.matrixWorld.determinant() < 0, key = o.geometry.uuid + neg;
        if (shapes.has(key)) continue;
        shapes.set(key, { g: neg ? flipped(o.geometry) : o.geometry, id: -1 });
        v += o.geometry.attributes.position.count; x += o.geometry.index?.count ?? 0;
      }
      const batch = new THREE.BatchedMesh(list.length, v, x, withGlow(list[0].material));
      batch.sortObjects = false;
      // 全体を囲む球は部品が動くたびに変わる。部品ごとの判定があるので、全体の判定は切る
      batch.frustumCulled = false;
      for (const o of list) {
        const s = shapes.get(o.geometry.uuid + (o.matrixWorld.determinant() < 0));
        if (s.id < 0) s.id = batch.addGeometry(s.g);
        const id = batch.addInstance(s.id);
        batch.setMatrixAt(id, o.matrixWorld);
        batch.setColorAt(id, white);
        this.slot.set(o, { batch, id });
      }
      this.group.add(batch);
    }
  }
  move(mesh) { const s = this.slot.get(mesh); s.batch.setMatrixAt(s.id, mesh.matrixWorld); }
  tint(mesh, dim, glow) { const s = this.slot.get(mesh); s.batch.setColorAt(s.id, _c.set(dim, dim, dim, 1 + glow)); }
  show(mesh, on) { const s = this.slot.get(mesh); s.batch.setVisibleAt(s.id, on); }
}
const _c = new THREE.Vector4();

function flipped(g) {
  const c = g.clone();
  if (c.index) { const a = c.index.array; for (let i = 0; i < a.length; i += 3) { const t = a[i + 1]; a[i + 1] = a[i + 2]; a[i + 2] = t; } }
  return c;
}
