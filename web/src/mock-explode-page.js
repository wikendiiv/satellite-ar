// 分解・選択・つまんで引き抜く・結合のモック（机の画面用）。動きの本体は explode/core.js。
import * as THREE from "three";
import { loadIssModel } from "./iss-model.js";
import { ExplodeCore, isFunc } from "./explode/core.js";
import { HandTracker } from "./hand/tracker.js";
import { Pad, BTN, Repeater } from "./input/gamepad.js";
import { PadHelp } from "./input/pad-help.js";
import { nearestToward } from "./input/nearest.js";
import { listChildren, labelOf } from "./explode/list.js";

const $ = (id) => document.getElementById(id);
const DESC = {
  A: "広げると、中心から外へ同じ隙間で離れる。リストは機能ごと。まとまりを選ぶと、その機能の部品だけが明るく残る。",
  C: "A と同じ動きに、歴史を足した案。広げると新しいものから離れ、結合すると打ち上げ順に年号つきで戻る。▶ で 1998 年から組み立て直す。",
};

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(devicePixelRatio);
renderer.setSize(innerWidth, innerHeight);
document.body.prepend(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x04060b);
const camera = new THREE.PerspectiveCamera(45, innerWidth / innerHeight, 0.01, 100);
camera.position.set(0, 0, 5);
scene.add(camera);
scene.add(new THREE.HemisphereLight(0xffffff, 0x334455, 1.3));
// 見ている側から照らす：どの向きに回しても暗い面だけにならないように
const key = new THREE.DirectionalLight(0xffffff, 2.2);
key.position.set(2, 3, 1);
camera.add(key);

const t0 = performance.now();
const status = (t) => { $("status").textContent = t; };
// 最初は斜め上から見る：真横からだとパネルの面しか見えないため
const core = new ExplodeCore(await loadIssModel(), { home: new THREE.Quaternion().setFromEuler(new THREE.Euler(0.45, -0.6, 0, "XYZ")) });
scene.add(core.stage);
const { S, tree, all, groups } = core;
S.card = true;
const up = (it) => core.up(it);
const focus = () => core.focus;
const select = (it) => core.select(it), spread = () => core.spread(), join = () => core.join(), joinAll = () => core.joinAll();
const joinToRoot = () => core.joinToRoot(), playHistory = (hide) => core.playHistory(hide);
status(`読み込み ${((performance.now() - t0) / 1000).toFixed(1)} 秒 ／ モジュール ${tree.children.length} 個、選べる単位 ${all.length} 個`);

let listOf = null; // 今のリストを作ったときの案
core.onChange = () => {
  if (listOf !== S.variant) {
    buildList();
    if (P.mode === "list") listGo(isFunc(P.listIt) ? tree : P.listIt);
  }
  updateUi();
};
core.onHover = (it, old) => { old?.row?.classList.remove("hov"); it?.row?.classList.add("hov"); updateCard(); };
core.onYear = (year, names) => {
  $("year").style.display = year ? "block" : "none";
  if (year) { $("year").querySelector(".y").textContent = year; $("year").querySelector(".n").textContent = names; }
};

// ---- マウス ----
const caster = new THREE.Raycaster(), ndc = new THREE.Vector2();
// 台はシーンの原点にそのまま置いているので、画面から出した光線がそのまま台の座標になる
function rayAt(x, y) {
  ndc.set((x / innerWidth) * 2 - 1, -(y / innerHeight) * 2 + 1);
  camera.updateMatrixWorld();
  caster.setFromCamera(ndc, camera);
  return caster.ray;
}
const pick = (x, y) => core.pick(rayAt(x, y))?.it ?? null;

