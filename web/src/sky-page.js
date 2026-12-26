// 空モード。ISS を空の実際の方向に重ねる。頭の向きはブリッジの 3DoF（暗くても取れる。ブリッジは --dof 3 で起動）。
// 操作（キー）: N 北合わせ（北を向いて押す）、←→ 北を 1° ずつ直す、T 次の通過の 1 分前へ、0 今に戻す、X 早送り、
//               +/− 拡大率、M 片目／左右、H 文字を消す、F 全画面。ブリッジがないときは、マウスのドラッグで見回せる。
import * as THREE from "three";
import { IssTelemetry } from "./iss/telemetry.js";
import { JOINT_ITEMS } from "./iss/items.js";
import { modelAngleDeg } from "./iss/model-joints.js";
import { loadIssModel } from "./iss-model.js";
import { HeadPose } from "./head-pose.js";
import { StereoRig } from "./stereo.js";
import { IssOrbit, loadGp } from "./sky/orbit.js";
import { azElToWorld, eciDirToWorld, issModelMatrix, northOffsetRad } from "./sky/frames.js";
import { textSprite } from "./sky/labels.js";

const params = new URLSearchParams(location.search);
const num = (k, d) => (params.has(k) ? Number(params.get(k)) : d);
// 3DoF は起動から 4 秒ほど、首の回転を 3 分の 1 しか追わない（計測 F2）。その間は向きを使わない。
const WARMUP_MS = 5000;
const SKY_R = 200; // 空の目印を置く距離（m）。十分遠いので、左右の目でずれない
const ISS_DIST = 150;
const ISS_WIDTH_M = 109;
const COMPASS = ["北", "北北東", "北東", "東北東", "東", "東南東", "南東", "南南東", "南", "南南西", "南西", "西南西", "西", "西北西", "北西", "北北西"];
const compass = (az) => COMPASS[Math.round(az / 22.5) % 16];

const state = {
  sbs: params.get("mode") !== "mono",
  hud: true,
  magDeg: num("mag", 6), // ISS の幅が空でこの角度に見えるまで拡大する（実物は 1 分角ほどで点にしか見えない）
  northRad: Number(localStorage.getItem("sky.northRad") || 0),
  northAt: Number(localStorage.getItem("sky.northAt") || 0),
  timeOffsetMs: 0,
  speed: 1,
};

const { OBSERVER } = await import("../local-config.js").catch(() => import("../local-config.example.js"));
const usingExample = !(await import("../local-config.js").then(() => true, () => false));

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(num("dpr", 1));
renderer.setSize(innerWidth, innerHeight);
renderer.setClearColor(0x000000, 1);
document.body.prepend(renderer.domElement);

const scene = new THREE.Scene();
scene.add(new THREE.HemisphereLight(0xffffff, 0x222233, 0.6));
const sunLight = new THREE.DirectionalLight(0xffffff, 3);
scene.add(sunLight, sunLight.target);

// 部屋（ブリッジの座標）を北合わせの角度だけ回したものが、空の世界（X 東、Y 上、北 −Z）。
const room = new THREE.Group();
scene.add(room);
const rig = new StereoRig({ ipd: num("ipd", 63) / 1000, diagFovDeg: num("fov", 52), far: 2000 });
room.add(rig.head);

// 地平線と方角の目印
{
  const pts = [];
  for (let a = 0; a <= 360; a += 2) pts.push(new THREE.Vector3(...azElToWorld(a, 0)).multiplyScalar(SKY_R));
  scene.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0x335533 })));
  for (const [az, t] of [[0, "N 北"], [90, "E 東"], [180, "S 南"], [270, "W 西"]]) {
    const s = textSprite(t, { color: az === 0 ? "#e66" : "#7a7", worldHeight: 10 });
    s.position.set(...azElToWorld(az, 3)).multiplyScalar(SKY_R);
    scene.add(s);
  }
  for (const el of [30, 60]) {
    const ring = [];
    for (let a = 0; a <= 360; a += 3) ring.push(new THREE.Vector3(...azElToWorld(a, el)).multiplyScalar(SKY_R));
    scene.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(ring), new THREE.LineBasicMaterial({ color: 0x1c2a1c })));
  }
}

