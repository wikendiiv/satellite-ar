import { test } from "node:test";
import assert from "node:assert/strict";
import { nearestToward } from "../src/input/nearest.js";

test("押した向きにある、いちばん近いものを選ぶ", () => {
  const c = [{ id: "右", x: 100, y: 5 }, { id: "右の奥", x: 200, y: 0 }, { id: "右下", x: 60, y: 90 }, { id: "左", x: -50, y: 0 }];
  assert.equal(nearestToward({ x: 0, y: 0 }, c, 1, 0).id, "右");
  assert.equal(nearestToward({ x: 0, y: 0 }, c, -1, 0).id, "左");
  assert.equal(nearestToward({ x: 0, y: 0 }, c, 0, 1).id, "右下");
  assert.equal(nearestToward({ x: 0, y: 0 }, c, 0, -1), null);
});