const cv = renderer.domElement;
cv.addEventListener("contextmenu", (e) => e.preventDefault());
let rot = null;
// マウスと手（つまむ）で同じ処理を通す。何もないところをつかんだら回す
function grabAt(x, y, button = 0, it = button === 0 ? pick(x, y) : null) {
  if (it) core.grab(it, rayAt(x, y)); else rot = { x, y };
}
function release() { rot = null; core.release(); }
cv.addEventListener("pointerdown", (e) => {
  try { cv.setPointerCapture(e.pointerId); } catch {}
  grabAt(e.clientX, e.clientY, e.button);
});
let lastMove = null;
cv.addEventListener("pointermove", (e) => { lastMove = e; });
function handleMove(e) {
  if (rot) { core.rotate((e.clientX - rot.x) * 0.008, (e.clientY - rot.y) * 0.008); rot = { x: e.clientX, y: e.clientY }; return; }
  if (S.drag) { core.dragTo(rayAt(e.clientX, e.clientY)); setHover(S.drag.it, e); return; }
  setHover(pick(e.clientX, e.clientY), e);
}
cv.addEventListener("pointerup", release);
cv.addEventListener("pointerleave", () => setHover(null));
cv.addEventListener("wheel", (e) => { e.preventDefault(); core.zoom(Math.exp(-e.deltaY * 0.0015)); }, { passive: false });

function setHover(it, e) {
  core.setHover(it);
  const tip = $("tip");
  if (it && e) {
    tip.style.display = "block";
    tip.style.left = `${e.clientX + 14}px`; tip.style.top = `${e.clientY + 10}px`;
    tip.textContent = it.card.ja + (it.children.length ? `（中身 ${it.children.length}）` : "");
  } else tip.style.display = "none";
}

addEventListener("keydown", (e) => {
  const k = e.key;
  if (k === " ") { e.preventDefault(); spread(); }
  else if (k === "g" || k === "G") (e.shiftKey ? joinAll : join)();
  else if (k === "Escape" || k === "Backspace") join();
  else if (k === "0") joinAll();
  else if (k === "y" || k === "Y") playHistory(true);
  else if (k === "h" || k === "H") toggleHand();
  else if (k === "k" || k === "K") toggleHelp();
  else if (k === "r" || k === "R") core.resetView();
  else if (k === "c" || k === "C") { S.card = !S.card; updateCard(); updateUi(); }
  else if (k === "1" || k === "2") setVariant("AC"[Number(k) - 1]);
  else if (k === "+" || k === "=" || k === ";") core.zoom(1.15);
  else if (k === "-") core.zoom(1 / 1.15);
  else if (k.startsWith("Arrow")) {
    e.preventDefault();
    const sgn = (k === "ArrowRight" || k === "ArrowDown" ? 1 : -1) * Math.PI / 12;
    if (k === "ArrowLeft" || k === "ArrowRight") core.rotate(sgn, 0); else core.rotate(0, sgn);
  }
});
$("bSpread").onclick = spread; $("bJoin").onclick = join; $("bAll").onclick = joinAll;
$("bHist").onclick = () => playHistory(true);
$("bReset").onclick = () => core.resetView();
$("bCard").onclick = () => { S.card = !S.card; updateCard(); updateUi(); };
for (const b of document.querySelectorAll("#tabs button")) b.onclick = () => setVariant(b.dataset.v);
const setVariant = (v) => core.setVariant(v);

// ---- 手で操作 ----
// 指さし：ポインタ（同じものを指し続けると選ぶ）／つまむ：引き抜く・回す（すぐ離すと選ぶ）／パー：広げる／グー：結合
const DWELL_MS = 900;
// カメラの真ん中あたりを画面いっぱいに広げる：手を大きく動かさなくても端まで届くように
const GAIN = 1.7;
const H = { tracker: null, on: false, prev: "none", dwellIt: null, dwellT0: 0, pinching: false, x: 0, y: 0 };
const hcur = $("hcur"), hprev = $("hprev"), hctx = hprev.getContext("2d");
const HAND_LABEL = { open: "✋ 広げる", fist: "✊ 結合", pinch: "🤏 つまむ", point: "👉 指す", other: "", none: "" };
const BONES = [[0,1],[1,2],[2,3],[3,4],[0,5],[5,6],[6,7],[7,8],[5,9],[9,10],[10,11],[11,12],[9,13],[13,14],[14,15],[15,16],[13,17],[17,18],[18,19],[19,20],[0,17]];

