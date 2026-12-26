// 分解・選択・つまんで引き抜く・結合のモック。ジェスチャーの代わりにボタンとキーで操作する。
import * as THREE from "three";
import { loadIssModel } from "./iss-model.js";
import { splitBodies, buildTree, items } from "./explode/hierarchy.js";
import { cardFor } from "./explode/catalog.js";
import * as L from "./explode/layouts.js";
import { HandTracker } from "./hand/tracker.js";
import { Pad, BTN, Repeater } from "./input/gamepad.js";
import { PadHelp } from "./input/pad-help.js";
import { buildGroups } from "./explode/groups.js";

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
const stage = new THREE.Group();
stage.matrixAutoUpdate = false;
scene.add(stage);

const VIEW = 1.25;
// 最初は斜め上から見る：真横からだとパネルの面しか見えないため
const HOME = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.45, -0.6, 0, "XYZ"));
const S = {
  variant: "A", path: [], open: new Set(), hover: null, card: true,
  userQ: HOME.clone(), userS: 1, hist: null, drag: null,
};
const stageCur = { c: new THREE.Vector3(), s: 1 }, stageTgt = { c: new THREE.Vector3(), s: 1 };
let tree, all = [], itemByObj = new Map();

const status = (t) => { $("status").textContent = t; };
const t0 = performance.now();
const model = await loadIssModel();
const root = model.scene;
stage.add(root);
const { nodeSet, bodies } = splitBodies(root, model.isNode, (name) => Object.assign(new THREE.Group(), { name }));
tree = buildTree(root, nodeSet, bodies);
root.updateMatrixWorld(true);

// 暗くしたり光らせたりを部品ごとにするため、材質を部品ごとに分ける
root.traverse((o) => {
  if (!o.isMesh) return;
  o.material = o.material.clone();
  o.userData.base = { color: o.material.color.clone(), emissive: o.material.emissive?.clone() };
});

const box = new THREE.Box3(), tmp = new THREE.Vector3();
for (const it of items(tree)) {
  box.setFromObject(it.obj);
  it.c = box.getCenter(new THREE.Vector3());
  it.r = Math.max(box.getSize(tmp).length() / 2, 0.05);
  it.card = cardFor(it);
  it.meshes = [];
  it.obj.traverse((o) => { if (o.isMesh) it.meshes.push(o); });
  if (it.kind === "root") continue;
  it.restObj = it.obj.matrixWorld.clone();
  it.invParent = it.obj.parent.matrixWorld.clone().invert();
  it.cur = { t: it.c.clone(), f: 1 };
  it.tgt = { t: it.c.clone(), f: 1 };
  it.pending = null;
  it.dx = new THREE.Vector3(); it.dv = new THREE.Vector3();
  it.dirty = false;
  all.push(it);
  itemByObj.set(it.obj, it);
}
S.path = [tree];
const groups = buildGroups(tree);
status(`読み込み ${((performance.now() - t0) / 1000).toFixed(1)} 秒 ／ モジュール ${tree.children.length} 個、選べる単位 ${all.length} 個`);

const focus = () => S.path[S.path.length - 1];
const yearOf = (it) => it.card.year ?? 1998;
const isFunc = (it) => it?.kind === "func";
// リストの上での親。案A は機能のまとまりを間にはさむ（案C は打ち上げ順なので、はさまない）
const up = (it) => (S.variant === "A" && it.group ? it.group : it.parent);
// 広げる・閉じるの相手。まとまりには自分の広げ方がないので、ISS 全体を開け閉めする
const openTarget = () => (isFunc(focus()) ? tree : focus());

function setTgt(it, t, f, delayMs = 0) {
  if (delayMs > 0) { it.pending = { t, f, at: performance.now() + delayMs }; return; }
  it.pending = null;
  it.tgt.t.copy(t); it.tgt.f = f;
  it.dirty = true;
}

