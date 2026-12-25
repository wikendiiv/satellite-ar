import test from "node:test";
import assert from "node:assert/strict";
import { applyUpdate, attitude, createState, current, joints, signal } from "../src/iss/telemetry-state.js";
import { DEFAULT_TRRJ_DEG, SARJ_DEG_PER_S, sarjDeg } from "../src/iss/approx.js";
import { msToIssHours } from "../src/iss/iss-time.js";

const T0 = Date.UTC(2026, 11, 25, 12);
const close = (a, b, tol = 1) => assert.ok(Math.abs(a - b) < tol, `${a} と ${b}`);
const upd = (id, value, tMs, extra = {}) => ({
  id, value: String(value), timeStamp: String(msToIssHours(tMs)), statusClass: "24", receivedMs: tMs + 1500, snapshot: false, ...extra,
});

test("信号: まだ来ていない・通信中・止まっている・切れている", () => {
  const s = createState();
  assert.equal(signal(s, T0).state, "unknown");
  applyUpdate(s, upd("TIME_000001", 0, T0));
  assert.equal(signal(s, T0 + 2000).state, "aos");
  assert.equal(signal(s, T0 + 6000).state, "stale");
  applyUpdate(s, upd("TIME_000001", 0, T0 + 7000, { statusClass: "0" }));
  assert.equal(signal(s, T0 + 7500).state, "los");
});

test("姿勢は 4 成分がそろってから出る", () => {
  const s = createState();
  const q = [0.9990, -0.0060, -0.0436, 0.0001];
  ["USLAB000018", "USLAB000019", "USLAB000020"].forEach((id, i) => applyUpdate(s, upd(id, q[i], T0)));
  assert.equal(attitude(s), null);
  applyUpdate(s, upd("USLAB000021", q[3], T0 + 500));
  const a = attitude(s);
  assert.deepEqual(a.q, q);
  close(a.t, T0 + 500);
  assert.ok(Math.abs(a.pitch + 5) < 0.1, `pitch ${a.pitch}`);
});

test("購読前の値は、間隔と遅れの集計に入れない", () => {
  const s = createState();
  applyUpdate(s, upd("S0000004", 10, T0 - 60000, { snapshot: true, receivedMs: T0 }));
  applyUpdate(s, upd("S0000004", 11, T0));
  applyUpdate(s, upd("S0000004", 12, T0 + 1000));
  const it = s.items.get("S0000004");
  assert.equal(it.count, 3);
  assert.equal(it.live.n, 2);
  assert.equal(it.live.nDt, 1);
  close(it.live.sumDt, 1000);
  close(it.live.sumDelay / it.live.n, 1500);
  assert.equal(joints(s).find((j) => j.key === "sarjPort").item.value, 12);
});

test("数でない値は null にする", () => {
  const s = createState();
  assert.equal(applyUpdate(s, upd("S0000001", "", T0)).value, null);
  assert.equal(applyUpdate(s, upd("S0000001", "abc", T0)).value, null);
});

test("何も届いていなければ、すべて近似の初期値", () => {
  const c = current(createState(), T0);
  assert.equal(c.source, "approx");
  assert.equal(c.attitude.source, "default");
  assert.deepEqual(c.attitude.q, [1, 0, 0, 0]);
  close(c.attitude.yaw, 0, 1e-9);
  assert.ok(Object.values(c.joints).every((j) => j.source === "default"));
  close(c.joints.sarjPort.angle, sarjDeg("port", T0), 1e-9);
  close(c.joints.trrjStbd.angle, DEFAULT_TRRJ_DEG, 1e-9);
});

function liveState() {
  const s = createState();
  applyUpdate(s, upd("TIME_000001", 0, T0));
  ["USLAB000018", "USLAB000019", "USLAB000020", "USLAB000021"].forEach((id, i) => applyUpdate(s, upd(id, [0.999, 0, -0.0436, 0][i], T0)));
  applyUpdate(s, upd("S0000004", 100, T0));
  applyUpdate(s, upd("P4000007", 40, T0));
  return s;
}

test("通信中は、届いた項目は実データを使う", () => {
  const c = current(liveState(), T0 + 1000);
  assert.equal(c.source, "live");
  assert.equal(c.attitude.source, "live");
  assert.equal(c.joints.sarjPort.source, "live");
  assert.equal(c.joints.sarjPort.angle, 100);
  assert.equal(c.joints.bga2A.angle, 40);
  assert.equal(c.joints.bga4A.source, "default");
});

test("通信が切れたら、SARJ は最後の実データから回し、姿勢と BGA は最後の値のまま", () => {
  const s = liveState();
  applyUpdate(s, upd("TIME_000001", 0, T0 + 60000, { statusClass: "0" }));
  const c = current(s, T0 + 60000);
  assert.equal(c.source, "approx");
  assert.equal(c.attitude.source, "hold");
  assert.ok(Math.abs(c.attitude.pitch + 5) < 0.1);
  assert.equal(c.joints.sarjPort.source, "extrapolated");
  close(c.joints.sarjPort.angle, 100 - 60 * SARJ_DEG_PER_S, 1e-6);
  assert.equal(c.joints.bga2A.source, "hold");
  assert.equal(c.joints.bga2A.angle, 40);
});