function toggleHand() {
  H.on = !H.on;
  $("bHand").classList.toggle("on", H.on);
  $("hpanel").style.display = H.on ? "block" : "none";
  hcur.style.display = "none";
  if (!H.on) { H.tracker?.stop(); endPinch(); return; }
  H.tracker ??= new HandTracker({ onFrame: onHand, onStatus: (t) => { $("hstat").textContent = t; } });
  H.tracker.start().catch((e) => { $("hstat").textContent = `手の認識を始められません：${e.message ?? e}`; });
}

function endPinch() { if (H.pinching) { H.pinching = false; release(); } }

function onHand(f) {
  drawPreview(f);
  if (!f.hand) { hcur.style.display = "none"; endPinch(); H.prev = f.gesture; H.dwellIt = null; return; }
  const x = ((f.x - 0.5) * GAIN + 0.5) * innerWidth;
  const y = ((f.y - 0.5) * GAIN + 0.5) * innerHeight;
  H.x = Math.min(Math.max(x, 0), innerWidth); H.y = Math.min(Math.max(y, 0), innerHeight);
  const g = f.gesture, entered = g !== H.prev;
  H.prev = g;

  if (entered && g === "open" && !core.isOpen) spread();
  if (entered && g === "fist") join();

  if (g === "pinch" && !H.pinching) { H.pinching = true; grabAt(H.x, H.y, 0); }
  if (g !== "pinch") endPinch();

  const ev = { clientX: H.x, clientY: H.y };
  if (g === "point" || g === "pinch") handleMove(ev);
  else setHover(null);

  // 同じものを指し続けたら選ぶ
  let prog = 0;
  if (g === "point" && S.hover) {
    if (H.dwellIt !== S.hover) { H.dwellIt = S.hover; H.dwellT0 = f.now; }
    prog = (f.now - H.dwellT0) / DWELL_MS;
    if (prog >= 1 && !focusIs(S.hover)) { select(S.hover); H.dwellT0 = Infinity; }
    if (prog < 0) prog = 0;
  } else H.dwellIt = null;

  hcur.style.display = "block";
  hcur.style.left = `${H.x}px`; hcur.style.top = `${H.y}px`;
  hcur.dataset.g = g;
  hcur.style.setProperty("--p", `${Math.min(prog, 1) * 360}deg`);
  hcur.querySelector("span").textContent = HAND_LABEL[g] ?? "";
}
const focusIs = (it) => focus() === it;

function drawPreview(f) {
  const v = H.tracker.video, w = hprev.width, h = hprev.height;
  hctx.drawImage(v, 0, 0, w, h);
  if (f.landmarks) {
    hctx.strokeStyle = { pinch: "#ffb340", fist: "#ff5a5a", open: "#5aff9a", point: "#6fb4ff" }[f.gesture] ?? "#aaa";
    hctx.lineWidth = 2;
    for (const [a, b] of BONES) { hctx.beginPath(); hctx.moveTo(f.landmarks[a].x * w, f.landmarks[a].y * h); hctx.lineTo(f.landmarks[b].x * w, f.landmarks[b].y * h); hctx.stroke(); }
  }
  $("hgest").textContent = f.hand ? `${HAND_LABEL[f.gesture] || "…"}（生 ${f.raw}）` : "手が見えません";
}
$("bHand").onclick = toggleHand;


// ---- ゲームコントローラー ----
// ボタンの割り当ての一覧は input/pad-help.js（Options で図を出す）
const P = {
  pad: new Pad(), x: innerWidth / 2, y: innerHeight / 2, on: false,
  mode: "model", listIt: null, repeat: new Repeater(), help: false,
};
const HINT_MOUSE = $("hint").textContent;
const HINT_PAD = {
  model: "🎮 モデルを操作中　✕ 選ぶ　○ 戻る　□ 広げる　R1 引き抜く　L1+R1 全部結合　タッチパッド：リストへ　Options：操作の一覧",
  list: "🎮 リストを操作中　上下 移る　右 開く　左 閉じる　✕ 選ぶ　○ 戻る　タッチパッド：モデルへ　Options：操作の一覧",
};
const padHelp = new PadHelp($("padsvg"));
function toggleHelp(on = !P.help) {
  P.help = on;
  $("padhelp").style.display = on ? "flex" : "none";
  if (on) padHelp.update(null);
}
$("bPad").onclick = () => toggleHelp();
$("padclose").onclick = () => toggleHelp(false);

