import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { IssOrbit, loadGp, GP_REFRESH_MS } from "../src/sky/orbit.js";
import { azElToWorld, eciDirToWorld, issModelMatrix, northOffsetRad } from "../src/sky/frames.js";

const GP = JSON.parse(readFileSync(new URL("./fixtures/iss-gp.json", import.meta.url)))[0];
const TOKYO = { latDeg: 35.681, lonDeg: 139.767, heightM: 40 };
const close = (a, b, eps = 1e-6) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < eps, `${a} != ${b}`));
const apply = (M, v) => M.map((r) => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]);

test("方位角と高度の向き：北は −Z、東は +X、天頂は +Y", () => {
  close(azElToWorld(0, 0), [0, 0, -1]);
  close(azElToWorld(90, 0), [1, 0, 0]);
  close(azElToWorld(0, 90), [0, 1, 0]);
});

test("SGP4 の方向と、自前の座標変換が同じ向きを指す", () => {
  const orbit = new IssOrbit(GP, TOKYO);
  for (let h = 0; h < 6; h++) {
    const p = orbit.at(new Date(orbit.epochMs() + h * 3600e3));
    const obs = orbit.obsEcf;
    // 観測点から ISS への向き（ECI）を世界に直したものが、方位角・高度の向きと一致する
    const gm = p.gmst, c = Math.cos(gm), s = Math.sin(gm);
    const obsEci = [obs.x * c - obs.y * s, obs.x * s + obs.y * c, obs.z];
    const d = [p.eci.x - obsEci[0], p.eci.y - obsEci[1], p.eci.z - obsEci[2]];
    const n = Math.hypot(...d);
    close(eciDirToWorld(d.map((v) => v / n), gm, orbit.obsGeo), azElToWorld(p.azDeg, p.elDeg), 1e-3);
    assert.ok(Math.abs(n - p.rangeKm) < 1);
  }
});

test("姿勢が LVLH どおりなら、機首は進行方向、モデルの天頂は地球の外を向く", () => {
  const orbit = new IssOrbit(GP, TOKYO);
  const p = orbit.at(new Date(orbit.epochMs() + 3600e3));
  const M = issModelMatrix(p.eci, p.velEci, p.gmst, orbit.obsGeo);
  const v = [p.velEci.x, p.velEci.y, p.velEci.z], r = [p.eci.x, p.eci.y, p.eci.z];
  const vn = v.map((c) => c / Math.hypot(...v)), rn = r.map((c) => c / Math.hypot(...r));
  const nose = apply(M, [1, 0, 0]), up = apply(M, [0, 1, 0]);
  // 円軌道に近いので、速度と機首はほぼ同じ（0.1° 以内）
  assert.ok(nose.reduce((s, c, i) => s + c * eciDirToWorld(vn, p.gmst, orbit.obsGeo)[i], 0) > Math.cos(0.1 * Math.PI / 180));
  close(up, eciDirToWorld(rn, p.gmst, orbit.obsGeo), 1e-9);
});

test("通過を見つける：最高点は地平線より上、出入りの高度は 0° 近く", () => {
  const orbit = new IssOrbit(GP, TOKYO);
  const ps = orbit.passes(new Date(orbit.epochMs()), 24);
  assert.ok(ps.length >= 2, `通過 ${ps.length} 回`);
  for (const p of ps) {
    assert.ok(p.top.elDeg >= 10);
    assert.ok(Math.abs(orbit.at(p.rise).elDeg) < 0.1 && Math.abs(orbit.at(p.set).elDeg) < 0.1);
    assert.ok(p.set - p.rise < 12 * 60e3);
  }
});

test("北合わせ：北を向いて押せば、その向きが −Z になる", () => {
  for (const yawDeg of [0, 37, -120, 179]) {
    const h = (yawDeg * Math.PI) / 360;
    const q = [0, Math.sin(h), 0, Math.cos(h)]; // Y まわりに yaw（左回り）
    const off = northOffsetRad(q);
    // 頭の前 (−sin yaw, 0, −cos yaw) を Y まわりに off 回すと (0, 0, −1)
    const fx = -Math.sin((yawDeg * Math.PI) / 180), fz = -Math.cos((yawDeg * Math.PI) / 180);
    const rx = fx * Math.cos(off) + fz * Math.sin(off), rz = -fx * Math.sin(off) + fz * Math.cos(off);
    close([rx, rz], [0, -1], 1e-9);
  }
});

test("軌道要素は 6 時間は手元の値を使い、つながらなければ古い値で動く", async () => {
  const store = new Map();
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  let calls = 0;
  const ok = async () => { calls++; return { ok: true, json: async () => [GP] }; };
  const ng = async () => { calls++; throw new Error("offline"); };
  assert.equal((await loadGp({ fetchFn: ok, storage, nowMs: 0 })).from, "network");
  assert.equal((await loadGp({ fetchFn: ok, storage, nowMs: GP_REFRESH_MS - 1 })).from, "cache");
  assert.equal(calls, 1);
  assert.equal((await loadGp({ fetchFn: ng, storage, nowMs: GP_REFRESH_MS + 1 })).from, "stale-cache");
});