function relayout({ stagger } = {}) {
  const want = new Map();
  for (const it of all) want.set(it, { t: it.c, f: 1 });
  const F = focus();
  // 選んでも、ほかは並べ直さずその場のまま寄って見る（全体の中の位置がわかるように）
  for (const P of S.path) {
    if (isFunc(P) || !S.open.has(P) || !P.children.length) continue;
    const out = L.spreadRadial(P, P.children);
    P.children.forEach((kid, i) => want.set(kid, out[i]));
  }
  if (S.hist) {
    for (const kid of tree.children) {
      if (yearOf(kid) <= S.hist.year) { kid.obj.visible = true; want.set(kid, { t: kid.c, f: 1 }); continue; }
      if (S.hist.hide) {
        kid.obj.visible = false;
        const n = kid.c.clone().sub(tree.c).normalize();
        want.set(kid, { t: kid.c.clone().addScaledVector(n, tree.r * 1.4), f: 1 });
        if (!kid.shown) { kid.cur.t.copy(want.get(kid).t); kid.dirty = true; }
      } else {
        want.set(kid, L.spreadRadial(tree, [kid])[0]);
      }
    }
  }
  for (const it of all) { const w = want.get(it); setTgt(it, w.t, w.f, stagger ? stagger(it) : 0); }
  // 注目が広げた先にあるときは、親たちの動きを重ねた今の位置と大きさへ寄る
  if (isFunc(F)) {
    // まとまりは離れた部品の集まりなので、今の置き場所を全部囲む大きさに合わせる
    const b = new THREE.Box3();
    for (const kid of F.children) { const { t } = want.get(kid); b.expandByPoint(tmp.copy(t).addScalar(kid.r * 0.6)); b.expandByPoint(tmp.copy(t).addScalar(-kid.r * 0.6)); }
    F.c = b.getCenter(new THREE.Vector3());
    // 箱の対角線は中身よりかなり大きいので、その分寄る
    F.r = b.getSize(tmp).length() / 2 * 0.65;
  }
  const p = F.c.clone();
  let sc = 1;
  for (let x = isFunc(F) ? null : F; x && x !== tree; x = x.parent) { const w = want.get(x); p.sub(x.c).multiplyScalar(w.f).add(w.t); sc *= w.f; }
  stageTgt.c.copy(p);
  // 注目の半径を、画面の縦の半分の 6 割ほどにする
  stageTgt.s = (VIEW * S.userS) / (F.r * sc);
  updateTints(); updateUi();
}

function updateTints() {
  const F = focus();
  const lit = new Set(F.meshes);
  const hov = S.hover ? new Set(S.hover.meshes) : null;
  for (const it of all) for (const m of it.meshes) {
    const b = m.userData.base, mat = m.material;
    mat.color.copy(b.color);
    // まとまりは散らばっているので、どれが仲間かわかるように、ほかをもっと暗くする
    if (F !== tree && !lit.has(m)) mat.color.multiplyScalar(isFunc(F) ? 0.22 : 0.55);
    if (mat.emissive) {
      mat.emissive.copy(b.emissive);
      if (hov?.has(m)) mat.emissive.setRGB(0.12, 0.25, 0.5);
    }
  }
}

