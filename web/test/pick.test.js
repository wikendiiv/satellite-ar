import { test } from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { Picker } from "../src/explode/pick.js";

test("手前の部品を、three.js と同じ距離で見つける", () => {
  const meshes = [];
  for (let i = 0; i < 12; i++) {
    const m = new THREE.Mesh(new THREE.TorusKnotGeometry(1, 0.35, 60, 10), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
    m.position.set((i % 4) * 2 - 3, Math.floor(i / 4) * 2 - 2, -i * 0.7);
    m.rotation.set(i, i * 2, i * 3);
    // 鏡に映した部品と、縦横で大きさの違う部品も混ぜる
    m.scale.set(i % 3 ? 1 : -1, 1 + i * 0.05, 0.8);
    m.updateMatrixWorld(true);
    meshes.push(m);
  }
  const picker = new Picker(meshes), rc = new THREE.Raycaster();
  let hits = 0;
  for (let i = 0; i < 300; i++) {
    const to = new THREE.Vector3(Math.sin(i * 1.7) * 4, Math.cos(i * 2.3) * 3, -4);
    rc.set(new THREE.Vector3(0.3, 0.2, 10), to.sub(new THREE.Vector3(0.3, 0.2, 10)).normalize());
    const want = rc.intersectObjects(meshes, false)[0], got = picker.pick(rc.ray, () => true);
    assert.equal(got?.mesh, want?.object, `光線 ${i}`);
    if (want) { hits++; assert.ok(Math.abs(got.t - want.distance) < 1e-4); }
  }
  assert.ok(hits > 50 && hits < 300);
  assert.equal(picker.warm(1000), 0);
});
