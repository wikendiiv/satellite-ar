import { test } from "node:test";
import assert from "node:assert/strict";
import { deadzone, Repeater } from "../src/input/gamepad.js";

test("スティックの真ん中付近は 0、端は長さ 1", () => {
  assert.deepEqual(deadzone(0.1, 0.05), [0, 0]);
  const [x, y] = deadzone(1, 0);
  assert.ok(Math.abs(x - 1) < 1e-9 && y === 0);
  const [a, b] = deadzone(0.5, 0.5);
  assert.ok(Math.abs(a - b) < 1e-9 && Math.hypot(a, b) < 1 && Math.hypot(a, b) > 0.5);
});

test("押し続けると、待ってから連続で送る", () => {
  const r = new Repeater(300, 100);
  const got = [0, 100, 299, 300, 350, 400, 500].map((t) => r.update(1, t));
  assert.deepEqual(got, [1, 0, 0, 1, 0, 1, 1]);
  assert.equal(r.update(0, 510), 0);
  assert.equal(r.update(-1, 520), -1);
});

test("図には、割り当てたボタンが全部出ている", async () => {
  const { padHelpSvg } = await import("../src/input/pad-help.js");
  const { BTN } = await import("../src/input/gamepad.js");
  const svg = padHelpSvg();
  for (const id of Object.keys(BTN)) assert.ok(svg.includes(`data-b="${id}"`), id);
});