// ---- 操作 ----
function select(it) {
  if (!it || S.hist) return;
  // リストからは、今の注目と関係のない深いところも選べるので、根からの道筋を作り直す
  const chain = [];
  for (let x = it; x; x = up(x)) chain.unshift(x);
  S.path = chain;
  // どの段で選んでも、親はすべて広げる：選んだものの周りが、配置を保ったまま離れて見えるように
  // まとまりを選んだだけなら、広げ具合は変えない（組み上がった姿の中での場所も見られるように）
  if (!isFunc(it)) for (const x of chain.slice(0, -1)) if (!isFunc(x)) S.open.add(x);
  relayout();
}
function spread() {
  const F = openTarget();
  if (S.hist || !F.children.length) return;
  if (S.open.has(F)) { if (F === focus()) return join(); S.open.delete(F); return relayout(); }
  S.open.add(F);
  // 案C：新しく付いたものから順に離す
  const rank = new Map([...F.children].sort((a, b) => yearOf(b) - yearOf(a)).map((k, i) => [k, i]));
  relayout({ stagger: S.variant === "C" && F === tree ? (it) => (rank.has(it) ? rank.get(it) * 60 : 0) : null });
}
function join() {
  if (S.hist) return;
  if (S.path.length > 1) { const p = S.path.pop(); S.open.delete(p); relayout(); return; }
  if (!S.open.has(tree)) return;
  if (S.variant === "C") return playHistory(false);
  S.open.delete(tree); relayout();
}
function joinAll() {
  if (S.hist) return;
  if (S.variant === "C" && S.open.has(tree)) { S.path = [tree]; S.open = new Set([tree]); return playHistory(false); }
  S.path = [tree]; S.open.clear(); relayout();
}
// 案C：打ち上げ順に 1 年ずつ付けていく。hide=true なら空から、false なら広げた状態から。
function playHistory(hide) {
  if (S.variant !== "C" || S.hist) return;
  S.path = [tree];
  const years = [...new Set(tree.children.map(yearOf))].sort((a, b) => a - b);
  S.hist = { years, i: -1, year: years[0] - 1, hide, next: performance.now() + 400 };
  for (const k of tree.children) k.shown = !hide;
  S.open.add(tree);
  relayout();
}
function stepHistory(now) {
  const h = S.hist;
  if (!h || now < h.next) return;
  h.i++;
  if (h.i >= h.years.length) {
    S.hist = null; S.open.delete(tree);
    for (const k of tree.children) { k.obj.visible = true; k.shown = true; }
    $("year").style.display = "none";
    relayout();
    return;
  }
  h.year = h.years[h.i];
  const arrived = tree.children.filter((k) => yearOf(k) === h.year);
  for (const k of arrived) k.shown = true;
  $("year").style.display = "block";
  $("year").querySelector(".y").textContent = h.year;
  $("year").querySelector(".n").textContent = [...new Set(arrived.map((k) => k.card.label))].join("・");
  h.next = now + 1100;
  relayout();
}

