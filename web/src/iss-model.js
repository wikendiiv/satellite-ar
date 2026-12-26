// ISS モデルを読み、関節を部品の回転で回せるようにする。model.html と iss.html で共通。
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/addons/loaders/DRACOLoader.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { MODEL_JOINTS } from "./iss/model-joints.js";

export const MODEL_URL = "./model/iss.glb";

export async function loadIssModel(url = MODEL_URL, { merge = false } = {}) {
  const draco = new DRACOLoader().setDecoderPath("./node_modules/three/examples/jsm/libs/draco/");
  const gltf = await new GLTFLoader().setDRACOLoader(draco).loadAsync(url);
  const scene = gltf.scene;
  let triangles = 0;
  scene.traverse((o) => { if (o.isMesh) triangles += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3; });
  fixCutouts(scene);
  const joints = {}, missing = [];
  for (const [key, m] of Object.entries(MODEL_JOINTS)) {
    const obj = scene.getObjectByName(m.node);
    if (!obj) { missing.push(m.node); continue; }
    // 初期の形からの回転として当てる（部品はもともと少し傾けて置かれているものがある）
    joints[key] = { obj, base: obj.quaternion.clone(), axis: new THREE.Vector3(m.axis === "x" ? 1 : 0, 0, m.axis === "z" ? 1 : 0) };
  }
  const q = new THREE.Quaternion();
  const setJoint = (key, deg) => {
    const j = joints[key];
    if (j) j.obj.quaternion.copy(j.base).multiply(q.setFromAxisAngle(j.axis, THREE.MathUtils.degToRad(deg)));
  };
  const merged = merge ? mergeRigid(scene, new Set(Object.values(joints).map((j) => j.obj))) : null;
  // 分解表示で、glTF のノードと、そのノードの形を描く中身とを見分けるのに使う
  const isNode = (o) => gltf.parser.associations.get(o)?.nodes !== undefined;
  return { scene, joints, missing, triangles, setJoint, merged, isNode };
}

// 骨組みなど多くの材質が「半透明」になっているが、絵はほぼ「透明か不透明か」のどちらか。
// そのままだと奥行きが書かれず、描く順番で柱や覆いが消えて見え、裏と表で 2 回ずつ描かれて重い。型抜きに変える。
function fixCutouts(root) {
  root.traverse((o) => {
    const m = o.material;
    if (!o.isMesh || !m.transparent || m.opacity < 1) return;
    m.transparent = false;
    m.depthWrite = true;
    m.alphaTest = 0.5;
    m.alphaToCoverage = true;
  });
}

// 一緒に動く部品（同じ関節の下）で、材質が同じものを 1 つにまとめる。
// 部品が 800 以上あり、左右の目で 2600 回ほど描く指示を出すと、それだけで 1 枚 12 ms かかったため。
// 部品の名前は消えるので、分解して見せる表示では使わない。
export function mergeRigid(root, anchors) {
  root.updateMatrixWorld(true);
  const buckets = new Map();
  const inv = new THREE.Matrix4(), rel = new THREE.Matrix4();
  root.traverse((o) => {
    // 関節の部品そのものや、下に部品を持つものを外すと、その下がまるごと消えるので触らない
    if (!o.isMesh || anchors.has(o) || o.children.length) return;
    let a = o.parent;
    while (a && a !== root && !anchors.has(a)) a = a.parent;
    a = a ?? root;
    const g = o.geometry;
    const key = [a.uuid, o.material.uuid, Object.keys(g.attributes).sort().join(","), g.index ? "i" : "n"].join("|");
    if (!buckets.has(key)) buckets.set(key, { anchor: a, material: o.material, meshes: [] });
    buckets.get(key).meshes.push(o);
  });
  let before = 0, after = 0;
  for (const b of buckets.values()) {
    before += b.meshes.length;
    if (b.meshes.length < 2) { after++; continue; }
    inv.copy(b.anchor.matrixWorld).invert();
    const geoms = b.meshes.map((m) => {
      const g = m.geometry.clone();
      rel.multiplyMatrices(inv, m.matrixWorld);
      g.applyMatrix4(rel);
      // 鏡に映した部品は、焼き込むと面の表裏が逆になるので並びを戻す
      if (rel.determinant() < 0 && g.index) {
        const ix = g.index.array;
        for (let i = 0; i < ix.length; i += 3) { const t = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t; }
      }
      return g;
    });
    const mg = mergeGeometries(geoms, false);
    if (!mg) { after += b.meshes.length; continue; }
    const mesh = new THREE.Mesh(mg, b.material);
    b.anchor.add(mesh);
    for (const m of b.meshes) { m.removeFromParent(); m.geometry.dispose(); }
    for (const g of geoms) g.dispose();
    after++;
  }
  return { before, after };
}
