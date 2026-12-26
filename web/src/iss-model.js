// ISS モデルを読み、関節を部品の回転で回せるようにする。model.html と iss.html で共通。
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/addons/loaders/DRACOLoader.js";
import { MODEL_JOINTS } from "./iss/model-joints.js";

export const MODEL_URL = "./model/iss.glb";

export async function loadIssModel(url = MODEL_URL) {
  const draco = new DRACOLoader().setDecoderPath("./node_modules/three/examples/jsm/libs/draco/");
  const gltf = await new GLTFLoader().setDRACOLoader(draco).loadAsync(url);
  const scene = gltf.scene;
  let triangles = 0;
  scene.traverse((o) => { if (o.isMesh) triangles += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3; });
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
  return { scene, joints, missing, triangles, setJoint };
}
