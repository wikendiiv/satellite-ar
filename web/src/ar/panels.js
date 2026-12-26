// 部屋の中に浮かべる板。キャンバスに描いて貼る。
// 画面に重ねる HTML だと左右の目で同じ位置に出て、ISS と奥行きが合わず見づらいため。
import * as THREE from "three";
import { wrap, clip } from "./text.js";
import { labelOf, windowStart } from "../explode/list.js";
import { isFunc } from "../explode/core.js";
import { PadHelp } from "../input/pad-help.js";

// 1.2 m 先で、板の 1 点がグラスのほぼ 1 ドット（約 42 ドット/度）になる大きさ
export const PANEL_DIST = 1.2;
const M_PER_PX = 0.0005;
const FONT = 'system-ui, "Hiragino Sans", sans-serif';
const C = { text: "#e8f0ff", sub: "#93a6c8", head: "#7fb4ff", line: "#33466b", cur: "#2f5fb0", pick: "#6fb4ff" };

export class Panel {
  constructor(w, h) {
    this.canvas = Object.assign(document.createElement("canvas"), { width: w, height: h });
    this.g = this.canvas.getContext("2d");
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.tex.generateMipmaps = false;
    this.tex.minFilter = THREE.LinearFilter;
    // 分解した部品が板の手前に来ても、文字は読めるようにいつも上に描く
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(w * M_PER_PX, h * M_PER_PX), new THREE.MeshBasicMaterial({ map: this.tex, transparent: true, depthTest: false, depthWrite: false }));
    this.mesh.renderOrder = 100;
    this.mesh.visible = false;
  }
  // 目（部屋の原点あたり）から見て、左右 yaw°・上下 pitch° の所に、こちら向きで置く
  place(yaw, pitch = 0, dist = PANEL_DIST) {
    const a = THREE.MathUtils.degToRad(yaw), b = THREE.MathUtils.degToRad(pitch);
    this.mesh.position.set(Math.sin(a) * Math.cos(b), Math.sin(b), -Math.cos(a) * Math.cos(b)).multiplyScalar(dist);
    this.mesh.rotation.set(b, -a, 0, "YXZ");
  }
  font(px, bold = false) { this.g.font = `${bold ? 700 : 400} ${px}px ${FONT}`; }
  // 中身の高さに合わせた、黒い地と枠。グラスでは黒が透けるが、後ろの ISS は隠れるので読みやすい
  frame(h, color = C.line, width = 2) {
    const { g, canvas } = this;
    g.clearRect(0, 0, canvas.width, canvas.height);
    g.beginPath(); g.roundRect(2, 2, canvas.width - 4, h - 4, 18);
    g.fillStyle = "#000"; g.fill();
    g.strokeStyle = color; g.lineWidth = width; g.stroke();
  }
  done() { this.tex.needsUpdate = true; }
}

export class CardPanel extends Panel {
  constructor() { super(660, 1040); }
  draw(core, it) {
    const { g } = this, x = 28, w = this.canvas.width - x * 2;
    const measure = (t) => g.measureText(t).width;
    const c = it === core.tree
      ? { ja: "国際宇宙ステーション", en: "International Space Station", year: 1998, role: `広げて（□）、モジュールを選んでみてください。モジュールは ${it.children.length} 個、パーツまで入れると ${core.all.length} 個。` }
      : it.card;
    const ops = [];
    let y = 26;
    const text = (t, px, color, { bold = false, gap = 1.5, max = 99 } = {}) => {
      this.font(px, bold);
      for (const line of wrap(t, w, measure).slice(0, max)) { y += px * gap; const at = y; ops.push(() => { this.font(px, bold); g.fillStyle = color; g.fillText(line, x, at - px * 0.35); }); }
    };
    text(c.ja, 32, C.text, { bold: true, gap: 1.3 });
    text(c.en, 20, C.sub, { gap: 1.5 });
    const tags = [c.country, c.year && `${c.year} 年`, it.children.length && `中身 ${it.children.length}`, c.of && `${c.of} の部品`].filter(Boolean).join("　");
    if (tags) text(tags, 21, "#bfe3e0", { gap: 1.6 });
    const sec = (title, t) => { if (!t) return; y += 12; text(title, 19, C.head, { bold: true }); text(t, 23, C.text, { gap: 1.5 }); };
    sec("役割", c.role); sec("なぜ必要か", c.why); sec("仕組み", c.how);
    if (c.specs?.length) {
      y += 14;
      for (const [k, v] of c.specs) {
        this.font(20);
        const kw = Math.min(measure(k), w * 0.45) + 18, lines = wrap(v, w - kw, measure), top = y;
        ops.push(() => { g.fillStyle = C.line; g.fillRect(x, top + 3, w, 1); this.font(20); g.fillStyle = C.sub; g.fillText(clip(k, kw - 10, measure), x, top + 28); g.fillStyle = C.text; lines.forEach((l, i) => g.fillText(l, x + kw, top + 28 + i * 28)); });
        y += 8 + lines.length * 28;
      }
    }
    if (c.guess) { y += 8; text("部品名と装置の対応は、名前・形・位置からの推定", 17, C.sub); }
    if (c.note) { y += 8; text(c.note, 17, C.sub); }
    const hosts = [...new Set((c.sources ?? []).map((u) => new URL(u).hostname.replace(/^www\./, "")))];
    if (it !== core.tree) { y += 6; text(hosts.length ? `出典：${hosts.join("、")}` : "説明はまだありません", 17, C.sub, { max: 2 }); }
    // 長いカードは、板に収まるように全体を縮める
    const h = y + 22, k = Math.min(1, this.canvas.height / h);
    this.overflow = k;
    this.frame(Math.min(h, this.canvas.height));
    g.save(); if (k < 1) { g.translate((this.canvas.width * (1 - k)) / 2, 0); g.scale(k, k); }
    for (const op of ops) op();
    g.restore();
    this.done();
  }
}

