import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/addons/loaders/DRACOLoader.js";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { JOINT_ITEMS } from "./iss/items.js";
import { MODEL_JOINTS } from "./iss/model-joints.js";

const $ = (id) => document.getElementById(id);
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(devicePixelRatio);
renderer.setSize(innerWidth, innerHeight);
document.body.prepend(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(40, innerWidth / innerHeight, 0.5, 2000);
camera.position.set(60, 45, 90);
const controls = new OrbitControls(camera, renderer.domElement);
scene.add(new THREE.HemisphereLight(0xffffff, 0x333344, 1.2));
const sun = new THREE.DirectionalLight(0xffffff, 2.5);
sun.position.set(50, 100, 80);
scene.add(sun);

// 鏡像になっていないかを目で確かめるための、向きの印（モデルの座標：+X 前、+Y 天頂、+Z 右舷）
const AXES = [
  { dir: [1, 0, 0], text: "前 +X", color: "#f55" },
  { dir: [0, 1, 0], text: "天頂 +Y", color: "#5f5" },
  { dir: [0, 0, 1], text: "右舷 +Z", color: "#59f" },
];
const AXIS_LEN = 45;
for (const a of AXES) {
  scene.add(new THREE.ArrowHelper(new THREE.Vector3(...a.dir), new THREE.Vector3(), AXIS_LEN, a.color, 3, 1.5));
  a.el = Object.assign(document.createElement("div"), { className: "axis", textContent: a.text });
  a.el.style.color = a.color;
  document.body.append(a.el);
}

const joints = {};
function setAngle(key, deg) {
  const j = joints[key];
  if (!j) return;
  j.obj.quaternion.copy(j.base).multiply(new THREE.Quaternion().setFromAxisAngle(j.axis, THREE.MathUtils.degToRad(deg)));
  j.out.value = `${deg}°`;
}

const draco = new DRACOLoader().setDecoderPath("./node_modules/three/examples/jsm/libs/draco/");
const t0 = performance.now();
new GLTFLoader().setDRACOLoader(draco).load(
  "./model/iss.glb",
  (gltf) => {
    scene.add(gltf.scene);
    let tris = 0;
    gltf.scene.traverse((o) => { if (o.isMesh) tris += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3; });
    const size = new THREE.Box3().setFromObject(gltf.scene).getSize(new THREE.Vector3());
    const missing = [];
    for (const item of JOINT_ITEMS) {
      const m = MODEL_JOINTS[item.key];
      const obj = gltf.scene.getObjectByName(m.node);
      if (!obj) { missing.push(m.node); continue; }
      const input = Object.assign(document.createElement("input"), { type: "range", min: 0, max: 360, step: 1, value: 0 });
      const out = document.createElement("output");
      const label = document.createElement("label");
      label.append(`${item.label}`, input, out);
      $("sliders").append(label);
      joints[item.key] = { obj, base: obj.quaternion.clone(), axis: new THREE.Vector3(m.axis === "x" ? 1 : 0, 0, m.axis === "z" ? 1 : 0), out };
      input.addEventListener("input", () => setAngle(item.key, Number(input.value)));
      setAngle(item.key, 0);
    }
    $("status").textContent =
      `読み込み ${((performance.now() - t0) / 1000).toFixed(1)} 秒、三角形 ${(tris / 1e6).toFixed(2)} M\n` +
      `大きさ ${size.x.toFixed(1)} × ${size.y.toFixed(1)} × ${size.z.toFixed(1)} m（X × Y × Z）` +
      (missing.length ? `\n見つからない部品: ${missing.join(", ")}` : "");
    window.__model = { scene: gltf.scene, tris, size: size.toArray(), missing, joints: Object.keys(joints) };
  },
  undefined,
  (err) => { $("status").textContent = `読み込みに失敗: ${err.message ?? err}`; console.error(err); },
);

$("reset").addEventListener("click", () => {
  for (const input of $("sliders").querySelectorAll("input")) { input.value = 0; input.dispatchEvent(new Event("input")); }
});

addEventListener("resize", () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

const v = new THREE.Vector3();
let frames = 0, fpsT = performance.now();
renderer.setAnimationLoop(() => {
  controls.update();
  renderer.render(scene, camera);
  for (const a of AXES) {
    v.set(...a.dir).multiplyScalar(AXIS_LEN + 4).project(camera);
    a.el.style.left = `${(v.x + 1) / 2 * innerWidth}px`;
    a.el.style.top = `${(1 - v.y) / 2 * innerHeight}px`;
  }
  frames++;
  const now = performance.now();
  if (now - fpsT > 1000) { window.__fps = frames * 1000 / (now - fpsT); frames = 0; fpsT = now; }
});
