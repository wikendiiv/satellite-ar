// グラス用の画面。ブリッジの頭の姿勢で左右の目のカメラを動かし、テレメトリ連動の ISS を部屋に置く。
// 操作（キー）: R 原点合わせ、1〜4 縮尺、↑↓ 距離、M 片目／左右、H 表示の切り替え、[ ] 目の間隔、P 先読み
import * as THREE from "three";
import { IssTelemetry } from "./iss/telemetry.js";
import { JOINT_ITEMS } from "./iss/items.js";
import { modelAngleDeg, attitudeToDisplay } from "./iss/model-joints.js";
import { loadIssModel } from "./iss-model.js";
import { HeadPose } from "./head-pose.js";
import { StereoRig } from "./stereo.js";

const params = new URLSearchParams(location.search);
const num = (k, d) => (params.has(k) ? Number(params.get(k)) : d);
const SCALES = [1 / 200, 1 / 100, 1 / 50, 1 / 20];
const state = {
  scaleIdx: 1,
  distance: num("distance", 1.5),
  sbs: params.get("mode") !== "mono",
  hud: true,
  predictMs: num("predict", 16),
};

const renderer = new THREE.WebGLRenderer({ antialias: true });
// グラスの画面は 1 ピクセル = 1 ドット。高解像度の画面で開いたときに描く量が 4 倍にならないようにする。
renderer.setPixelRatio(num("dpr", 1));
renderer.setSize(innerWidth, innerHeight);
renderer.setClearColor(0x000000, 1);
document.body.prepend(renderer.domElement);

const scene = new THREE.Scene();
scene.add(new THREE.HemisphereLight(0xffffff, 0x222233, 1.3));
const sun = new THREE.DirectionalLight(0xffffff, 2.5);
sun.position.set(1, 2, 1.5);
scene.add(sun);

const rig = new StereoRig({ ipd: num("ipd", 63) / 1000, diagFovDeg: num("fov", 52) });
scene.add(rig.head);

// 部屋の座標（ブリッジと同じ OpenGL の向き：X 右、Y 上、Z 手前）。原点は原点合わせをした時の頭の位置。
// ISS は進行方向を奥に、トラスを左右にして置く。天頂が部屋の上。
const anchor = new THREE.Group();
anchor.rotation.y = Math.PI / 2;
scene.add(anchor);
const attitude = new THREE.Group();
anchor.add(attitude);
function placeAnchor() {
  anchor.position.set(0, 0, -state.distance);
  anchor.scale.setScalar(SCALES[state.scaleIdx]);
}
placeAnchor();

const tel = new IssTelemetry();
tel.start();
const head = new HeadPose({ predictS: state.predictMs / 1000 });

let model = null;
loadIssModel(undefined, { merge: params.get("merge") !== "0" }).then((m) => {
  model = m;
  // 回転の中心を機体の中央（トラス S0 のあたり）にする。モデルの原点がちょうどそこにある。
  attitude.add(m.scene);
});

const qd = new THREE.Quaternion();
let frames = 0, fps = 0, fpsT = performance.now();
const huds = [document.getElementById("hudL"), document.getElementById("hudR")];
const setHud = (t) => { for (const h of huds) h.textContent = t; };
let hudT = 0;

function frame() {
  const now = performance.now();
  const p = head.latest;
  if (p) {
    rig.head.position.fromArray(p.position);
    rig.head.quaternion.fromArray(p.quaternion);
  }
  const cur = tel.current(Date.now());
  if (model) {
    const [w, x, y, z] = attitudeToDisplay(cur.attitude.q);
    attitude.quaternion.copy(qd.set(x, y, z, w));
    for (const j of JOINT_ITEMS) model.setJoint(j.key, modelAngleDeg(j.key, cur.joints[j.key].angle));
  }
  rig.render(renderer, scene, { sbs: state.sbs });

  frames++;
  if (now - fpsT >= 1000) { fps = (frames * 1000) / (now - fpsT); frames = 0; fpsT = now; }
  if (state.hud && now - hudT > 250) {
    hudT = now;
    const age = head.ageMs(now);
    const dev = !head.hello ? "-" : head.hello.source === "fake" ? "偽データ" : head.device?.state === "searching" ? "グラスを探している" : "グラス";
    setHud(
      `ブリッジ ${head.connected ? "接続" : "未接続"}（${dev}）  ${head.rateHz(now)} Hz  ${p ? (p.status === 0 ? "安定" : "不安定") : ""}\n` +
      `姿勢の古さ ${Number.isFinite(age) ? age.toFixed(1) : "-"} ms（読んでから描くまで。向きは ${state.predictMs} ms 先読み）  描画 ${fps.toFixed(0)} fps\n` +
      `ISS ${cur.source === "live" ? "実データ" : "近似"}  縮尺 1:${Math.round(1 / SCALES[state.scaleIdx])}  距離 ${state.distance.toFixed(1)} m  目の間隔 ${(rig.ipd * 1000).toFixed(0)} mm\n` +
      `R 原点  1-4 縮尺  ↑↓ 距離  M 片目  H 消す`);
  }
  document.body.classList.toggle("mono", !state.sbs);
}
renderer.setAnimationLoop(frame);

addEventListener("keydown", (e) => {
  if (e.key === "r" || e.key === "R") head.recenter();
  else if (e.key >= "1" && e.key <= "4") { state.scaleIdx = Number(e.key) - 1; placeAnchor(); }
  else if (e.key === "ArrowUp") { state.distance = Math.min(20, state.distance + 0.1); placeAnchor(); }
  else if (e.key === "ArrowDown") { state.distance = Math.max(0.3, state.distance - 0.1); placeAnchor(); }
  else if (e.key === "m" || e.key === "M") state.sbs = !state.sbs;
  else if (e.key === "h" || e.key === "H") { state.hud = !state.hud; setHud(""); }
  else if (e.key === "[") rig.setIpd(Math.max(0.05, rig.ipd - 0.001));
  else if (e.key === "]") rig.setIpd(Math.min(0.08, rig.ipd + 0.001));
  else if (e.key === "p" || e.key === "P") { state.predictMs = state.predictMs ? 0 : 16; head.setPredict(state.predictMs / 1000); }
  else if (e.key === "f" || e.key === "F") document.documentElement.requestFullscreen?.();
});

addEventListener("resize", () => renderer.setSize(innerWidth, innerHeight));
window.__ar = { renderer, scene, head, tel, rig, state, get model() { return model; }, get fps() { return fps; } };
