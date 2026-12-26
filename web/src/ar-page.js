// グラス用の画面。ブリッジの頭の姿勢で左右の目のカメラを動かし、テレメトリ連動の ISS を部屋に置く。
// 分解・選択・カードはゲームコントローラーで操作する（Options で操作の一覧）。
// キー: R 原点合わせ、1〜4 縮尺、↑↓ 距離、M 片目／左右、H 状態の表示、[ ] 目の間隔、P 先読み、F 全画面
//       Space 広げる、G 結合、0 全部結合、C カード、L リスト、K 操作の一覧
import * as THREE from "three";
import { IssTelemetry } from "./iss/telemetry.js";
import { JOINT_ITEMS } from "./iss/items.js";
import { modelAngleDeg, attitudeToDisplay } from "./iss/model-joints.js";
import { loadIssModel } from "./iss-model.js";
import { HeadPose } from "./head-pose.js";
import { StereoRig } from "./stereo.js";
import { ExplodeCore, isFunc } from "./explode/core.js";
import { ListModel } from "./explode/list.js";
import { Pad, BTN, Repeater } from "./input/gamepad.js";
import { nearestToward } from "./input/nearest.js";
import { Cursor, toView } from "./ar/cursor.js";
import { CardPanel, ListPanel, LabelPanel, HelpPanel, PANEL_DIST } from "./ar/panels.js";

const params = new URLSearchParams(location.search);
const num = (k, d) => (params.has(k) ? Number(params.get(k)) : d);
const SCALES = [1 / 200, 1 / 100, 1 / 50, 1 / 20];
const state = {
  scaleIdx: 1,
  distance: num("distance", 1.5),
  sbs: params.get("mode") !== "mono",
  hud: true, card: true, list: true, help: false,
  mode: "model", // コントローラーのカーソルがいる所：model / list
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

// 分解して寄ると隣の部品が顔の前まで来る。近すぎるものは目が寄って疲れるので描かない
const rig = new StereoRig({ ipd: num("ipd", 63) / 1000, diagFovDeg: num("fov", 52), near: 0.35 });
scene.add(rig.head);

// 部屋の座標（ブリッジと同じ OpenGL の向き：X 右、Y 上、Z 手前）。原点は原点合わせをした時の頭の位置。
// table の原点に、いま見ているもの（全体か、選んだ部品）の中心が来る。
const table = new THREE.Group();
scene.add(table);
const placeTable = () => { table.position.set(0, 0, -state.distance); table.updateMatrixWorld(); };
placeTable();

const tel = new IssTelemetry();
tel.start();
const head = new HeadPose({ predictS: state.predictMs / 1000 });

// ---- 板とポインタ ----
// 板を置く左右の角度。全体を見るときは太陽電池の先が隠れるので外へよけ、部品に寄ったら近づける
const PANEL_YAW = { near: num("panel", 22), wide: num("panelwide", 32), active: 17 };
const yaw = { card: PANEL_YAW.wide, list: PANEL_YAW.wide };
const panels = {
  card: new CardPanel(), list: new ListPanel(), year: new LabelPanel(1000, 220), tip: new LabelPanel(560, 64),
  help: new HelpPanel({ r3: "向きと大きさを戻し、正面に置く" }),
};
panels.year.place(0, 11); panels.help.place(0, 0, 1.1);
panels.help.mesh.renderOrder = 120;
for (const p of Object.values(panels)) scene.add(p.mesh);
const ring = new THREE.Mesh(new THREE.RingGeometry(0.72, 1, 40), new THREE.MeshBasicMaterial({ color: 0x7cc4ff, transparent: true, depthTest: false, depthWrite: false }));
ring.renderOrder = 110; ring.visible = false;
scene.add(ring);

let core = null, list = null;
const cursor = new Cursor(), ray = new THREE.Ray();
let aimDist = state.distance;
// 板の描き直しは 1 枚 数 ms かかるので、変わったときだけ、続けて変わる間は落ち着くまで待つ
const redraw = { card: 0, list: 0 };
const touch = (now = performance.now()) => { redraw.card = redraw.list = now + 70; };

const loaded = loadIssModel().then((m) => {
  // 進行方向を奥に、トラスを左右にして置く。天頂が部屋の上。
  core = new ExplodeCore(m, { radius: 0.24, rootScale: SCALES[state.scaleIdx], home: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2) });
  list = new ListModel(core);
  table.add(core.stage);
  core.onChange = () => { for (const x of core.S.path) if (x !== core.focus) list.open.add(x); if (isFunc(list.at) && core.S.variant !== "A") list.at = core.tree; touch(); };
  core.onHover = (it) => {
    touch();
    if (it) panels.tip.draw(it.card.label + (it.children.length ? `（中身 ${it.children.length}）` : ""));
  };
  core.onYear = (year, names) => { panels.year.mesh.visible = !!year; if (year) panels.year.draw(String(year), names); };
  core.onChange();
});

