import { test } from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { splitBodies, buildTree, items } from "../src/explode/hierarchy.js";
import { partLabel, cardFor, CATALOG } from "../src/explode/catalog.js";
import { spreadRadial } from "../src/explode/layouts.js";

const node = (name, mesh = false) => Object.assign(mesh ? new THREE.Mesh() : new THREE.Group(), { name });

function sample() {
  // root ─ SSREF ─┬ JOINT（中身なし）─ P4（形あり）─ P4_Details（形あり）
  //               └ Node1（グループ）─ 形（ノードでない）, Node1_Details_Handrails（形あり）
  const root = node("Scene"), ssref = node("SSREF"), joint = node("JOINT"), p4 = node("P4", true), p4d = node("P4_Details", true);
  const n1 = node("Node1"), prim = new THREE.Mesh(), hr = node("Node1_Details_Handrails", true), empty = node("Empty");
  root.add(ssref); ssref.add(joint, n1, empty); joint.add(p4); p4.add(p4d); n1.add(prim, hr);
  const nodes = new Set([ssref, joint, p4, p4d, n1, hr, empty]);
  return { root, isNode: (o) => nodes.has(o) };
}

test("本体を分け、中身のないノードは飛ばす", () => {
  const { root, isNode } = sample();
  const { nodeSet, bodies } = splitBodies(root, isNode, (name) => Object.assign(new THREE.Group(), { name }));
  const tree = buildTree(root, nodeSet, bodies);
  assert.deepEqual(tree.children.map((c) => c.name), ["P4", "Node1"]);
  const p4 = tree.children[0];
  assert.equal(p4.kind, "group");
  assert.deepEqual(p4.children.map((c) => [c.name, c.kind]), [["P4_Details", "part"], ["P4__body", "body"]]);
  assert.deepEqual(tree.children[1].children.map((c) => c.kind).sort(), ["body", "part"]);
  assert.equal([...items(tree)].length, 7);
});

test("形を本体に分けても、世界での位置は変わらない", () => {
  const { root, isNode } = sample();
  const p4 = root.getObjectByName("P4");
  p4.position.set(3, 0, 0); p4.children[0].position.set(0, 2, 0);
  root.updateMatrixWorld(true);
  const before = p4.children[0].getWorldPosition(new THREE.Vector3());
  splitBodies(root, isNode, (name) => Object.assign(new THREE.Group(), { name }));
  root.updateMatrixWorld(true);
  const after = root.getObjectByName("P4_Details").getWorldPosition(new THREE.Vector3());
  assert.ok(after.distanceTo(before) < 1e-9);
  assert.ok(root.getObjectByName("P4__body").getWorldPosition(new THREE.Vector3()).distanceTo(new THREE.Vector3(3, 0, 0)) < 1e-9);
});

test("パーツ名を読みやすくする", () => {
  assert.equal(partLabel("Node1_Details_Handrails", "Node1"), "手すり");
  assert.equal(partLabel("Cupola_Shutter3", "Cupola"), "窓のシャッター 3");
  assert.equal(partLabel("Node1__body", "Node1"), "本体");
  assert.equal(cardFor({ name: "JEM_PM", kind: "group" }).year, 2008);
});

test("広げると外へ離れ、本体は動かない", () => {
  const P = { c: new THREE.Vector3(), r: 10 };
  const kids = [{ c: new THREE.Vector3(5, 0, 0), r: 1 }, { c: new THREE.Vector3(), r: 8, kind: "body" }];
  const [a, b] = spreadRadial(P, kids);
  assert.ok(a.t.x > 5 && Math.abs(a.t.y) < 1e-9);
  assert.ok(b.t.length() < 1e-9);
});

test("カードは、出典と必要な項目がそろっている", () => {
  for (const [name, c] of Object.entries(CATALOG)) {
    for (const k of ["ja", "en", "role", "why", "how"]) assert.ok(c[k]?.length > 1, `${name}.${k}`);
    assert.ok(c.sources?.length && c.sources.every((u) => u.startsWith("https://")), `${name}.sources`);
    assert.ok(c.year === null || (c.year >= 1998 && c.year <= 2026), `${name}.year`);
  }
});

test("本体と細部は、親と同じ説明を使い、名前だけ分ける", () => {
  const parent = { name: "Node1", kind: "group", parent: { name: "Scene" } };
  const body = cardFor({ name: "Node1__body", kind: "body", parent });
  assert.equal(body.label, "本体");
  assert.equal(body.role, CATALOG.Node1.role);
});

test("機能のまとまりは、45 個のモジュールをもれも重なりもなく分ける", async () => {
  const { GROUPS, buildGroups } = await import("../src/explode/groups.js");
  const names = GROUPS.flatMap((g) => g.names);
  assert.equal(names.length, 45);
  assert.equal(new Set(names).size, 45);
  for (const n of names) assert.ok(CATALOG[n], n);
  for (const g of GROUPS) assert.ok(g.role && g.how && g.en, g.id);
  // 分け方にない部品が増えても、リストから消えない
  const tree = { children: [...names, "New_Module"].map((name) => ({ name, meshes: [] })) };
  const out = buildGroups(tree);
  assert.deepEqual(out.at(-1).children.map((c) => c.name), ["New_Module"]);
  assert.ok(tree.children.every((c) => c.group));
});
