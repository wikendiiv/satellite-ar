import { test } from "node:test";
import assert from "node:assert/strict";
import { MODEL_JOINTS, modelAngleDeg, attitudeToDisplay, rotate } from "../src/iss/model-joints.js";
import { yprDeg } from "../src/iss/attitude.js";
import { JOINT_ITEMS } from "../src/iss/items.js";

const close = (a, b, eps = 1e-9) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < eps, `${a} != ${b}`));
const deg = Math.PI / 180;
const axisQ = (axis, d) => { const s = Math.sin(d * deg / 2); return [Math.cos(d * deg / 2), ...axis.map((c) => c * s)]; };

test("テレメトリの関節がすべてモデルにある", () => {
  for (const j of JOINT_ITEMS) assert.ok(MODEL_JOINTS[j.key], j.key);
});

test("SARJ は 180° でモデルの初期の形、左右で同じ向きに回る", () => {
  assert.equal(modelAngleDeg("sarjStbd", 180), 0);
  assert.equal(modelAngleDeg("sarjPort", 180), 0);
  // 右舷 = 360 − 左舷 のとき、部品の回転は左右で逆（部品の軸が左右で逆向きなので、見た目は同じ向きに回る）
  assert.equal(modelAngleDeg("sarjStbd", 200), -20);
  assert.equal(modelAngleDeg("sarjPort", 160), 20);
});

test("角度は −180〜180 にそろえる", () => {
  assert.equal(modelAngleDeg("sarjStbd", 0), -180);
  assert.equal(modelAngleDeg("sarjStbd", 359), -179);
  assert.equal(modelAngleDeg("sarjStbd", 1), 179);
});

test("グループごとに向きと 0° を上書きできる", () => {
  assert.ok(Math.abs(modelAngleDeg("bga2A", 37.85, { bga: { sign: 1, zeroDeg: 90 } }) + 52.15) < 1e-9);
  assert.equal(modelAngleDeg("bga2A", 180, { sarj: { zeroDeg: 0 } }), 0);
});

test("姿勢が単位四元数なら、画面でも回さない", () => {
  close(attitudeToDisplay([1, 0, 0, 0]), [1, 0, 0, 0]);
});

test("yaw が正なら機首は右舷（画面 +Z）へ、pitch が正なら上（画面 +Y）へ", () => {
  const yaw = axisQ([0, 0, 1], 10);
  assert.ok(Math.abs(yprDeg(yaw).yaw - 10) < 1e-9);
  close(rotate(attitudeToDisplay(yaw), [1, 0, 0]), [Math.cos(10 * deg), 0, Math.sin(10 * deg)]);
  const pitch = axisQ([0, 1, 0], 10);
  assert.ok(Math.abs(yprDeg(pitch).pitch - 10) < 1e-9);
  close(rotate(attitudeToDisplay(pitch), [1, 0, 0]), [Math.cos(10 * deg), Math.sin(10 * deg), 0]);
});

test("roll が正なら右舷が下がる（画面 −Y へ）", () => {
  const roll = axisQ([1, 0, 0], 10);
  assert.ok(Math.abs(yprDeg(roll).roll - 10) < 1e-9);
  close(rotate(attitudeToDisplay(roll), [0, 0, 1]), [0, -Math.sin(10 * deg), Math.cos(10 * deg)]);
});
