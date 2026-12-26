import { test } from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { Cursor, toView } from "../src/ar/cursor.js";

const head = () => ({ position: new THREE.Vector3(0.1, 0.2, 0.3), quaternion: new THREE.Quaternion() });

test("ポインタは、少し頭を動かしても部屋の同じ場所に残る", () => {
  const c = new Cursor(), h = head();
  c.update(h, 1.5, 0.1, 0.05, 0.4, 0.25);
  const p = c.p.clone();
  h.quaternion.setFromEuler(new THREE.Euler(0.02, 0.05, 0));
  assert.equal(c.update(h, 1.5, 0, 0, 0.4, 0.25), false);
  assert.ok(c.p.equals(p));
});

test("視野から出そうになったら縁で止まり、後ろに回ったら正面に戻る", () => {
  const c = new Cursor(), h = head();
  h.quaternion.setFromEuler(new THREE.Euler(0, 0.9, 0));
  assert.equal(c.update(h, 1.5, 0, 0, 0.4, 0.25), true);
  const s = toView(c.p, h);
  assert.ok(s.front && Math.abs(s.x - 0.4) < 1e-6);
  h.quaternion.setFromEuler(new THREE.Euler(0, Math.PI, 0));
  c.update(h, 1.5, 0, 0, 0.4, 0.25);
  const b = toView(c.p, h);
  assert.ok(b.front && Math.abs(b.x) <= 0.4);
});