// タッチパッド：カーソルをモデルとリストで行き来する。見ていたものは引き継ぐ
function setMode(mode) {
  cancelPull();
  P.mode = mode;
  $("side").classList.toggle("active", mode === "list");
  $("hint").textContent = HINT_PAD[mode];
  if (mode === "list") listGo(S.hover ?? focus());
  else {
    const at = P.listIt && P.listIt !== tree && !isFunc(P.listIt) ? screenOf(P.listIt) : null;
    if (at?.front) { P.x = clamp(at.x, innerWidth); P.y = clamp(at.y, innerHeight); }
    P.listIt?.row.classList.remove("pick");
    P.listIt = null;
  }
}
const clamp = (v, max) => Math.min(Math.max(v, 0), max);

function listGo(it) {
  P.listIt?.row.classList.remove("pick");
  for (let x = up(it); x; x = up(x)) setExpanded(x, true);
  P.listIt = it;
  it.row.classList.add("pick");
  it.row.scrollIntoView({ block: "nearest" });
  setHover(it === tree ? null : it);
}
function listMove(d) {
  const rows = [...$("tree").querySelectorAll(".row")].filter((r) => r.offsetParent);
  const i = rows.indexOf(P.listIt.row);
  const r = rows[Math.min(Math.max(i + d, 0), rows.length - 1)];
  if (r) listGo(itemByRow.get(r));
}
function listStep(s, now) {
  const D = s.down, it = P.listIt;
  const y = s.held[BTN.down] || s.left[1] > 0.5 ? 1 : s.held[BTN.up] || s.left[1] < -0.5 ? -1 : 0;
  const d = P.repeat.update(y, now);
  if (d) listMove(d);
  if (D[BTN.right] && it.kidsEl) { if (it.kidsEl.hidden) setExpanded(it, true); else listMove(1); }
  if (D[BTN.left]) { if (it.kidsEl && !it.kidsEl.hidden && it !== tree) setExpanded(it, false); else if (up(it)) listGo(up(it)); }
  if (D[BTN.cross]) { if (P.listIt === tree) joinToRoot(); else select(P.listIt); listGo(P.listIt); }
}
// つかんでいたものを、選ばずに離す
function cancelPull() { rot = null; core.release({ select: false }); }

const tmpV = new THREE.Vector3();
function screenOf(it) {
  core.toTable(it, tmpV).project(camera);
  return { it, x: (tmpV.x + 1) / 2 * innerWidth, y: (1 - tmpV.y) / 2 * innerHeight, front: tmpV.z < 1 };
}

function padJump(dx, dy) {
  const best = nearestToward(P, core.neighbors().filter((it) => it !== S.hover).map(screenOf).filter((c) => c.front), dx, dy);
  // 中心がすき間の部品（アームなど）もあるので、当たり判定をせずにそのまま指す
  if (best) { P.x = clamp(best.x, innerWidth); P.y = clamp(best.y, innerHeight); setHover(best.it, { clientX: P.x, clientY: P.y }); }
}