// ポインタが指すもの：今の注目の子か、注目に至る途中で外側に退いたもの
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
function pick(x, y) {
  ndc.set((x / innerWidth) * 2 - 1, -(y / innerHeight) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  const inPath = new Set(S.path);
  for (const h of ray.intersectObject(stage, true)) {
    if (!visibleChain(h.object)) continue;
    for (let o = h.object; o; o = o.parent) {
      const it = itemByObj.get(o);
      if (it && inPath.has(it.parent)) return it;
    }
  }
  return null;
}
function visibleChain(o) { for (; o; o = o.parent) if (!o.visible) return false; return true; }

const cv = renderer.domElement;
cv.addEventListener("contextmenu", (e) => e.preventDefault());
// マウスと手（つまむ）で同じ処理を通す
function grabAt(x, y, button = 0, it = button === 0 ? pick(x, y) : null) {
  // 何もないところをつかんだら回す（部品の上なら、つまんで引く）
  if (!it) { S.drag = { kind: "rot", x, y }; return; }
  S.drag = { kind: "pull", it, x0: x, y0: y, moved: false };
}
function release() {
  const d = S.drag; S.drag = null;
  if (d?.kind === "pull" && !d.moved) select(d.it);
}
cv.addEventListener("pointerdown", (e) => {
  try { cv.setPointerCapture(e.pointerId); } catch {}
  grabAt(e.clientX, e.clientY, e.button);
});
let lastMove = null;
cv.addEventListener("pointermove", (e) => { lastMove = e; });
function handleMove(e) {
  const d = S.drag;
  if (d?.kind === "rot") {
    const q = new THREE.Quaternion();
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), (e.clientX - d.x) * 0.008);
    S.userQ.premultiply(q);
    q.setFromAxisAngle(new THREE.Vector3(1, 0, 0), (e.clientY - d.y) * 0.008);
    S.userQ.premultiply(q);
    d.x = e.clientX; d.y = e.clientY;
    relayout();
    return;
  }
  if (d?.kind === "pull" && d.it && !S.hist) {
    if (!d.moved && Math.hypot(e.clientX - d.x0, e.clientY - d.y0) > 5) {
      d.moved = true;
      // 指でつまんだ点を、その部品の今の奥行きの面で追う
      const wc = stage.localToWorld(d.it.cur.t.clone());
      d.plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -wc.z);
      d.start = hitPlane(d.x0, d.y0, d.plane);
    }
    if (d.moved && d.start) {
      const h = hitPlane(e.clientX, e.clientY, d.plane);
      if (h) {
        // 手前に 1.2（目の前の 1 単位 ≒ 注目の半径）引き出す：抜き取った感じを出すため
        const w = h.sub(d.start).add(new THREE.Vector3(0, 0, 1.2));
        d.it.dx.copy(w.applyQuaternion(S.userQ.clone().invert()).divideScalar(stageCur.s));
        d.it.dv.set(0, 0, 0);
        d.it.dirty = true;
      }
    }
    setHover(d.it, e);
    return;
  }
  setHover(pick(e.clientX, e.clientY), e);
}
function hitPlane(x, y, plane) {
  ndc.set((x / innerWidth) * 2 - 1, -(y / innerHeight) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  return ray.ray.intersectPlane(plane, new THREE.Vector3());
}
cv.addEventListener("pointerup", release);
cv.addEventListener("pointerleave", () => setHover(null));
cv.addEventListener("wheel", (e) => { e.preventDefault(); S.userS *= Math.exp(-e.deltaY * 0.0015); relayout(); }, { passive: false });

function setHover(it, e) {
  if (it !== S.hover) {
    S.hover?.row?.classList.remove("hov");
    S.hover = it;
    it?.row?.classList.add("hov");
    updateTints(); updateCard();
  }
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
  else if (k === "r" || k === "R") { S.userQ.copy(HOME); S.userS = 1; relayout(); }
  else if (k === "c" || k === "C") { S.card = !S.card; updateCard(); updateUi(); }
  else if (k === "1" || k === "2") setVariant("AC"[Number(k) - 1]);
  else if (k === "+" || k === "=" || k === ";") { S.userS *= 1.15; relayout(); }
  else if (k === "-") { S.userS /= 1.15; relayout(); }
  else if (k.startsWith("Arrow")) {
    e.preventDefault();
    const ax = k === "ArrowLeft" || k === "ArrowRight" ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
    const sgn = k === "ArrowRight" || k === "ArrowDown" ? 1 : -1;
    S.userQ.premultiply(new THREE.Quaternion().setFromAxisAngle(ax, sgn * Math.PI / 12));
    relayout();
  }
});
$("bSpread").onclick = spread; $("bJoin").onclick = join; $("bAll").onclick = joinAll;
$("bHist").onclick = () => playHistory(true);
$("bReset").onclick = () => { S.userQ.copy(HOME); S.userS = 1; relayout(); };
$("bCard").onclick = () => { S.card = !S.card; updateCard(); updateUi(); };
for (const b of document.querySelectorAll("#tabs button")) b.onclick = () => setVariant(b.dataset.v);
function setVariant(v) {
  if (S.hist || v === S.variant) return;
  const F = focus();
  S.variant = v;
  // リストの並びが変わるので作り直し、見ていたものへの道筋も引き直す
  buildList();
  S.path = [];
  for (let x = isFunc(F) ? tree : F; x; x = up(x)) S.path.unshift(x);
  if (P.mode === "list") listGo(isFunc(P.listIt) ? tree : P.listIt);
  relayout();
}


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

  if (entered && g === "open" && !S.open.has(openTarget())) spread();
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
// 引き抜けるのは、今見えている段のものだけ（注目しているものや、その親は引かない）
const pullable = (it) => (it && S.path.includes(it.parent) && !S.path.includes(it) ? it : null);
// つかんでいたものを、選ばずに離す
function cancelPull() { if (S.drag?.kind === "pull") { S.drag.moved = true; release(); } }

const tmpV = new THREE.Vector3();
function screenOf(it) {
  tmpV.copy(it.cur.t).add(it.dx);
  stage.localToWorld(tmpV).project(camera);
  return { x: (tmpV.x + 1) / 2 * innerWidth, y: (1 - tmpV.y) / 2 * innerHeight, front: tmpV.z < 1 };
}