export class ListPanel extends Panel {
  constructor() { super(560, 1040); }
  draw(core, list, { active, hover }) {
    const { g } = this, W = this.canvas.width, H = this.canvas.height, rowH = 36, top = 74;
    const measure = (t) => g.measureText(t).width;
    this.frame(H, active ? C.pick : C.line, active ? 5 : 2);
    this.font(20); g.fillStyle = C.sub;
    g.fillText(clip(core.S.path.map((p) => labelOf(core, p)).join(" › "), W - 48, measure), 24, 44);
    g.fillStyle = C.line; g.fillRect(20, 60, W - 40, 1);
    const rows = list.rows(), n = Math.floor((H - top - 14) / rowH);
    // 操作中はカーソルの行、そうでなければ指しているもの・注目しているものが見えるように切り出す
    const want = active ? list.at : hover && rows.some((r) => r.it === hover) ? hover : core.focus;
    const at = Math.max(rows.findIndex((r) => r.it === want), 0), from = windowStart(rows.length, at, n);
    rows.slice(from, from + n).forEach((r, i) => {
      const y = top + i * rowH, x = 22 + r.depth * 22;
      const box = (fill, stroke) => { g.beginPath(); g.roundRect(12, y + 1, W - 24, rowH - 2, 7); if (fill) { g.fillStyle = fill; g.fill(); } if (stroke) { g.strokeStyle = stroke; g.lineWidth = 3; g.stroke(); } };
      if (r.it === core.focus) box(C.cur);
      if (active && r.it === list.at) box(null, C.pick); else if (r.it === hover) box(null, C.line);
      const right = [r.it.parent === core.tree && !isFunc(r.it) && r.it.card.year, r.it.children.length || null].filter(Boolean).join(" · ");
      this.font(18); const rw = right ? measure(right) + 14 : 0;
      g.fillStyle = C.sub; if (right) g.fillText(right, W - 24 - rw + 14, y + 25);
      if (r.it.children.length) g.fillText(r.open ? "▾" : "▸", x, y + 25);
      this.font(22, isFunc(r.it)); g.fillStyle = isFunc(r.it) ? "#bcd6ff" : C.text;
      g.fillText(clip(labelOf(core, r.it), W - 24 - rw - x - 24, measure), x + 24, y + 26);
    });
    this.done();
  }
}

// 指しているものの名札と、組み立て史の年号
export class LabelPanel extends Panel {
  constructor(w, h) { super(w, h); }
  draw(title, sub = "") {
    const { g, canvas } = this, W = canvas.width, H = canvas.height, measure = (t) => g.measureText(t).width;
    g.clearRect(0, 0, W, H);
    g.textAlign = "center"; g.lineJoin = "round";
    const line = (t, px, y, color) => { this.font(px, true); const s = clip(t, W - 20, measure); g.lineWidth = 8; g.strokeStyle = "#000"; g.strokeText(s, W / 2, y); g.fillStyle = color; g.fillText(s, W / 2, y); };
    if (sub) { line(title, H * 0.45, H * 0.45, C.text); line(sub, H * 0.17, H * 0.78, C.head); } else line(title, H * 0.5, H * 0.68, C.text);
    g.textAlign = "start";
    this.done();
  }
}

export class HelpPanel extends Panel {
  constructor(over) {
    super(1320, 760);
    this.el = document.createElement("div");
    this.help = new PadHelp(this.el, over);
    this.key = ""; this.busy = false;
  }
  update(padState) {
    this.help.update(padState);
    const svg = new XMLSerializer().serializeToString(this.el.firstElementChild);
    if (this.busy || svg === this.key) return;
    this.busy = true;
    const img = new Image(1200, 640);
    img.onload = () => {
      const { g } = this;
      this.frame(this.canvas.height, C.line);
      this.font(28, true); g.fillStyle = C.text; g.fillText("コントローラーの操作", 44, 58);
      this.font(20); g.fillStyle = C.sub; g.fillText("ボタンを押すと光ります　Options でもう一度押すと閉じる", 360, 57);
      g.drawImage(img, 60, 84, 1200, 640);
      this.done(); this.key = svg; this.busy = false;
    };
    img.onerror = () => { this.busy = false; };
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  }
}