// ISS：方向に置く入れ物と、目印の輪と文字
const issHolder = new THREE.Group();
scene.add(issHolder);
const issModelRoot = new THREE.Group();
issHolder.add(issModelRoot);
const marker = new THREE.Mesh(new THREE.RingGeometry(0.92, 1, 64), new THREE.MeshBasicMaterial({ color: 0xffcc44, side: THREE.DoubleSide, depthTest: false, transparent: true, opacity: 0.8 }));
marker.renderOrder = 9;
issHolder.add(marker);
let issLabel = null;

// 通過の道筋
const trackLine = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0xffcc44, transparent: true, opacity: 0.5 }));
scene.add(trackLine);
const trackTicks = new THREE.Group();
scene.add(trackTicks);

// 見えていないときに ISS の方へ向ける矢印（頭についていく）
const guide = new THREE.Mesh(new THREE.ConeGeometry(0.04, 0.14, 16), new THREE.MeshBasicMaterial({ color: 0xffcc44, depthTest: false, transparent: true, opacity: 0.9 }));
guide.renderOrder = 11;
scene.add(guide);

const tel = new IssTelemetry();
tel.start();
const head = new HeadPose();
let firstPoseAt = null;

let orbit = null, gpInfo = null, gpError = null;
loadGp().then((r) => { gpInfo = r; orbit = new IssOrbit(r.gp, OBSERVER); updatePasses(); }).catch((e) => { gpError = e.message; });

let model = null;
loadIssModel(undefined, { merge: true }).then((m) => { model = m; issModelRoot.add(m.scene); });

let passes = [], passesAt = 0, shownPass = null;
function updatePasses() {
  const now = simNow();
  passes = orbit.passes(new Date(now - 15 * 60e3), 48);
  passesAt = now;
}
function currentPass(now) {
  return passes.find((p) => p.set.getTime() > now) ?? null;
}
function drawTrack(p) {
  if (shownPass === p) return;
  shownPass = p;
  trackTicks.clear();
  if (!p) { trackLine.geometry.setFromPoints([]); return; }
  const pts = orbit.track(p.rise, p.set, 5).map((q) => new THREE.Vector3(...azElToWorld(q.azDeg, q.elDeg)).multiplyScalar(SKY_R));
  trackLine.geometry.dispose();
  trackLine.geometry = new THREE.BufferGeometry().setFromPoints(pts);
  // 1 分ごとの時刻
  for (let t = Math.ceil(p.rise.getTime() / 60e3) * 60e3; t < p.set.getTime(); t += 60e3) {
    const q = orbit.at(new Date(t));
    const s = textSprite(new Date(t).toTimeString().slice(0, 5), { color: "#a93", worldHeight: 4 });
    s.position.set(...azElToWorld(q.azDeg, q.elDeg + 2)).multiplyScalar(SKY_R);
    trackTicks.add(s);
  }
}

let simBase = Date.now(), simBaseReal = Date.now();
function simNow() { return simBase + (Date.now() - simBaseReal) * state.speed + state.timeOffsetMs; }
function setSim(ms) { simBase = ms; simBaseReal = Date.now(); state.timeOffsetMs = 0; }

// マウスで見回す（ブリッジがないとき）
let mouseYaw = 0, mousePitch = 0.35, dragging = false;
addEventListener("mousedown", () => { dragging = true; });
addEventListener("mouseup", () => { dragging = false; });
addEventListener("mousemove", (e) => {
  if (!dragging) return;
  mouseYaw += e.movementX * 0.004;
  mousePitch = Math.max(-0.2, Math.min(Math.PI / 2, mousePitch + e.movementY * 0.004));
});

const huds = [document.getElementById("hudL"), document.getElementById("hudR")];
const setHud = (t) => { for (const h of huds) h.innerHTML = t; };
const fmtT = (d) => d.toTimeString().slice(0, 8);
const M3 = new THREE.Matrix4(), V = new THREE.Vector3(), Q = new THREE.Quaternion();
let hudT = 0;