function padStep(dt, now) {
  const s = P.pad.poll();
  if (!s) {
    if (P.on) { setMode("model"); P.on = false; hcur.style.display = "none"; $("hint").textContent = HINT_MOUSE; $("bPad").textContent = "🎮 操作の一覧"; }
    return;
  }
  if (!P.on) {
    P.on = true;
    setMode("model");
    $("bPad").textContent = "🎮 接続中：操作の一覧";
  }
  const D = s.down;
  if (D[BTN.options]) toggleHelp();
  // 一覧を出している間は、押しても動かさず、図で光らせるだけにする（ボタンを試せるように）
  if (P.help) { padHelp.update(s); hcur.style.display = "none"; return; }

  const [rx, ry] = s.right;
  if (rx || ry) {
    core.rotate(rx * 2.4 * dt, ry * 2.4 * dt);
  }
  const z = s.r2 - s.l2;
  if (Math.abs(z) > 0.05) core.zoom(Math.exp(z * 1.3 * dt));

  if (D[BTN.touch]) setMode(P.mode === "list" ? "model" : "list");
  // 両手で押し合わせる動きで、全部を組み立てる。R1 で先につかんでいたら離す
  const both = s.held[BTN.l1] && s.held[BTN.r1];
  if (both && (D[BTN.l1] || D[BTN.r1])) { cancelPull(); joinAll(); if (P.mode === "list") listGo(tree); else setHover(null); }
  if (D[BTN.circle]) { join(); if (P.mode === "list") listGo(focus()); }
  if (D[BTN.square]) { spread(); if (P.mode === "list") listGo(focus()); }
  if (D[BTN.triangle]) { S.card = !S.card; updateUi(); }
  if (D[BTN.create]) setVariant(S.variant === "A" ? "C" : "A");
  if (D[BTN.l3]) playHistory(true);
  if (D[BTN.r3]) core.resetView();

  if (P.mode === "list") { listStep(s, now); hcur.style.display = "none"; return; }

  const [lx, ly] = s.left, m = Math.hypot(lx, ly);
  // 小さく倒せば細かく、大きく倒せば速く
  if (m > 0) {
    P.x = clamp(P.x + lx * m * 1300 * dt, innerWidth);
    P.y = clamp(P.y + ly * m * 1300 * dt, innerHeight);
    handleMove({ clientX: P.x, clientY: P.y });
  }
  if (D[BTN.cross] && S.hover && !S.drag) select(S.hover);
  if (D[BTN.up]) padJump(0, -1);
  if (D[BTN.down]) padJump(0, 1);
  if (D[BTN.left]) padJump(-1, 0);
  if (D[BTN.right]) padJump(1, 0);
  // R1 は部品の上でだけつかむ（何もないところで回すのは右スティックに任せる）。離しても選ばない
  if (D[BTN.r1] && !both) { const it = core.pullable(S.hover) ?? pick(P.x, P.y); if (it) grabAt(P.x, P.y, 0, it); }
  if (s.up[BTN.r1]) cancelPull();

  hcur.style.display = "block";
  hcur.style.left = `${P.x}px`; hcur.style.top = `${P.y}px`;
  hcur.dataset.g = S.drag ? "pinch" : "point";
  hcur.style.setProperty("--p", "0deg");
  hcur.querySelector("span").textContent = "";
}

// ---- 表示 ----
function updateUi() {
  for (const b of document.querySelectorAll("#tabs button")) b.classList.toggle("on", b.dataset.v === S.variant);
  $("desc").textContent = DESC[S.variant];
  $("bHist").style.display = S.variant === "C" ? "" : "none";
  $("bSpread").classList.toggle("on", core.isOpen);
  $("bCard").classList.toggle("on", S.card);
  const crumb = $("crumb");
  crumb.replaceChildren(...S.path.flatMap((it, i) => {
    const s = document.createElement("span");
    s.textContent = it === tree ? "ISS" : it.card.label;
    s.onclick = () => (it === tree ? joinToRoot() : select(it));
    return i ? [" › ", s] : [s];
  }));
  updateList();
  updateCard();
}
function updateCard() {
  const el = $("card");
  const it = core.pulled ?? S.hover ?? (focus() === tree ? null : focus());
  if (!S.card || !it) {
    if (S.card && focus() === tree) {
      el.style.display = "block";
      el.innerHTML = `<h2>国際宇宙ステーション</h2><div class="en">International Space Station</div><div class="meta"><b>1998〜</b></div>` +
        `<div>広げて（Space / □）、モジュールを選んでみてください。モジュール ${tree.children.length} 個。</div>`;
    } else el.style.display = "none";
    return;
  }
  el.style.display = "block";
  el.innerHTML = cardHtml(it);
  el.scrollTop = 0;
}
const esc = (t) => String(t).replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]);
function cardHtml(it) {
  const c = it.card;
  const tags = [c.country, c.year && `${c.year} 年`, it.children.length && `中身 ${it.children.length}`].filter(Boolean);
  const sec = (title, text) => (text ? `<h3>${title}</h3><p>${esc(text)}</p>` : "");
  const specs = c.specs?.length ? `<table>${c.specs.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join("")}</table>` : "";
  const hosts = [...new Set((c.sources ?? []).map((u) => new URL(u).hostname.replace(/^www\./, "")))];
  return `<h2>${esc(c.ja)}</h2><div class="en">${esc(c.en)}</div>` +
    `<div class="meta">${tags.map((t) => `<b>${esc(t)}</b>`).join("")}</div>` +
    (c.of ? `<div class="of">${esc(c.of)} に付いている部品</div>` : "") +
    sec("役割", c.role) + sec("なぜ必要か", c.why) + sec("仕組み", c.how) + specs +
    (c.note ? `<div class="note">${esc(c.note)}</div>` : "") +
    (c.guess ? `<div class="note">モデルの部品名がこの装置を指すことは、名前・形・位置からの推定です</div>` : "") +
    `<div class="note">${hosts.length ? `出典：${esc(hosts.join("、"))}` : c.known ? "未検証" : "説明はまだありません（名前はモデルの部品名から）"}</div>`;
}

