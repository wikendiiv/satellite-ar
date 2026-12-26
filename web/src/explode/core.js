// 分解・選択・引き抜き・結合・組み立て史の本体。机の画面（mock-explode）とグラスの画面（ar）で共通。
// 画面の作り（リスト、カード、ポインタ）は持たない。座標は 3 つ：
//   モデル … 部品の置き場所（メートル）。stage の中
//   台     … stage の親。注目しているものの中心がいつも原点に来る。光線はこの座標でもらう
import * as THREE from "three";
import { splitBodies, buildTree, items } from "./hierarchy.js";
import { cardFor } from "./catalog.js";
import { buildGroups } from "./groups.js";
import { spreadRadial } from "./layouts.js";
import { Batches } from "./batches.js";
import { Picker } from "./pick.js";
import { MODEL_JOINTS } from "../iss/model-joints.js";

export const isFunc = (it) => it?.kind === "func";
export const yearOf = (it) => it.card.year ?? 1998;

const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0);
const tmp = new THREE.Vector3(), q1 = new THREE.Quaternion(), box = new THREE.Box3();
const T1 = new THREE.Matrix4(), Sm = new THREE.Matrix4(), T2 = new THREE.Matrix4(), E = new THREE.Matrix4(), M = new THREE.Matrix4();

export class ExplodeCore {
  // radius：注目したものを、台の上でこの半径に見せる。rootScale：全体を見るときの縮尺（なければ radius に合わせる）
  constructor(model, { radius = 1.25, rootScale = null, home = new THREE.Quaternion() } = {}) {
    this.model = model;
    this.radius = radius; this.rootScale = rootScale; this.home = home.clone();
    this.onChange = () => {}; // 選んだもの・広げ方が変わった
    this.onHover = () => {};  // 指しているものが変わった
    this.onYear = () => {};   // 組み立て史の年が変わった（終わったら null）

    const root = (this.root = model.scene);
    const { nodeSet, bodies } = splitBodies(root, model.isNode, (name) => Object.assign(new THREE.Group(), { name }));
    const tree = (this.tree = buildTree(root, nodeSet, bodies));
    root.updateMatrixWorld(true);
    this.meshes = [];
    root.traverse((o) => { if (o.isMesh) this.meshes.push(o); });
    this.all = [];
    this.leaf = new Map(); // mesh → いちばん深い単位
    for (const it of items(tree)) {
      it.card = cardFor(it);
      it.meshes = [];
      it.obj.traverse((o) => { if (o.isMesh) { it.meshes.push(o); this.leaf.set(o, it); } });
      if (it.kind === "root") continue;
      Object.assign(it, { cur: { t: new THREE.Vector3(), f: 1 }, tgt: { t: new THREE.Vector3(), f: 1 }, pending: null, dx: new THREE.Vector3(), dv: new THREE.Vector3(), dirty: false, visible: true });
      this.all.push(it);
    }
    this.groups = buildGroups(tree);

    // 本体を分けたとき、関節のノードは同じ名前のグループに置き換わっている
    this.jointMeshes = new Set();
    this.jointDeg = {};
    for (const [key, j] of Object.entries(model.joints)) {
      j.obj = root.getObjectByName(MODEL_JOINTS[key].node);
      j.obj.traverse((o) => { if (o.isMesh) this.jointMeshes.add(o); });
    }

    this.batches = new Batches(this.meshes);
    this.picker = new Picker(this.meshes);
    this.stage = new THREE.Group();
    this.stage.matrixAutoUpdate = false;
    this.stage.add(this.batches.group);

    this.S = { variant: "A", path: [tree], open: new Set(), hover: null, userQ: this.home.clone(), userS: 1, hist: null, drag: null };
    // 機体の実際の姿勢。画面の向き（userQ）の内側で回す
    this.attitude = new THREE.Quaternion();
    this.q = new THREE.Quaternion();
    this.cur = { c: new THREE.Vector3(), s: 1 }; this.tgt = { c: new THREE.Vector3(), s: 1 };
    this.moving = false;
    this.capture();
    this.relayout();
    this.cur.c.copy(this.tgt.c); this.cur.s = this.tgt.s;
  }

