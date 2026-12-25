import test from "node:test";
import assert from "node:assert/strict";
import { ORBIT_S, SARJ_DEG_PER_S, defaultBgaDeg, sarjDeg } from "../src/iss/approx.js";

const close = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) < tol, `${a} と ${b}`);
const T = Date.UTC(2026, 11, 25, 12);

test("SARJ は 92.9 分で 1 周して元の角度に戻る", () => {
  close(sarjDeg("port", T + ORBIT_S * 1000, { value: 100, t: T }), 100);
  close(sarjDeg("stbd", T + ORBIT_S * 1000, { value: 100, t: T }), 100);
});

test("最後の実データから、左舷は減り、右舷は増える", () => {
  close(sarjDeg("port", T + 10000, { value: 100, t: T }), 100 - 10 * SARJ_DEG_PER_S);
  close(sarjDeg("stbd", T + 10000, { value: 100, t: T }), 100 + 10 * SARJ_DEG_PER_S);
  close(sarjDeg("port", T + 10000, { value: 0.1, t: T }), 360 + 0.1 - 10 * SARJ_DEG_PER_S);
});

test("実データがないときは、右舷 = 360 − 左舷（録画と同じ関係）", () => {
  for (const t of [T, T + 1234567, T + 98765432]) {
    const s = (sarjDeg("port", t) + sarjDeg("stbd", t)) % 360;
    assert.ok(Math.min(s, 360 - s) < 1e-6, `和 ${s}`);
  }
});

test("BGA の初期値は録画の時間平均と同じ対称な形", () => {
  const want = { bga2A: 37.85, bga4B: 37.85, bga4A: 322.15, bga2B: 322.15, bga1A: 142.15, bga3B: 142.15, bga3A: 217.85, bga1B: 217.85 };
  for (const [k, v] of Object.entries(want)) close(defaultBgaDeg(k), v);
});
