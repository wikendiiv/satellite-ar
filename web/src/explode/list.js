// 全パーツのリスト（木）。並び順と、開いた行・いまの行を持つ。見た目は画面ごとに作る。
import { isFunc, yearOf } from "./core.js";

export const labelOf = (core, it) => (it === core.tree ? "ISS" : it.card.label);

// 案A の一番上は機能のまとまり。モジュールは打ち上げ順、その下の部品は名前順
export function listChildren(core, it) {
  if (it === core.tree && core.S.variant === "A") return core.groups;
  const byName = (a, b) => a.card.label.localeCompare(b.card.label, "ja");
  return [...it.children].sort(it === core.tree || isFunc(it) ? (a, b) => yearOf(a) - yearOf(b) || byName(a, b) : byName);
}

export class ListModel {
  constructor(core) { this.core = core; this.open = new Set([core.tree]); this.at = core.tree; }
  // 見えている行を上から順に
  rows() {
    const out = [];
    const add = (it, depth) => {
      out.push({ it, depth, open: this.open.has(it) });
      if (this.open.has(it)) for (const c of listChildren(this.core, it)) add(c, depth + 1);
    };
    add(this.core.tree, 0);
    return out;
  }
  // その行が見えるように、親を開く
  reveal(it) { for (let x = this.core.up(it); x; x = this.core.up(x)) this.open.add(x); }
  go(it) { this.reveal(it); this.at = it; return it; }
  move(d) {
    const rows = this.rows(), i = rows.findIndex((r) => r.it === this.at);
    return (this.at = rows[Math.min(Math.max(i + d, 0), rows.length - 1)].it);
  }
  right() {
    if (!this.at.children.length) return this.at;
    if (this.open.has(this.at)) return this.move(1);
    this.open.add(this.at);
    return this.at;
  }
  left() {
    if (this.open.has(this.at) && this.at !== this.core.tree) { this.open.delete(this.at); return this.at; }
    const p = this.core.up(this.at);
    return p ? this.go(p) : this.at;
  }
}

// n 行だけ見せるとき、いまの行が真ん中あたりに来るように切り出す始まり
export function windowStart(count, at, n) { return Math.min(Math.max(at - Math.floor(n / 2), 0), Math.max(count - n, 0)); }
