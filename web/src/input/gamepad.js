// ゲームコントローラー（Gamepad API の標準の並び）を、押した瞬間と押している間に分けて読む。
// 標準の並び：0 ✕/A、1 ○/B、2 □/X、3 △/Y、4 L1、5 R1、6 L2、7 R2、8 クリエイト、9 Options、10 L3、11 R3、
// 12〜15 十字キー（上下左右）、17 タッチパッドの押し込み（DualSense / DualShock 4）

export const BTN = { cross: 0, circle: 1, square: 2, triangle: 3, l1: 4, r1: 5, l2: 6, r2: 7, create: 8, options: 9, l3: 10, r3: 11, up: 12, down: 13, left: 14, right: 15, touch: 17 };

// スティックは手を離しても少しずれた値を返すので、真ん中付近は 0 にし、そこから先を 0〜1 に広げ直す
export function deadzone(x, y, dz = 0.15) {
  const m = Math.hypot(x, y);
  if (m < dz) return [0, 0];
  const k = Math.min((m - dz) / (1 - dz), 1) / m;
  return [x * k, y * k];
}

// 押し続けたとき、少し待ってから連続で送る（リストを上下に動かすため）
export class Repeater {
  constructor(delayMs = 350, everyMs = 70) { this.delayMs = delayMs; this.everyMs = everyMs; this.dir = 0; this.next = 0; }
  // dir は -1 / 0 / 1。動かすべきコマでだけ dir を返す
  update(dir, nowMs) {
    if (dir !== this.dir) { this.dir = dir; this.next = nowMs + this.delayMs; return dir; }
    if (!dir || nowMs < this.next) return 0;
    this.next = nowMs + this.everyMs;
    return dir;
  }
}

export class Pad {
  constructor() { this.prev = []; this.index = null; }
  // 毎コマ呼ぶ。つながっていなければ null
  poll() {
    const pads = navigator.getGamepads?.() ?? [];
    const gp = (this.index !== null && pads[this.index]) || [...pads].find((p) => p && p.connected);
    if (!gp) { this.prev = []; return null; }
    this.index = gp.index;
    const held = gp.buttons.map((b) => b.pressed);
    const down = held.map((h, i) => h && !this.prev[i]);
    const up = held.map((h, i) => !h && this.prev[i]);
    this.prev = held;
    return {
      id: gp.id, held, down, up,
      left: deadzone(gp.axes[0] ?? 0, gp.axes[1] ?? 0),
      right: deadzone(gp.axes[2] ?? 0, gp.axes[3] ?? 0),
      l2: gp.buttons[BTN.l2]?.value ?? 0, r2: gp.buttons[BTN.r2]?.value ?? 0,
    };
  }
}
