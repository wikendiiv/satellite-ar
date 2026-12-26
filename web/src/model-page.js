import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { JOINT_ITEMS } from "./iss/items.js";
import { loadIssModel } from "./iss-model.js";
import { addAxes } from "./view-axes.js";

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
const axes = addAxes(scene, [
  { dir: [1, 0, 0], text: "前 +X", color: "#f55" },
  { dir: [0, 1, 0], text: "天頂 +Y", color: "#5f5" },
  { dir: [0, 0, 1], text: "右舷 +Z", color: "#59f" },
]);

const t0 = performance.now();
loadIssModel().then((m) => {
  scene.add(m.scene);
  const size = new THREE.Box3().setFromObject(m.scene).getSize(new THREE.Vector3());
  const inputs = [];
  for (const item of JOINT_ITEMS) {
    if (!m.joints[item.key]) continue;
    const input = Object.assign(document.createElement("input"), { type: "range", min: 0, max: 360, step: 1, value: 0 });
    const out = document.createElement("output");
    const label = document.createElement("label");
    label.append(item.label, input, out);
    $("sliders").append(label);
    const apply = () => { m.setJoint(item.key, Number(input.value)); out.value = `${input.value}°`; };
    input.addEventListener("input", apply);
    apply();
    inputs.push(input);
  }
  $("reset").addEventListener("click", () => {
    for (const input of inputs) { input.value = 0; input.dispatchEvent(new Event("input")); }
  });
  $("status").textContent =
    `読み込み ${((performance.now() - t0) / 1000).toFixed(1)} 秒、三角形 ${(m.triangles / 1e6).toFixed(2)} M\n` +
    `大きさ ${size.x.toFixed(1)} × ${size.y.toFixed(1)} × ${size.z.toFixed(1)} m（X × Y × Z）` +
    (m.missing.length ? `\n見つからない部品: ${m.missing.join(", ")}` : "");
  window.__model = { scene: m.scene, tris: m.triangles, size: size.toArray(), missing: m.missing, joints: Object.keys(m.joints) };
}).catch((err) => { $("status").textContent = `読み込みに失敗: ${err.message ?? err}`; console.error(err); });

addEventListener("resize", () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

renderer.setAnimationLoop(() => {
  controls.update();
  renderer.render(scene, camera);
  axes.update(camera);
});