// 押した向きにある一番近いものへ。真横にずれたものほど遠いとみなす
function padJump(dx, dy) {
  const F = focus();
  const cands = (isFunc(F) || S.open.has(F) || !F.parent ? F.children : F.parent.children).filter((it) => it.obj.visible && it !== S.hover);
  let best = null, bestCost = Infinity;
  for (const it of cands) {
    const p = screenOf(it);
    if (!p.front) continue;
    const vx = p.x - P.x, vy = p.y - P.y;
    const along = vx * dx + vy * dy;
    if (along < 8) continue;
    const cost = Math.hypot(vx, vy) + 2.5 * Math.abs(vx * dy - vy * dx);
    if (cost < bestCost) { bestCost = cost; best = { ...p, it }; }
  }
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
    // 回すだけなら置き場所は変わらないので、並べ直さずに向きだけ変える
    const q = new THREE.Quaternion();
    S.userQ.premultiply(q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rx * 2.4 * dt));
    S.userQ.premultiply(q.setFromAxisAngle(new THREE.Vector3(1, 0, 0), ry * 2.4 * dt));
  }
  const z = s.r2 - s.l2;
  if (Math.abs(z) > 0.05) { const f = Math.exp(z * 1.3 * dt); S.userS *= f; stageTgt.s *= f; }

  if (D[BTN.touch]) setMode(P.mode === "list" ? "model" : "list");
  // 両手で押し合わせる動きで、全部を組み立てる。R1 で先につかんでいたら離す
  const both = s.held[BTN.l1] && s.held[BTN.r1];
  if (both && (D[BTN.l1] || D[BTN.r1])) { cancelPull(); joinAll(); if (P.mode === "list") listGo(tree); else setHover(null); }
  if (D[BTN.circle]) { join(); if (P.mode === "list") listGo(focus()); }
  if (D[BTN.square]) { spread(); if (P.mode === "list") listGo(focus()); }
  if (D[BTN.triangle]) { S.card = !S.card; updateUi(); }
  if (D[BTN.create]) setVariant(S.variant === "A" ? "C" : "A");
  if (D[BTN.l3]) playHistory(true);
  if (D[BTN.r3]) { S.userQ.copy(HOME); S.userS = 1; relayout(); }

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
  if (D[BTN.r1] && !both) { const it = pick(P.x, P.y) ?? pullable(S.hover); if (it) grabAt(P.x, P.y, 0, it); }
  if (s.up[BTN.r1]) cancelPull();

  hcur.style.display = "block";
  hcur.style.left = `${P.x}px`; hcur.style.top = `${P.y}px`;
  hcur.dataset.g = S.drag?.kind === "pull" ? "pinch" : "point";
  hcur.style.setProperty("--p", "0deg");
  hcur.querySelector("span").textContent = "";
}

