// コントローラーの図と、ボタンごとの操作の一覧。押したボタンが図の上で光る。
import { BTN } from "./gamepad.js";

// model：モデルを操作しているとき、list：リストを操作しているとき（同じなら省く）
export const BINDINGS = [
  { id: "l2", key: "L2", model: "縮小", at: [460, 148], box: [20, 60] },
  { id: "l1", key: "L1", model: "R1 と同時に押すと全部結合", at: [430, 176], box: [20, 130] },
  { id: "create", key: "クリエイト", model: "案A / 案C の切り替え", at: [508, 212], box: [20, 200], elbow: 330 },
  { id: "dpad", key: "十字キー", model: "隣のモジュールへポインタを移す", list: "上下：行を移る　右：開く　左：閉じる", at: [420, 262], box: [20, 270] },
  { id: "lstick", key: "左スティック", model: "ポインタを動かす", list: "行を移る", at: [500, 365], box: [20, 372] },
  { id: "l3", key: "L3（左を押し込む）", model: "組み立て史を再生（案C）", at: [512, 376], box: [20, 474] },
  { id: "r2", key: "R2", model: "拡大", at: [740, 148], box: [880, 60] },
  { id: "r1", key: "R1", model: "押したまま左スティックで引き抜く", at: [770, 176], box: [880, 130] },
  { id: "options", key: "Options", model: "この画面を開く・閉じる", at: [692, 212], box: [880, 200], elbow: 870 },
  { id: "face", at: [790, 262], box: [880, 270], rows: [
    { id: "triangle", key: "△", model: "カードの表示・非表示" },
    { id: "circle", key: "○", model: "1 段戻る" },
    { id: "cross", key: "✕", model: "選んで寄る" },
    { id: "square", key: "□", model: "広げる・閉じる" },
  ] },
  { id: "rstick", key: "右スティック", model: "モデルを回す", at: [700, 365], box: [880, 412] },
  { id: "r3", key: "R3（右を押し込む）", model: "向きと大きさを戻す", at: [688, 376], box: [880, 480] },
];

const BODY = "M440 190C470 178 520 176 545 180L655 180C680 176 730 178 760 190C800 205 825 290 845 390C858 455 850 510 815 515C780 520 765 470 735 430C725 417 710 412 690 412L510 412C490 412 475 417 465 430C435 470 420 520 385 515C350 510 342 455 355 390C375 290 400 205 440 190Z";
const W = 300;

function row(b, x, y) {
  const list = b.list ? `<text x="${x}" y="${y + 44}" class="ph-list">リスト：${b.list}</text>` : "";
  return `<g data-label="${b.id}"><text x="${x}" y="${y}" class="ph-key">${b.key}</text><text x="${x}" y="${y + 22}" class="ph-act">${b.model}</text>${list}</g>`;
}

// グラスでは画像にして板に貼るので、見た目の指定も図の中に持つ
const CSS = `
  .ph-svg { font-family: system-ui, "Hiragino Sans", sans-serif; }
  .ph-pad > *, .ph-pad [data-b] { fill: #1b2740; stroke: #5b73a0; stroke-width: 2; } .ph-pad .ph-body { fill: #131c30; } .ph-pad .ph-well { fill: #0b111e; }
  .ph-pad [data-b] circle { fill: inherit; stroke: inherit; } .ph-pad [data-b] text.ph-sym { stroke: none; fill: #cfe0ff; font-size: 16px; text-anchor: middle; }
  .ph-pad [data-b].on { fill: #3f8cff; stroke: #cfe4ff; }
  .ph-line { fill: none; stroke: #33466b; stroke-width: 1.5; }
  .ph-key { fill: #fff; font-size: 18px; font-weight: 700; } .ph-act { fill: #b9c8e4; font-size: 16px; } .ph-list { fill: #7fa8dd; font-size: 14px; }
  [data-label].on .ph-key, [data-label].on .ph-act { fill: #7fc0ff; }`;

