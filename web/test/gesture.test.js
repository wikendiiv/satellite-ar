import { test } from "node:test";
import assert from "node:assert/strict";
import { classify, bends, GestureFilter } from "../src/hand/gesture.js";

// 手のひらを正面に向けた、作りものの手。y は下向きが正（画像の座標）
function hand({ fingers = [1, 1, 1, 1], pinch = false } = {}) {
  const p = Array.from({ length: 21 }, () => ({ x: 0, y: 0, z: 0 }));
  p[0] = { x: 0, y: 1, z: 0 };
  const xs = [-0.3, -0.1, 0.1, 0.3];
  [5, 9, 13, 17].forEach((mcp, i) => {
    const x = xs[i];
    p[mcp] = { x, y: 0.4, z: 0 };
    p[mcp + 1] = { x, y: 0.1, z: 0 };
    p[mcp + 2] = fingers[i] ? { x, y: -0.1, z: 0 } : { x, y: 0.3, z: 0 };
    p[mcp + 3] = fingers[i] ? { x, y: -0.3, z: 0 } : { x, y: 0.5, z: 0 };
  });
  p[4] = pinch ? { x: -0.28, y: -0.25, z: 0 } : { x: -0.7, y: 0.5, z: 0 };
  return p;
}

test("まっすぐな指は 0°、折り返した指は大きく曲がる", () => {
  const b = bends(hand({ fingers: [1, 0, 1, 0] }));
  assert.ok(b.index < 1 && b.middle > 150 && b.ring < 1 && b.pinky > 150);
});

test("手の形を見分ける", () => {
  assert.equal(classify(hand()), "open");
  assert.equal(classify(hand({ fingers: [0, 0, 0, 0] })), "fist");
  assert.equal(classify(hand({ fingers: [1, 0, 0, 0] })), "point");
  assert.equal(classify(hand({ fingers: [1, 1, 1, 1], pinch: true })), "pinch");
});

test("同じ形が続いたときだけ確定する", () => {
  const f = new GestureFilter(250);
  assert.equal(f.update("open", 0), "none");
  assert.equal(f.update("fist", 100), "none");
  assert.equal(f.update("fist", 300), "none");
  assert.equal(f.update("fist", 360), "fist");
});
