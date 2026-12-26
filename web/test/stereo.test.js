import { test } from "node:test";
import assert from "node:assert/strict";
import { verticalFov } from "../src/stereo.js";

test("対角 52° を 16:10 の縦の視野に直すと約 29°", () => {
  const v = verticalFov(52, 1.6);
  assert.ok(Math.abs(v - 28.96) < 0.05, String(v));
});

test("正方形なら対角の視野は縦の視野より広い", () => {
  assert.ok(verticalFov(90, 1) < 90);
});