// ---- 表示 ----
function updateUi() {
  for (const b of document.querySelectorAll("#tabs button")) b.classList.toggle("on", b.dataset.v === S.variant);
  $("desc").textContent = DESC[S.variant];
  $("bHist").style.display = S.variant === "C" ? "" : "none";
  $("bSpread").classList.toggle("on", S.open.has(openTarget()));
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
function joinToRoot() { if (S.hist) return; S.path = [tree]; relayout(); }
function updateCard() {
  const el = $("card");
  const it = S.drag?.kind === "pull" && S.drag.moved ? S.drag.it : S.hover ?? (focus() === tree ? null : focus());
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
const short = (it) => (it === tree ? "ISS" : it.card.label);
function buildList() {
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
      // モジュールは打ち上げ順、その下の部品は名前順
      const order = it === tree && S.variant === "A" ? groups : [...it.children].sort(it === tree || isFunc(it) ? (a, b) => yearOf(a) - yearOf(b) || short(a).localeCompare(short(b), "ja") : (a, b) => short(a).localeCompare(short(b), "ja"));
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

// ---- 動き ----
const E = new THREE.Matrix4(), M = new THREE.Matrix4(), T1 = new THREE.Matrix4(), T2 = new THREE.Matrix4(), Sm = new THREE.Matrix4();
function apply(it) {
  const t = tmp.copy(it.cur.t).add(it.dx);
  T1.makeTranslation(t.x, t.y, t.z);
  Sm.makeScale(it.cur.f, it.cur.f, it.cur.f);
  T2.makeTranslation(-it.c.x, -it.c.y, -it.c.z);
  E.multiplyMatrices(T1, Sm).multiply(T2);
  M.multiplyMatrices(it.invParent, E).multiply(it.restObj);
  M.decompose(it.obj.position, it.obj.quaternion, it.obj.scale);
}
let prev = performance.now(), frames = 0, fpsT = prev;
renderer.setAnimationLoop((now) => {
  const dt = Math.min((now - prev) / 1000, 0.05); prev = now;
  if (lastMove) { handleMove(lastMove); lastMove = null; }
  padStep(dt, now);
  stepHistory(now);
  const k = 1 - Math.exp(-dt * 5.5);
  const pulled = S.drag?.kind === "pull" && S.drag.moved ? S.drag.it : null;
  for (const it of all) {
    if (it.pending && now >= it.pending.at) { it.tgt.t.copy(it.pending.t); it.tgt.f = it.pending.f; it.pending = null; it.dirty = true; }
    // 離したら、ばねで元の場所へ戻す（少し行き過ぎて戻る：磁石で吸い付く感じ）
    if (it !== pulled && it.dx.lengthSq() > 1e-12) {
      it.dv.addScaledVector(it.dx, -90 * dt).multiplyScalar(Math.exp(-9 * dt));
      it.dx.addScaledVector(it.dv, dt);
      if (it.dx.lengthSq() < 1e-10 && it.dv.lengthSq() < 1e-8) it.dx.set(0, 0, 0);
      it.dirty = true;
    }
    if (!it.dirty) continue;
    it.cur.t.lerp(it.tgt.t, k);
    it.cur.f = Math.exp(THREE.MathUtils.lerp(Math.log(it.cur.f), Math.log(it.tgt.f), k));
    const done = it.cur.t.distanceToSquared(it.tgt.t) < 1e-8 * it.r * it.r && Math.abs(it.cur.f / it.tgt.f - 1) < 1e-4 && it.dx.lengthSq() === 0 && !it.pending;
    if (done) { it.cur.t.copy(it.tgt.t); it.cur.f = it.tgt.f; }
    apply(it);
    if (done) it.dirty = false;
  }
  stageCur.c.lerp(stageTgt.c, k);
  stageCur.s = Math.exp(THREE.MathUtils.lerp(Math.log(stageCur.s), Math.log(stageTgt.s), k));
  const p = stageCur.c.clone().applyQuaternion(S.userQ).multiplyScalar(-stageCur.s);
  stage.matrix.compose(p, S.userQ, new THREE.Vector3(stageCur.s, stageCur.s, stageCur.s));
  stage.matrixWorldNeedsUpdate = true;
  renderer.render(scene, camera);
  frames++;
  if (now - fpsT > 1000) { window.__mock.fps = Math.round(frames * 1000 / (now - fpsT)); frames = 0; fpsT = now; }
});
stageCur.c.copy(tree.c); stageCur.s = VIEW / tree.r;
relayout();

addEventListener("resize", () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});
// 確認用：動きを待たずに行き先へ飛ばす（裏に回ったタブでは描画がほぼ止まるため）
function settle() {
  for (const it of all) {
    if (it.pending) { it.tgt.t.copy(it.pending.t); it.tgt.f = it.pending.f; it.pending = null; }
    it.cur.t.copy(it.tgt.t); it.cur.f = it.tgt.f; it.dx.set(0, 0, 0); it.dv.set(0, 0, 0); apply(it); it.dirty = false;
  }
  stageCur.c.copy(stageTgt.c); stageCur.s = stageTgt.s;
}
window.__mock = { settle, S, H, P, tree, all, groups, select, spread, join, joinAll, playHistory, setVariant, fps: 0, renderer };