// ---- 操作 ----
const pad = new Pad(), repeat = new Repeater();
let padOn = false, padSeen = false;
const shown = () => core.pulled ?? core.S.hover ?? core.focus;

const _q = new THREE.Quaternion(), _p = new THREE.Vector3(), toTableM = new THREE.Matrix4();
function tableRay() { toTableM.copy(table.matrixWorld).invert(); return cursor.aim(ray, rig.head).applyMatrix4(toTableM); }
function pickNow() { const h = core.pick(tableRay()); aimDist = h ? h.t : rig.head.position.distanceTo(table.position); return h?.it ?? null; }
const worldOf = (it) => core.toTable(it, new THREE.Vector3()).applyMatrix4(table.matrixWorld);

function setMode(mode) {
  core.release({ select: false });
  state.mode = mode;
  if (mode === "list") { state.list = true; core.setHover(rowHover(list.go(core.S.hover ?? core.focus))); }
  else if (list.at !== core.tree && !isFunc(list.at)) aimAt(list.at);
  touch();
}
const rowHover = (it) => (it === core.tree ? null : it);
// 当たり判定をせずに、その部品を指す（中心がすき間の部品もあるため）
function aimAt(it) { const w = worldOf(it); cursor.p.copy(w); aimDist = w.distanceTo(rig.head.position); core.setHover(it); }

// ポインタが動ける範囲（視野の縁の少し内側）。頭の前へ 1 進むごとのずれで表す
function viewLimit() {
  const y = Math.tan(THREE.MathUtils.degToRad(rig.left.fov / 2)) * 0.92;
  return { x: y * rig.left.aspect, y };
}
function padJump(dx, dy) {
  const lim = viewLimit();
  // 頭から見た角度を、机の画面と同じくらいの数字（ドット）に直して比べる
  const at = (p) => { const s = toView(p, rig.head); return { x: s.x * 1000, y: -s.y * 1000, front: s.front }; };
  const best = nearestToward(at(cursor.p), core.neighbors().filter((it) => it !== core.S.hover).map((it) => ({ it, ...at(worldOf(it)) }))
    // 視野の外へ飛ぶと、縁に引き戻されて別の部品を指してしまう
    .filter((c) => c.front && Math.abs(c.x) < lim.x * 1000 && Math.abs(c.y) < lim.y * 1000), dx, dy);
  if (best) aimAt(best.it);
}
// 選んだものは真ん中へ来る。元の色で見えるように、光らせるのはやめて、ポインタも真ん中へ戻す
function selectItem(it) {
  core.select(it);
  core.setHover(null);
  cursor.p.copy(table.position); aimDist = rig.head.position.distanceTo(table.position);
}
function goList(it) { core.setHover(rowHover(it)); touch(); }
function resetView() { head.recenter(); core.resetView(); }
function toggleHelp() { state.help = !state.help; core.release({ select: false }); }