function frame() {
  const nowReal = performance.now();
  const now = simNow();
  const p = head.latest;
  if (p && firstPoseAt == null) firstPoseAt = nowReal;
  const warming = p && nowReal - firstPoseAt < WARMUP_MS;
  const useHead = p && !warming;
  if (useHead) {
    rig.head.position.set(0, 0, 0); // 3DoF の位置は首のモデルで、空には意味がない
    rig.head.quaternion.fromArray(p.quaternion);
  } else {
    rig.head.position.set(0, 0, 0);
    rig.head.quaternion.setFromEuler(new THREE.Euler(mousePitch, -mouseYaw, 0, "YXZ"));
  }
  room.rotation.y = useHead ? state.northRad : 0;
  document.body.classList.toggle("glasses", !!p);
  document.body.classList.toggle("mono", !state.sbs);

  let pos = null;
  if (orbit) {
    if (now - passesAt > 3600e3 || now < passesAt - 60e3) updatePasses();
    pos = orbit.at(new Date(now));
    const dir = azElToWorld(pos.azDeg, pos.elDeg);
    issHolder.position.set(...dir).multiplyScalar(ISS_DIST);
    const scale = (Math.tan((state.magDeg * Math.PI) / 180) * ISS_DIST) / ISS_WIDTH_M;
    issModelRoot.scale.setScalar(scale);
    const cur = tel.current(Date.now());
    const R = issModelMatrix(pos.eci, pos.velEci, pos.gmst, orbit.obsGeo, cur.attitude.q);
    M3.set(R[0][0], R[0][1], R[0][2], 0, R[1][0], R[1][1], R[1][2], 0, R[2][0], R[2][1], R[2][2], 0, 0, 0, 0, 1);
    issModelRoot.quaternion.setFromRotationMatrix(M3);
    if (model) for (const j of JOINT_ITEMS) model.setJoint(j.key, modelAngleDeg(j.key, cur.joints[j.key].angle));
    // 目印の輪はいつもこちらを向ける
    marker.scale.setScalar(Math.tan((state.magDeg * 0.75 * Math.PI) / 180) * ISS_DIST);
    marker.lookAt(0, 0, 0);
    const s = new THREE.Vector3(pos.sunEci.x, pos.sunEci.y, pos.sunEci.z).normalize();
    sunLight.position.set(...eciDirToWorld(s.toArray(), pos.gmst, orbit.obsGeo)).multiplyScalar(100);
    // ISS が地平線の下なら、輪を暗くする
    marker.material.opacity = pos.elDeg > 0 ? 0.85 : 0.25;
    drawTrack(currentPass(now));

    // 案内の矢印：視野の外なら、頭の前 1 m で ISS の方を指す
    rig.head.updateMatrixWorld(true);
    const fwd = V.set(0, 0, -1).applyQuaternion(rig.head.getWorldQuaternion(Q));
    const target = new THREE.Vector3(...dir);
    const off = fwd.angleTo(target);
    guide.visible = off > (20 * Math.PI) / 180;
    if (guide.visible) {
      const hp = rig.head.getWorldPosition(new THREE.Vector3());
      guide.position.copy(hp).addScaledVector(fwd, 1).addScaledVector(new THREE.Vector3(0, -1, 0).applyQuaternion(Q), 0.25);
      const toward = target.clone().sub(fwd.clone().multiplyScalar(target.dot(fwd))).normalize();
      guide.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), toward);
    }
  }

  rig.render(renderer, scene, { sbs: state.sbs });

  if (state.hud && nowReal - hudT > 250) {
    hudT = nowReal;
    const lines = [];
    const tStr = fmtT(new Date(now)) + (state.speed !== 1 || Math.abs(now - Date.now()) > 2000 ? `（早送り ${state.speed} 倍、今から ${Math.round((now - Date.now()) / 60e3)} 分）` : "");
    lines.push(`${tStr}  ${OBSERVER.name}${usingExample ? '<span class="warn">（例の場所。local-config.js を作る）</span>' : ""}`);
    if (gpError) lines.push(`<span class="warn">軌道要素を取れない: ${gpError}</span>`);
    if (pos) {
      lines.push(`ISS ${compass(pos.azDeg)}（${pos.azDeg.toFixed(0)}°）高度 ${pos.elDeg.toFixed(1)}°  距離 ${Math.round(pos.rangeKm)} km  ${pos.elDeg > 0 ? (pos.sunlit ? "日が当たっている" : "地球の影") : "地平線の下"}`);
      const np = currentPass(now);
      if (np) {
        const inPass = now >= np.rise.getTime();
        lines.push(`${inPass ? "通過中" : "次の通過"} ${fmtT(np.rise)}〜${fmtT(np.set)}  最高 ${np.top.elDeg.toFixed(0)}°（${compass(np.top.azDeg)}）  ${compass(np.riseAzDeg)}→${compass(np.setAzDeg)}  ${np.visible ? "肉眼で見える" : "見えない（明るい／影）"}`);
      }
      const age = (Date.now() - orbit.epochMs()) / 3600e3;
      lines.push(`軌道要素 ${age.toFixed(0)} 時間前${gpInfo?.from === "stale-cache" ? '<span class="warn">（取り直せず古い値）</span>' : ""}  拡大 ${state.magDeg}°`);
    }
    if (!p) lines.push(`ブリッジ ${head.connected ? "接続" : "未接続"}：マウスで見回し`);
    else if (warming) lines.push(`<span class="warn">首を止めてください（向きが落ち着くまで ${Math.ceil((WARMUP_MS - (nowReal - firstPoseAt)) / 1000)} 秒）</span>`);
    else lines.push(`北合わせ ${state.northAt ? `${Math.round((Date.now() - state.northAt) / 60e3)} 分前` : '<span class="warn">まだ（北を向いて N）</span>'}  ${(state.northRad * 180 / Math.PI).toFixed(1)}°`);
    lines.push("N 北合わせ  ←→ 微調整  T 次の通過  0 今  X 早送り  +/− 拡大  M 片目  H 消す");
    setHud(lines.join("\n"));
  }
}
renderer.setAnimationLoop(frame);