  get focus() { return this.S.path[this.S.path.length - 1]; }
  // リストの上での親。案A は機能のまとまりを間にはさむ（案C は打ち上げ順なので、はさまない）
  up(it) { return this.S.variant === "A" && it.group ? it.group : it.parent; }
  // 広げる・閉じるの相手。まとまりには自分の広げ方がないので、ISS 全体を開け閉めする
  get openTarget() { return isFunc(this.focus) ? this.tree : this.focus; }
  get isOpen() { return this.S.open.has(this.openTarget); }
  // 組み上がって止まっているとき。この間だけ、関節を実際の角度で動かす
  get idle() { const S = this.S; return !S.open.size && S.path.length === 1 && !S.hist && !S.drag && !this.moving; }

  // 今の形を「元の形」として覚える。関節が動いたあとの形から分解するため
  capture() {
    this.stale = false;
    const boxes = new Map();
    for (const m of this.meshes) {
      if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
      boxes.set(m, m.geometry.boundingBox.clone().applyMatrix4(m.matrixWorld));
    }
    for (const it of [this.tree, ...this.all]) {
      box.makeEmpty();
      for (const m of it.meshes) box.union(boxes.get(m));
      it.c = box.getCenter(new THREE.Vector3());
      it.r = Math.max(box.getSize(tmp).length() / 2, 0.05);
      if (it === this.tree) continue;
      it.restObj = it.obj.matrixWorld.clone();
      it.invParent = it.obj.parent.matrixWorld.clone().invert();
      it.cur.t.copy(it.c); it.tgt.t.copy(it.c); it.cur.f = it.tgt.f = 1;
      it.dx.set(0, 0, 0); it.dv.set(0, 0, 0); it.pending = null; it.dirty = false;
    }
  }

  // 関節の角度（度）。分解している間は、広げた先がずれないように止めておく
  setJoints(deg) {
    if (!this.idle) return;
    let moved = false;
    for (const [k, d] of Object.entries(deg)) {
      if (Math.abs(d - (this.jointDeg[k] ?? 0)) < 0.02) continue;
      this.jointDeg[k] = d; this.model.setJoint(k, d); moved = true;
    }
    if (!moved) return;
    this.root.updateMatrixWorld();
    for (const m of this.jointMeshes) this.batches.move(m);
    this.stale = true;
  }

  // ---- 置き場所 ----
  setTgt(it, t, f, delayMs = 0) {
    if (delayMs > 0) { it.pending = { t, f, at: performance.now() + delayMs }; return; }
    it.pending = null;
    if (it.tgt.t.equals(t) && it.tgt.f === f && !it.dirty) return;
    it.tgt.t.copy(t); it.tgt.f = f;
    it.dirty = true;
  }

  relayout({ stagger } = {}) {
    if (this.stale) this.capture();
    const { S, tree, all } = this;
    const want = new Map();
    for (const it of all) want.set(it, { t: it.c, f: 1 });
    const F = this.focus;
    // 選んでも、ほかは並べ直さずその場のまま寄って見る（全体の中の位置がわかるように）
    for (const P of S.path) {
      if (isFunc(P) || !S.open.has(P) || !P.children.length) continue;
      const out = spreadRadial(P, P.children);
      P.children.forEach((kid, i) => want.set(kid, out[i]));
    }
    if (S.hist) {
      for (const kid of tree.children) {
        if (yearOf(kid) <= S.hist.year) { this.show(kid, true); want.set(kid, { t: kid.c, f: 1 }); continue; }
        if (S.hist.hide) {
          this.show(kid, false);
          const n = kid.c.clone().sub(tree.c).normalize();
          want.set(kid, { t: kid.c.clone().addScaledVector(n, tree.r * 1.4), f: 1 });
          if (!kid.shown) { kid.cur.t.copy(want.get(kid).t); kid.dirty = true; }
        } else want.set(kid, spreadRadial(tree, [kid])[0]);
      }
    }
    for (const it of all) { const w = want.get(it); this.setTgt(it, w.t, w.f, stagger ? stagger(it) : 0); }
    if (isFunc(F)) {
      // まとまりは離れた部品の集まりなので、今の置き場所を全部囲む大きさに合わせる
      const b = new THREE.Box3();
      for (const kid of F.children) { const { t } = want.get(kid); b.expandByPoint(tmp.copy(t).addScalar(kid.r * 0.6)); b.expandByPoint(tmp.copy(t).addScalar(-kid.r * 0.6)); }
      F.c = b.getCenter(new THREE.Vector3());
      // 箱の対角線は中身よりかなり大きいので、その分寄る
      F.r = b.getSize(tmp).length() / 2 * 0.65;
    }
    // 注目が広げた先にあるときは、親たちの動きを重ねた今の位置と大きさへ寄る
    const p = F.c.clone();
    let sc = 1;
    for (let x = isFunc(F) ? null : F; x && x !== tree; x = x.parent) { const w = want.get(x); p.sub(x.c).multiplyScalar(w.f).add(w.t); sc *= w.f; }
    this.tgt.c.copy(p);
    this.tgt.s = S.userS * (F === tree && this.rootScale ? this.rootScale : this.radius / (F.r * sc));
    this.tint();
    this.onChange();
  }