// over：画面ごとに違う説明（ボタンの id → 文）
export function padHelpSvg(over = {}) {
  const labels = BINDINGS.map((b0) => {
    const b = over[b0.id] ? { ...b0, model: over[b0.id] } : b0;
    const [bx, by] = b.box, left = bx < 600;
    const edge = left ? bx + W : bx - 12;
    const line = `<polyline class="ph-line" points="${edge},${by - 5} ${b.elbow ?? (left ? edge + 20 : edge - 8)},${by - 5} ${b.at.join(",")}"/>`;
    const rows = b.rows
      ? b.rows.map((r, i) => `<g data-label="${r.id}"><text x="${bx}" y="${by + i * 32}" class="ph-key">${r.key}</text><text x="${bx + 30}" y="${by + i * 32}" class="ph-act">${r.model}</text></g>`).join("")
      : row(b, bx, by);
    return line + rows;
  }).join("");
  const key = (id, x, y, sym) => `<g data-b="${id}"><circle cx="${x}" cy="${y}" r="15"/><text x="${x}" y="${y + 6}" class="ph-sym">${sym}</text></g>`;
  const arrow = (id, d) => `<path data-b="${id}" d="${d}"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" class="ph-svg" viewBox="0 0 1200 640" role="img" aria-label="コントローラーのボタンと操作">
  <style>${CSS}</style>
  <g class="ph-pad">
    <rect data-b="l2" x="425" y="134" width="70" height="28" rx="10"/><rect data-b="r2" x="705" y="134" width="70" height="28" rx="10"/>
    <rect data-b="l1" x="420" y="168" width="80" height="16" rx="7"/><rect data-b="r1" x="700" y="168" width="80" height="16" rx="7"/>
    <path class="ph-body" d="${BODY}"/>
    <rect data-b="touch" x="530" y="190" width="140" height="82" rx="10"/>
    <rect data-b="create" x="503" y="200" width="10" height="24" rx="5"/><rect data-b="options" x="687" y="200" width="10" height="24" rx="5"/>
    ${arrow("up", "M449 224h18v18l-9 9l-9-9z")}${arrow("down", "M449 300h18v-18l-9-9l-9 9z")}
    ${arrow("left", "M420 253v18h18l9-9l-9-9z")}${arrow("right", "M496 253v18h-18l-9-9l9-9z")}
    ${key("triangle", 742, 230, "△")}${key("circle", 774, 262, "○")}${key("cross", 742, 294, "✕")}${key("square", 710, 262, "□")}
    <circle class="ph-well" cx="528" cy="345" r="36"/><circle class="ph-well" cx="672" cy="345" r="36"/>
    <circle data-b="l3" data-stick="left" cx="528" cy="345" r="25"/><circle data-b="r3" data-stick="right" cx="672" cy="345" r="25"/>
  </g>
  <polyline class="ph-line" points="600,96 600,190"/>
  <g data-label="touch" text-anchor="middle"><text x="600" y="62" class="ph-key">タッチパッドを押す</text><text x="600" y="86" class="ph-act">カーソルをモデル ⇄ リストで切り替え</text></g>
  <g data-label="combo" text-anchor="middle"><text x="600" y="580" class="ph-key">L1 ＋ R1 を同時に押す</text><text x="600" y="604" class="ph-act">全部結合</text></g>
  ${labels}
</svg>`;
}

// 押したボタンに当たる一覧の行（十字キーやスティックは、まとめて 1 行）
const LABEL_OF = { up: "dpad", down: "dpad", left: "dpad", right: "dpad" };

export class PadHelp {
  constructor(el, over) { this.el = el; el.innerHTML = padHelpSvg(over); }
  update(s) {
    const on = new Set(Object.entries(BTN).filter(([, i]) => s?.held[i]).map(([k]) => k));
    if (s?.l2 > 0.05) on.add("l2");
    if (s?.r2 > 0.05) on.add("r2");
    const lab = new Set([...on].map((k) => LABEL_OF[k] ?? k));
    if (s && Math.hypot(...s.left) > 0) lab.add("lstick");
    if (s && Math.hypot(...s.right) > 0) lab.add("rstick");
    if (on.has("l1") && on.has("r1")) lab.add("combo");
    for (const e of this.el.querySelectorAll("[data-b]")) e.classList.toggle("on", on.has(e.dataset.b));
    for (const e of this.el.querySelectorAll("[data-label]")) e.classList.toggle("on", lab.has(e.dataset.label));
    for (const e of this.el.querySelectorAll("[data-stick]")) {
      const [x, y] = s?.[e.dataset.stick] ?? [0, 0];
      e.setAttribute("transform", `translate(${(x * 12).toFixed(1)} ${(y * 12).toFixed(1)})`);
    }
  }
}
