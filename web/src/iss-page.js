import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { IssTelemetry } from "./iss/telemetry.js";
import { JOINT_ITEMS } from "./iss/items.js";
import { MODEL_JOINTS, GROUPS, modelAngleDeg, attitudeToDisplay } from "./iss/model-joints.js";
import { loadIssModel } from "./iss-model.js";
import { addAxes } from "./view-axes.js";

const $ = (id) => document.getElementById(id);
const f = (x, d = 1) => (Number.isFinite(x) ? x.toFixed(d) : "-");
const SOURCE = {
  live: '<span class="ok">実データ</span>',
  hold: '<span class="warn">最後の値</span>',
  extrapolated: '<span class="warn">回し続け</span>',
  default: '<span class="warn">初期値</span>',
};

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(devicePixelRatio);
renderer.setSize(innerWidth, innerHeight);
document.body.prepend(renderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(40, innerWidth / innerHeight, 0.5, 2000);
camera.position.set(70, 40, 100);
const controls = new OrbitControls(camera, renderer.domElement);
scene.add(new THREE.HemisphereLight(0xffffff, 0x223344, 1.2));
const sun = new THREE.DirectionalLight(0xffffff, 2.5);
sun.position.set(50, 100, 80);
scene.add(sun);

// 画面の座標は LVLH にそろえる。矢印は LVLH の向きで、機体は姿勢の分だけその中で回る。
const axes = addAxes(scene, [
  { dir: [1, 0, 0], text: "進行方向", color: "#f55" },
  { dir: [0, 1, 0], text: "天頂", color: "#5f5" },
  { dir: [0, -1, 0], text: "地球", color: "#58f" },
  { dir: [1, 0, 0], text: "機首", color: "#fc4", length: 28 },
], { length: 40 });

const tel = new IssTelemetry();
tel.addEventListener("error", (e) => { $("errors").textContent += `購読エラー ${e.detail.code}: ${e.detail.message}\n`; });
tel.start();

// 合わせ込みの入力。グループごとに向きと 0° を変えられる。
const override = {};
for (const g of Object.keys(GROUPS)) {
  const first = Object.entries(MODEL_JOINTS).find(([k]) => GROUPS[g].test(k))[1];
  override[g] = { sign: first.sign, zeroDeg: first.zeroDeg };
  const wrap = document.createElement("div");
  const sign = Object.assign(document.createElement("select"), { innerHTML: '<option value="1">+1</option><option value="-1">−1</option>' });
  sign.value = String(first.sign);
  const zero = Object.assign(document.createElement("input"), { type: "number", step: 0.1, value: first.zeroDeg });
  sign.addEventListener("change", () => { override[g].sign = Number(sign.value); });
  zero.addEventListener("input", () => { override[g].zeroDeg = Number(zero.value) || 0; });
  const l1 = document.createElement("label"), l2 = document.createElement("label");
  l1.append(`${g.toUpperCase()} 向き `, sign);
  l2.append("0° の位置 ", zero);
  wrap.append(l1, l2);
  $("tune").append(wrap);
}

$("joints").innerHTML = "<tr><th>関節</th><th>テレメトリ</th><th>出どころ</th><th>モデル</th></tr>" +
  JOINT_ITEMS.map((j) => `<tr><td>${j.label}</td><td id="t-${j.key}">-</td><td id="s-${j.key}">-</td><td id="m-${j.key}">-</td></tr>`).join("");

let model = null;
const t0 = performance.now();
loadIssModel().then((m) => {
  model = m;
  // 姿勢で回すための入れ物。モデルの根はそのまま（向きと単位を直してある）。
  const holder = new THREE.Group();
  holder.add(m.scene);
  scene.add(holder);
  model.holder = holder;
  $("status").textContent = `読み込み ${((performance.now() - t0) / 1000).toFixed(1)} 秒、三角形 ${(m.triangles / 1e6).toFixed(2)} M` +
    (m.missing.length ? `、見つからない部品: ${m.missing.join(", ")}` : "");
}).catch((err) => { $("status").textContent = `読み込みに失敗: ${err.message ?? err}`; console.error(err); });

// 早送りは近似のときだけ。実データの時刻を進めると、古いと判定されてしまう。
let virtualMs = Date.now(), lastReal = Date.now();
function now() {
  const real = Date.now();
  const live = tel.current(real).source === "live";
  virtualMs = live ? real : virtualMs + (real - lastReal) * Number($("speed").value);
  lastReal = real;
  return virtualMs;
}

const qd = new THREE.Quaternion();
let lastPanel = 0;
renderer.setAnimationLoop(() => {
  const t = now();
  const cur = tel.current(t);
  if (model) {
    const [w, x, y, z] = attitudeToDisplay(cur.attitude.q);
    model.holder.quaternion.copy(qd.set(x, y, z, w));
    const nose = new THREE.Vector3(1, 0, 0).applyQuaternion(qd);
    axes.setDir(3, nose.toArray());
    for (const j of JOINT_ITEMS) model.setJoint(j.key, modelAngleDeg(j.key, cur.joints[j.key].angle, override));
  }
  controls.update();
  renderer.render(scene, camera);
  axes.update(camera);

  if (performance.now() - lastPanel > 250) {
    lastPanel = performance.now();
    $("source").innerHTML = cur.source === "live" ? SOURCE.live : '<span class="warn">近似（配信が止まっている間）</span>';
    $("signal").textContent = { aos: "通信中", los: "通信が切れている", stale: "止まっている", unknown: "まだ届いていない" }[cur.signal.state];
    const a = cur.attitude;
    $("att").innerHTML = `yaw ${f(a.yaw, 2)}° pitch ${f(a.pitch, 2)}° roll ${f(a.roll, 2)}°（${SOURCE[a.source]}）`;
    for (const j of JOINT_ITEMS) {
      const v = cur.joints[j.key];
      $(`t-${j.key}`).textContent = `${f(v.angle)}°`;
      $(`s-${j.key}`).innerHTML = SOURCE[v.source];
      $(`m-${j.key}`).textContent = `${f(modelAngleDeg(j.key, v.angle, override))}°`;
    }
  }
});

addEventListener("resize", () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});
window.__iss = { tel, override, get model() { return model; } };