function padStep(dt, now) {
  const s = pad.poll();
  // つながったら状態の表示は消す：リストの板に重なるため（H でまた出せる）
  if (s && !padOn && !padSeen) { padSeen = true; state.hud = false; setHud(""); }
  padOn = !!s;
  if (!s) { ring.visible = false; if (state.help) panels.help.update(null); return; }
  const D = s.down;
  if (D[BTN.options]) toggleHelp();
  if (state.help) { panels.help.update(s); ring.visible = false; return; }

  if (s.right[0] || s.right[1]) core.rotate(s.right[0] * 2.4 * dt, s.right[1] * 2.4 * dt);
  const z = s.r2 - s.l2;
  if (Math.abs(z) > 0.05) core.zoom(Math.exp(z * 1.3 * dt));

  if (D[BTN.touch]) setMode(state.mode === "list" ? "model" : "list");
  const inList = state.mode === "list", follow = () => { if (inList) goList(list.go(core.focus)); };
  // 両手で押し合わせる動きで、全部を組み立てる。R1 で先につかんでいたら離す
  const both = s.held[BTN.l1] && s.held[BTN.r1];
  if (both && (D[BTN.l1] || D[BTN.r1])) { core.release({ select: false }); core.joinAll(); core.setHover(null); follow(); }
  if (D[BTN.circle]) { core.join(); follow(); }
  if (D[BTN.square]) { core.spread(); follow(); }
  if (D[BTN.triangle]) { state.card = !state.card; touch(); }
  if (D[BTN.create]) core.setVariant(core.S.variant === "A" ? "C" : "A");
  if (D[BTN.l3]) core.playHistory(true);
  if (D[BTN.r3]) resetView();

  if (inList) {
    ring.visible = false;
    const y = s.held[BTN.down] || s.left[1] > 0.5 ? 1 : s.held[BTN.up] || s.left[1] < -0.5 ? -1 : 0;
    const d = repeat.update(y, now);
    if (d) goList(list.move(d));
    if (D[BTN.right]) goList(list.right());
    if (D[BTN.left]) goList(list.left());
    if (D[BTN.cross]) selectItem(list.at);
    return;
  }

  // 視野の縁まで。小さく倒せば細かく、大きく倒せば速く
  const [lx, ly] = s.left, m = Math.hypot(lx, ly) * 0.75 * dt;
  const lim = viewLimit();
  const moved = cursor.update(rig.head, rig.head.position.distanceTo(table.position), lx * m, -ly * m, lim.x, lim.y);
  if (moved) { if (core.S.drag) core.dragTo(tableRay()); else core.setHover(pickNow()); }
  if (D[BTN.cross] && core.S.hover && !core.S.drag) selectItem(core.S.hover);
  if (D[BTN.up]) padJump(0, -1);
  if (D[BTN.down]) padJump(0, 1);
  if (D[BTN.left]) padJump(-1, 0);
  if (D[BTN.right]) padJump(1, 0);
  // R1 は部品の上でだけつかむ。離しても選ばない
  if (D[BTN.r1] && !both) { const it = core.pullable(core.S.hover) ?? pickNow(); if (it) core.grab(it, tableRay()); }
  if (s.up[BTN.r1]) core.release({ select: false });
  ring.visible = true;
  ring.material.color.set(core.S.drag ? 0xffb454 : 0x7cc4ff);
}

// ポインタと名札は、指しているものと同じ奥行きに、見かけの大きさをそろえて置く
function placeCursor() {
  if (core.S.drag) aimDist = worldOf(core.S.drag.it).distanceTo(rig.head.position);
  cursor.aim(ray, rig.head);
  ray.at(Math.max(aimDist * 0.98, 0.4), ring.position);
  ring.quaternion.copy(rig.head.quaternion);
  const d = ring.position.distanceTo(rig.head.position);
  ring.scale.setScalar(d * (core.S.drag ? 0.007 : 0.011));
  const tip = panels.tip.mesh;
  tip.visible = ring.visible && !!core.S.hover;
  if (!tip.visible) return;
  tip.quaternion.copy(rig.head.quaternion);
  tip.scale.setScalar(d / PANEL_DIST);
  tip.position.copy(ring.position).add(_p.set(0, -d * 0.032, 0).applyQuaternion(rig.head.quaternion));
}

function drawPanels(now, dt) {
  const wide = core.focus === core.tree || isFunc(core.focus), k = 1 - Math.exp(-dt * 5);
  yaw.card += ((wide ? PANEL_YAW.wide : PANEL_YAW.near) - yaw.card) * k;
  yaw.list += ((state.mode === "list" ? PANEL_YAW.active : wide ? PANEL_YAW.wide : PANEL_YAW.near) - yaw.list) * k;
  panels.card.place(yaw.card); panels.list.place(-yaw.list);
  panels.card.mesh.visible = state.card && !state.help;
  panels.list.mesh.visible = state.list && !state.help;
  panels.help.mesh.visible = state.help;
  // 1 コマに 1 枚まで
  if (redraw.card && now >= redraw.card) { redraw.card = 0; if (state.card) panels.card.draw(core, shown()); return; }
  if (redraw.list && now >= redraw.list) { redraw.list = 0; if (state.list) panels.list.draw(core, list, { active: state.mode === "list", hover: core.S.hover }); }
}

// ---- 毎コマ ----
let frames = 0, fps = 0, fpsT = performance.now(), prev = fpsT, hudT = 0, telT = 0, slow = 0, slowShown = 0, cpu = 0;
const huds = [document.getElementById("hudL"), document.getElementById("hudR")];
const setHud = (t) => { for (const h of huds) h.textContent = t; };
const joints = {};
let cur = tel.current(Date.now());