addEventListener("keydown", (e) => {
  const k = e.key;
  if (k === "n" || k === "N") {
    if (!head.latest) return;
    const before = state.northRad;
    state.northRad = northOffsetRad(head.latest.quaternion);
    // 押し直したときの差が、3DoF の yaw のずれ（計測用に残す）
    if (state.northAt) console.log(`北合わせ: 前回から ${((Date.now() - state.northAt) / 60e3).toFixed(1)} 分、差 ${(((state.northRad - before) * 180) / Math.PI).toFixed(2)}°`);
    state.northAt = Date.now();
    localStorage.setItem("sky.northRad", String(state.northRad));
    localStorage.setItem("sky.northAt", String(state.northAt));
  } else if (k === "ArrowLeft" || k === "ArrowRight") {
    state.northRad += ((k === "ArrowLeft" ? 1 : -1) * Math.PI) / 180;
    localStorage.setItem("sky.northRad", String(state.northRad));
  } else if (k === "t" || k === "T") {
    const np = orbit && passes.find((p) => p.rise.getTime() > simNow() + 60e3);
    if (np) setSim(np.rise.getTime() - 60e3);
  } else if (k === "0") { state.speed = 1; setSim(Date.now()); }
  else if (k === "x" || k === "X") { const cur = simNow(); state.speed = { 1: 10, 10: 60, 60: 1 }[state.speed]; setSim(cur); }
  else if (k === "+" || k === "=") state.magDeg = Math.min(30, state.magDeg + 1);
  else if (k === "-") state.magDeg = Math.max(1, state.magDeg - 1);
  else if (k === "m" || k === "M") state.sbs = !state.sbs;
  else if (k === "h" || k === "H") { state.hud = !state.hud; setHud(""); }
  else if (k === "f" || k === "F") document.documentElement.requestFullscreen?.();
});
addEventListener("resize", () => renderer.setSize(innerWidth, innerHeight));
window.__sky = { state, head, tel, rig, get orbit() { return orbit; }, get passes() { return passes; }, get model() { return model; }, renderer, scene };
