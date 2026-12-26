// 分解・選択・つまんで引き抜く・結合のモック。ジェスチャーの代わりにボタンとキーで操作する。
import * as THREE from "three";
import { loadIssModel } from "./iss-model.js";
import { splitBodies, buildTree, items } from "./explode/hierarchy.js";
import { cardFor } from "./explode/catalog.js";
import * as L from "./explode/layouts.js";

const $ = (id) => document.getElementById(id);
const DESC = {
  A: "広げると、中心から外へ同じ隙間で離れる。選ぶと、その親がすべて広がり、配置はそのままで選んだものに寄って見る。",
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
status(`読み込み ${((performance.now() - t0) / 1000).toFixed(1)} 秒 ／ モジュール ${tree.children.length} 個、選べる単位 ${all.length} 個`);

const focus = () => S.path[S.path.length - 1];
const yearOf = (it) => it.card.year ?? 1998;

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
    if (!S.open.has(P) || !P.children.length) continue;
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
  const p = F.c.clone();
  let sc = 1;
  for (let x = F; x && x !== tree; x = x.parent) { const w = want.get(x); p.sub(x.c).multiplyScalar(w.f).add(w.t); sc *= w.f; }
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
    if (F !== tree && !lit.has(m)) mat.color.multiplyScalar(0.55);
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
  for (let x = it; x; x = x.parent) chain.unshift(x);
  S.path = chain;
  // どの段で選んでも、親はすべて広げる：選んだものの周りが、配置を保ったまま離れて見えるように
  for (const x of chain.slice(0, -1)) S.open.add(x);
  relayout();
}
function spread() {
  const F = focus();
  if (S.hist || !F.children.length) return;
  if (S.open.has(F)) return join();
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
  $("year").querySelector(".n").textContent = [...new Set(arrived.map((k) => k.card.ja.replace(/（.*/, "")))].join("・");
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
cv.addEventListener("pointerdown", (e) => {
  try { cv.setPointerCapture(e.pointerId); } catch {}
  const it = e.button === 0 ? pick(e.clientX, e.clientY) : null;
  // 何もないところをつかんだら回す（部品の上なら、つまんで引く）
  if (!it) { S.drag = { kind: "rot", x: e.clientX, y: e.clientY }; return; }
  S.drag = { kind: "pull", it, x0: e.clientX, y0: e.clientY, moved: false };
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
cv.addEventListener("pointerup", (e) => {
  const d = S.drag; S.drag = null;
  if (d?.kind === "pull") {
    if (d.it && d.moved) d.it.pulling = false;
    else if (!d.moved) select(d.it);
  }
});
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
function setVariant(v) { if (S.hist) return; S.variant = v; relayout(); }

// ---- 表示 ----
function updateUi() {
  for (const b of document.querySelectorAll("#tabs button")) b.classList.toggle("on", b.dataset.v === S.variant);
  $("desc").textContent = DESC[S.variant];
  $("bHist").style.display = S.variant === "C" ? "" : "none";
  $("bSpread").classList.toggle("on", S.open.has(focus()));
  $("bCard").classList.toggle("on", S.card);
  const crumb = $("crumb");
  crumb.replaceChildren(...S.path.flatMap((it, i) => {
    const s = document.createElement("span");
    s.textContent = it === tree ? "ISS" : it.card.ja.replace(/（.*/, "");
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
      el.innerHTML = `<h2>国際宇宙ステーション</h2><div class="en">International Space Station</div><div class="meta"><b>15 か国</b><b>1998〜</b></div>` +
        `<div>✋ で広げて、モジュールを選んでみてください。モジュール ${tree.children.length} 個。</div>`;
    } else el.style.display = "none";
    return;
  }
  const c = it.card;
  el.style.display = "block";
  el.innerHTML = `<h2>${c.ja}</h2><div class="en">${c.en}</div>` +
    `<div class="meta">${c.country ? `<b>${c.country}</b>` : ""}${c.year ? `<b>${c.year} 年</b>` : ""}${it.children.length ? `<b>中身 ${it.children.length}</b>` : ""}</div>` +
    `<div>${c.text}</div><div class="note">${c.known ? "モック用の仮データ（未検証）" : "名前はモデルの部品名から作ったもの"}</div>`;
}

// ---- 全パーツのリスト ----
const short = (it) => (it === tree ? "ISS" : it.card.ja.replace(/（.*/, ""));
function buildList() {
  const make = (it, depth) => {
    const row = document.createElement("div");
    row.className = "row";
    row.style.paddingLeft = `${4 + depth * 14}px`;
    const caret = document.createElement("span");
    caret.className = "caret";
    caret.textContent = it.children.length ? "▸" : "";
    const label = document.createElement("span");
    label.className = "label";
    label.textContent = short(it);
    row.append(caret, label);
    if (it.card.year && depth === 1) row.append(Object.assign(document.createElement("span"), { className: "yr", textContent: it.card.year }));
    if (it.children.length) row.append(Object.assign(document.createElement("span"), { className: "cnt", textContent: it.children.length }));
    it.row = row;
    row.addEventListener("mouseenter", () => setHover(it === tree ? null : it));
    row.addEventListener("mouseleave", () => setHover(null));
    label.addEventListener("click", () => (it === tree ? joinToRoot() : select(it)));
    const frag = [row];
    if (it.children.length) {
      const kids = document.createElement("div");
      kids.className = "kids";
      kids.hidden = depth > 0;
      // 一番上は打ち上げ順（案C と同じ並び）、その下は名前順
      const order = [...it.children].sort(depth === 0 ? (a, b) => yearOf(a) - yearOf(b) || short(a).localeCompare(short(b), "ja") : (a, b) => short(a).localeCompare(short(b), "ja"));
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
window.__mock = { settle, S,  tree, all, select, spread, join, joinAll, playHistory, setVariant, fps: 0, renderer };