  show(it, on) {
    if (it.visible === on) return;
    it.visible = on;
    for (const m of it.meshes) this.batches.show(m, on);
  }

  tint() {
    const F = this.focus, lit = new Set(F.meshes), hov = this.S.hover ? new Set(this.S.hover.meshes) : null;
    // まとまりは散らばっているので、どれが仲間かわかるように、ほかをもっと暗くする
    const dim = isFunc(F) ? 0.22 : 0.55;
    for (const m of this.meshes) this.batches.tint(m, F !== this.tree && !lit.has(m) ? dim : 1, hov?.has(m) ? 1 : 0);
  }

  // ---- 操作 ----
  setHover(it) {
    if (it === this.S.hover) return;
    const old = this.S.hover;
    this.S.hover = it;
    this.tint();
    this.onHover(it, old);
  }

  chain(it) { const c = []; for (let x = it; x; x = this.up(x)) c.unshift(x); return c; }

  select(it) {
    const S = this.S;
    if (!it || S.hist) return;
    if (it === this.tree) return this.joinToRoot();
    // リストからは、今の注目と関係のない深いところも選べるので、根からの道筋を作り直す
    S.path = this.chain(it);
    // どの段で選んでも、親はすべて広げる：選んだものの周りが、配置を保ったまま離れて見えるように
    // まとまりを選んだだけなら、広げ具合は変えない（組み上がった姿の中での場所も見られるように）
    if (!isFunc(it)) for (const x of S.path.slice(0, -1)) if (!isFunc(x)) S.open.add(x);
    this.relayout();
  }
  spread() {
    const S = this.S, F = this.openTarget;
    if (S.hist || !F.children.length) return;
    if (S.open.has(F)) { if (F === this.focus) return this.join(); S.open.delete(F); return this.relayout(); }
    S.open.add(F);
    // 案C：新しく付いたものから順に離す
    const rank = new Map([...F.children].sort((a, b) => yearOf(b) - yearOf(a)).map((k, i) => [k, i]));
    this.relayout({ stagger: S.variant === "C" && F === this.tree ? (it) => (rank.has(it) ? rank.get(it) * 60 : 0) : null });
  }
  join() {
    const S = this.S;
    if (S.hist) return;
    if (S.path.length > 1) { S.open.delete(S.path.pop()); return this.relayout(); }
    if (!S.open.has(this.tree)) return;
    if (S.variant === "C") return this.playHistory(false);
    S.open.delete(this.tree); this.relayout();
  }
  joinToRoot() { if (this.S.hist) return; this.S.path = [this.tree]; this.relayout(); }
  joinAll() {
    const S = this.S;
    if (S.hist) return;
    const wasOpen = S.open.has(this.tree);
    S.path = [this.tree]; S.open.clear();
    if (S.variant === "C" && wasOpen) { S.open.add(this.tree); return this.playHistory(false); }
    this.relayout();
  }
  setVariant(v) {
    const S = this.S;
    if (S.hist || v === S.variant) return;
    const F = this.focus;
    S.variant = v;
    S.path = this.chain(isFunc(F) ? this.tree : F);
    this.relayout();
  }
  rotate(yaw, pitch) {
    this.S.userQ.premultiply(q1.setFromAxisAngle(Y, yaw));
    this.S.userQ.premultiply(q1.setFromAxisAngle(X, pitch));
  }
  zoom(f) { this.S.userS *= f; this.tgt.s *= f; }
  resetView() { this.S.userQ.copy(this.home); this.S.userS = 1; this.relayout(); }

