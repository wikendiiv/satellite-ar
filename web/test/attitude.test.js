import test from "node:test";
import assert from "node:assert/strict";
import { yprDeg } from "../src/iss/attitude.js";

const rad = (d) => (d * Math.PI) / 180;
const qmul = ([a0, a1, a2, a3], [b0, b1, b2, b3]) => [
  a0 * b0 - a1 * b1 - a2 * b2 - a3 * b3,
  a0 * b1 + a1 * b0 + a2 * b3 - a3 * b2,
  a0 * b2 - a1 * b3 + a2 * b0 + a3 * b1,
  a0 * b3 + a1 * b2 - a2 * b1 + a3 * b0,
];
// i: 1 = x（roll）、2 = y（pitch）、3 = z（yaw）
const axis = (i, deg) => { const q = [Math.cos(rad(deg) / 2), 0, 0, 0]; q[i] = Math.sin(rad(deg) / 2); return q; };
const same = (r, yaw, pitch, roll) => {
  for (const [k, v] of Object.entries({ yaw, pitch, roll })) assert.ok(Math.abs(r[k] - v) < 1e-9, `${k}: ${r[k]} と ${v}`);
};

test("回転なしは 0, 0, 0", () => same(yprDeg([1, 0, 0, 0]), 0, 0, 0));

test("1 軸だけの回転", () => {
  same(yprDeg(axis(3, 30)), 30, 0, 0);
  same(yprDeg(axis(2, -5)), 0, -5, 0);
  same(yprDeg(axis(1, 0.7)), 0, 0, 0.7);
});

test("3-2-1 の順に組んだ回転を、同じ角度に戻す", () => {
  same(yprDeg(qmul(qmul(axis(3, -3), axis(2, -5)), axis(1, 0.7))), -3, -5, 0.7);
  same(yprDeg(qmul(qmul(axis(3, 178), axis(2, 12)), axis(1, -40))), 178, 12, -40);
});

test("長さが 1 からずれていても同じ角度", () => {
  const q = qmul(qmul(axis(3, -3), axis(2, -5)), axis(1, 0.7)).map((c) => c * 1.002);
  same(yprDeg(q), -3, -5, 0.7);
});