function frame() {
  const now = performance.now(), dt = Math.min((now - prev) / 1000, 0.05);
  if (now - prev > 17) slow++;
  prev = now;
  const p = head.latest;
  if (p) {
    rig.head.position.fromArray(p.position);
    rig.head.quaternion.fromArray(p.quaternion);
  }
  // 機体の動きはゆっくりなので、毎コマは計算しない
  if (now - telT > 100) {
    telT = now;
    cur = tel.current(Date.now());
    if (core) {
      const [w, x, y, z] = attitudeToDisplay(cur.attitude.q);
      core.attitude.copy(_q.set(x, y, z, w));
      for (const j of JOINT_ITEMS) joints[j.key] = modelAngleDeg(j.key, cur.joints[j.key].angle);
      core.setJoints(joints);
    }
  }
  if (core) {
    padStep(dt, now);
    core.step(now, dt);
    core.picker.warm(2);
    placeCursor();
    drawPanels(now, dt);
  }
  rig.render(renderer, scene, { sbs: state.sbs });
  cpu += performance.now() - now;

  frames++;
  if (now - fpsT >= 1000) { fps = (frames * 1000) / (now - fpsT); state.cpuMs = cpu / frames; frames = 0; cpu = 0; fpsT = now; slowShown = slow; slow = 0; }
  if (state.hud && now - hudT > 250) {
    hudT = now;
    const age = head.ageMs(now);
    const dev = !head.hello ? "-" : head.hello.source === "fake" ? "偽データ" : head.device?.state === "searching" ? "グラスを探している" : "グラス";
    setHud(
      `ブリッジ ${head.connected ? "接続" : "未接続"}（${dev}）  ${head.rateHz(now)} Hz  ${p ? (p.status === 0 ? "安定" : "不安定") : ""}\n` +
      `姿勢の古さ ${Number.isFinite(age) ? age.toFixed(1) : "-"} ms（向きは ${state.predictMs} ms 先読み）  描画 ${fps.toFixed(0)} fps  遅れ ${slowShown} コマ/秒\n` +
      `ISS ${cur.source === "live" ? "実データ" : "近似"}  縮尺 1:${Math.round(1 / SCALES[state.scaleIdx])}  距離 ${state.distance.toFixed(1)} m  目の間隔 ${(rig.ipd * 1000).toFixed(0)} mm\n` +
      `コントローラー ${padOn ? "接続（Options で操作の一覧）" : "未接続（ボタンを 1 回押す）"}  H この表示を消す`);
  }
  document.body.classList.toggle("mono", !state.sbs);
}
renderer.setAnimationLoop(frame);

const setDistance = (d) => { state.distance = Math.min(20, Math.max(0.3, d)); placeTable(); };
addEventListener("keydown", (e) => {
  const k = e.key.toLowerCase();
  if (k === "r") head.recenter();
  else if (k === "arrowup") setDistance(state.distance + 0.1);
  else if (k === "arrowdown") setDistance(state.distance - 0.1);
  else if (k === "m") state.sbs = !state.sbs;
  else if (k === "h") { state.hud = !state.hud; setHud(""); }
  else if (k === "[") rig.setIpd(Math.max(0.05, rig.ipd - 0.001));
  else if (k === "]") rig.setIpd(Math.min(0.08, rig.ipd + 0.001));
  else if (k === "p") { state.predictMs = state.predictMs ? 0 : 16; head.setPredict(state.predictMs / 1000); }
  else if (k === "f") document.documentElement.requestFullscreen?.();
  if (!core) return;
  if (k >= "1" && k <= "4") { state.scaleIdx = Number(k) - 1; core.rootScale = SCALES[state.scaleIdx]; core.relayout(); }
  else if (k === " ") { e.preventDefault(); core.spread(); }
  else if (k === "g") core.join();
  else if (k === "0") core.joinAll();
  else if (k === "c") { state.card = !state.card; touch(); }
  else if (k === "l") { state.list = !state.list; touch(); }
  else if (k === "k") toggleHelp();
});

addEventListener("resize", () => renderer.setSize(innerWidth, innerHeight));
window.__ar = { renderer, scene, head, tel, rig, state, panels, cursor, table, frame, loaded, get core() { return core; }, get list() { return list; }, get fps() { return fps; } };