  // 案C：打ち上げ順に 1 年ずつ付けていく。hide=true なら空から、false なら広げた状態から。
  playHistory(hide) {
    const { S, tree } = this;
    if (S.variant !== "C" || S.hist) return;
    S.path = [tree];
    const years = [...new Set(tree.children.map(yearOf))].sort((a, b) => a - b);
    if (this.stale) this.capture();
    S.hist = { years, i: -1, year: years[0] - 1, hide, next: performance.now() + 400 };
    for (const k of tree.children) k.shown = !hide;
    S.open.add(tree);
    this.relayout();
  }
  stepHistory(now) {
    const { S, tree } = this, h = S.hist;
    if (!h || now < h.next) return;
    h.i++;
    if (h.i >= h.years.length) {
      S.hist = null; S.open.delete(tree);
      for (const k of tree.children) { this.show(k, true); k.shown = true; }
      this.onYear(null);
      return this.relayout();
    }
    h.year = h.years[h.i];
    const arrived = tree.children.filter((k) => yearOf(k) === h.year);
    for (const k of arrived) k.shown = true;
    this.onYear(h.year, [...new Set(arrived.map((k) => k.card.label))].join("・"));
    h.next = now + 1100;
    this.relayout();
  }

  // ---- 光線（台の座標）で指す・つかむ ----
  // 指すもの：今の注目の子か、注目に至る途中で外側に退いたもの
  pick(ray) {
    this.updateStage();
    _inv.copy(this.stage.matrix).invert();
    // 向きは長さをそろえずに移す：当たった所までの倍率が、そのまま台での距離になる
    _ray.origin.copy(ray.origin).applyMatrix4(_inv);
    _ray.direction.copy(ray.origin).add(ray.direction).applyMatrix4(_inv).sub(_ray.origin);
    const hit = this.picker.pick(_ray, (m) => this.top(m).visible);
    if (!hit) return null;
    for (let it = this.leaf.get(hit.mesh); it; it = it.parent) {
      if (this.S.path.includes(it.parent)) return { it, t: hit.t };
    }
    return null;
  }
  top(m) { return m.userData.top ??= this.topOf(this.leaf.get(m)); }
  topOf(it) { while (it.parent && it.parent !== this.tree) it = it.parent; return it; }

  // 引き抜けるのは、今見えている段のものだけ（注目しているものや、その親は引かない）
  pullable(it) { const p = this.S.path; return it && !isFunc(it) && p.includes(it.parent) && !p.includes(it) ? it : null; }
  // 十字キーで移れる先：広げているならその中身、そうでなければ並んでいる仲間
  neighbors() {
    const F = this.focus;
    return (isFunc(F) || this.S.open.has(F) || !F.parent ? F.children : F.parent.children).filter((it) => it.visible);
  }
  grab(it, ray) {
    if (this.S.hist) return;
    if (this.stale) this.capture();
    this.S.drag = { it, from: ray.clone(), moved: false };
  }
  dragTo(ray) {
    const d = this.S.drag;
    if (!d) return;
    if (!d.moved) {
      if (ray.direction.angleTo(d.from.direction) < 0.005) return;
      d.moved = true;
      // 指でつまんだ点を、その部品の今の奥行きの面で追う
      const at = this.toTable(d.it, new THREE.Vector3());
      d.n = d.from.origin.clone().sub(at).normalize();
      d.plane = new THREE.Plane().setFromNormalAndCoplanarPoint(d.n, at);
      d.start = d.from.intersectPlane(d.plane, new THREE.Vector3());
      this.onHover(d.it, d.it);
    }
    const h = d.start && ray.intersectPlane(d.plane, new THREE.Vector3());
    if (!h) return;
    // 注目の半径ほど手前に引き出す：抜き取った感じを出すため
    h.sub(d.start).addScaledVector(d.n, this.radius * 0.96);
    d.it.dx.copy(h.applyQuaternion(q1.copy(this.q).invert()).divideScalar(this.cur.s));
    d.it.dv.set(0, 0, 0);
    d.it.dirty = true;
  }
  // つまんだだけで離したら選ぶ。引いてから離したら、ばねで戻る
  release({ select = true } = {}) {
    const d = this.S.drag;
    this.S.drag = null;
    if (d && !d.moved && select) this.select(d.it);
  }
  get pulled() { return this.S.drag?.moved ? this.S.drag.it : null; }