// ---- 全パーツのリスト ----
const itemByRow = new Map();
let mouseT = -Infinity;
addEventListener("pointermove", () => { mouseT = performance.now(); }, true);
// リストが送られて、止まっているマウスの下に来ただけの行には反応しない（コントローラーの選択を奪うため）
const byMouse = () => performance.now() - mouseT < 100;
const short = (it) => labelOf(core, it);
function buildList() {
  listOf = S.variant;
  const make = (it, depth) => {
    const row = document.createElement("div");
    row.className = isFunc(it) ? "row func" : "row";
    row.style.paddingLeft = `${4 + depth * 14}px`;
    const caret = document.createElement("span");
    caret.className = "caret";
    caret.textContent = it.children.length ? "▸" : "";
    const label = document.createElement("span");
    label.className = "label";
    label.textContent = short(it);
    row.append(caret, label);
    if (it.card.year && it.parent === tree) row.append(Object.assign(document.createElement("span"), { className: "yr", textContent: it.card.year }));
    if (it.children.length) row.append(Object.assign(document.createElement("span"), { className: "cnt", textContent: it.children.length }));
    it.row = row;
    itemByRow.set(row, it);
    row.addEventListener("mouseenter", () => { if (byMouse()) setHover(it === tree ? null : it); });
    row.addEventListener("mouseleave", () => { if (byMouse()) setHover(null); });
    label.addEventListener("click", () => (it === tree ? joinToRoot() : select(it)));
    const frag = [row];
    if (it.children.length) {
      const kids = document.createElement("div");
      kids.className = "kids";
      kids.hidden = depth > 0;
      const order = listChildren(core, it);
      for (const c of order) kids.append(...make(c, depth + 1));
      it.kidsEl = kids;
      caret.addEventListener("click", (e) => { e.stopPropagation(); setExpanded(it, kids.hidden); });
      frag.push(kids);
    }
    return frag;
  };
  $("tree").replaceChildren(...make(tree, 0));
  setExpanded(tree, true);
}
function setExpanded(it, on) {
  if (!it.kidsEl) return;
  it.kidsEl.hidden = !on;
  it.row.querySelector(".caret").textContent = on ? "▾" : "▸";
}
function updateList() {
  if (!tree.row) return;
  for (const r of $("tree").querySelectorAll(".row.cur")) r.classList.remove("cur");
  for (const it of S.path) setExpanded(it, true);
  const F = focus();
  F.row.classList.add("cur");
  F.row.scrollIntoView({ block: "nearest" });
}
buildList();

let prev = performance.now(), frames = 0, fpsT = prev;
renderer.setAnimationLoop((now) => {
  const dt = Math.min((now - prev) / 1000, 0.05); prev = now;
  if (lastMove) { handleMove(lastMove); lastMove = null; }
  padStep(dt, now);
  core.step(now, dt);
  core.picker.warm(4);
  renderer.render(scene, camera);
  frames++;
  if (now - fpsT > 1000) { window.__mock.fps = Math.round(frames * 1000 / (now - fpsT)); frames = 0; fpsT = now; }
});

addEventListener("resize", () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});
window.__mock = { core, settle: () => core.settle(), S, H, P, tree, all, groups, select, spread, join, joinAll, playHistory, setVariant, fps: 0, renderer };
