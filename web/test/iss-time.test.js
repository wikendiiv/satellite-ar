import test from "node:test";
import assert from "node:assert/strict";
import { issHoursToMs, msToIssHours } from "../src/iss/iss-time.js";

const close = (a, b, tol = 1) => assert.ok(Math.abs(a - b) < tol, `${a} と ${b}`);

test("1 月 1 日 0 時は 24.0 時間", () => {
  close(msToIssHours(Date.UTC(2026, 0, 1)), 24, 1e-9);
  close(issHoursToMs(24, Date.UTC(2026, 0, 1, 0, 5)), Date.UTC(2026, 0, 1));
});

test("12 月 25 日 12 時は 8628 時間", () => {
  const t = Date.UTC(2026, 11, 25, 12);
  close(msToIssHours(t), 8628, 1e-9);
  close(issHoursToMs(8628, t + 2000), t);
});

test("年をまたぐ前後では、受け取った時刻に近い年を選ぶ", () => {
  const dec31 = Date.UTC(2026, 11, 31, 23, 59, 24);
  close(issHoursToMs(msToIssHours(dec31), Date.UTC(2027, 0, 1, 0, 0, 30)), dec31);
  close(issHoursToMs(24.001, Date.UTC(2026, 11, 31, 23, 59, 50)), Date.UTC(2027, 0, 1) + 3600);
});