  // 部品の今の中心を、台の座標で返す
  toTable(it, out) {
    // 親が動いた分も重なるので、いちばん外の親から順に当てる
    out.copy(it.c ?? tmp.set(0, 0, 0));
    if (!isFunc(it)) for (let x = it; x && x !== this.tree; x = x.parent) out.sub(x.c).multiplyScalar(x.cur.f).add(x.cur.t).add(x.dx);
    return out.applyMatrix4(this.stage.matrix);
  }

  // ---- 毎コマ ----
  apply(it) {
    const t = tmp.copy(it.cur.t).add(it.dx);
    T1.makeTranslation(t.x, t.y, t.z);
    Sm.makeScale(it.cur.f, it.cur.f, it.cur.f);
    T2.makeTranslation(-it.c.x, -it.c.y, -it.c.z);
    E.multiplyMatrices(T1, Sm).multiply(T2);
    M.multiplyMatrices(it.invParent, E).multiply(it.restObj);
    M.decompose(it.obj.position, it.obj.quaternion, it.obj.scale);
  }
  updateStage() {
    this.q.multiplyQuaternions(this.S.userQ, this.attitude);
    const { c, s } = this.cur;
    this.stage.matrix.compose(tmp.copy(c).applyQuaternion(this.q).multiplyScalar(-s), this.q, _s.setScalar(s));
    this.stage.matrixWorldNeedsUpdate = true;
  }
  step(now, dt) {
    this.stepHistory(now);
    const k = 1 - Math.exp(-dt * 5.5), pulled = this.pulled, changed = new Set();
    for (const it of this.all) {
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
      const done = it.cur.t.distanceToSquared(it.tgt.t) < 1e-8 * it.r * it.r && Math.abs(it.cur.f / it.tgt.f - 1) < 1e-4 && it.dx.lengthSq() === 0;
      if (done) { it.cur.t.copy(it.tgt.t); it.cur.f = it.tgt.f; }
      this.apply(it);
      if (done) it.dirty = false;
      for (const m of it.meshes) changed.add(m);
    }
    this.flush(changed);
    this.moving = changed.size > 0 || this.all.some((it) => it.pending);
    this.cur.c.lerp(this.tgt.c, k);
    this.cur.s = Math.exp(THREE.MathUtils.lerp(Math.log(this.cur.s), Math.log(this.tgt.s), k));
    this.updateStage();
  }
  flush(changed) {
    if (!changed.size) return;
    this.root.updateMatrixWorld();
    for (const m of changed) this.batches.move(m);
  }
  // 確認用：動きを待たずに行き先へ飛ばす（裏に回ったタブでは描画がほぼ止まるため）
  settle() {
    for (const it of this.all) {
      if (it.pending) { it.tgt.t.copy(it.pending.t); it.tgt.f = it.pending.f; it.pending = null; }
      it.cur.t.copy(it.tgt.t); it.cur.f = it.tgt.f; it.dx.set(0, 0, 0); it.dv.set(0, 0, 0); this.apply(it); it.dirty = false;
    }
    this.flush(new Set(this.meshes));
    this.moving = false;
    this.cur.c.copy(this.tgt.c); this.cur.s = this.tgt.s;
    this.updateStage();
  }
}
const _inv = new THREE.Matrix4(), _ray = new THREE.Ray(), _s = new THREE.Vector3();
