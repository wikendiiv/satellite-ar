import { test } from "node:test";
import assert from "node:assert/strict";
import { ListModel, windowStart } from "../src/explode/list.js";
import { wrap, clip } from "../src/ar/text.js";

function fake() {
  const mk = (name, parent, year = 2000, kind = "part") => ({ name, parent, kind, children: [], card: { label: name, year } });
  const tree = mk("ISS", null), a = mk("A", tree, 2008), b = mk("B", tree, 1998), a1 = mk("a1", a);
  tree.children = [a, b]; a.children = [a1];
  const g = { ...mk("G", tree, null, "func"), children: [a, b] };
  a.group = b.group = g;
  const core = { tree, groups: [g], S: { variant: "A" }, up(it) { return this.S.variant === "A" && it.group ? it.group : it.parent; } };
  return { core, tree, a, b, a1, g };
}
const names = (l) => l.rows().map((r) => "·".repeat(r.depth) + r.it.name).join(" ");

test("リスト：開く・閉じる・親へ戻る", () => {
  const { core, a1, g, tree } = fake(), l = new ListModel(core);
  assert.equal(names(l), "ISS ·G");
  l.go(a1);
  assert.equal(names(l), "ISS ·G ··B ··A ···a1");
  assert.equal(l.left().name, "A");
  l.left(); assert.equal(names(l), "ISS ·G ··B ··A");
  assert.equal(l.left(), g);
  l.left(); assert.equal(names(l), "ISS ·G");
  l.right(); assert.equal(l.right().name, "B");
  assert.equal(l.move(99).name, "A");
  assert.equal(l.move(-99), tree);
  core.S.variant = "C";
  assert.equal(names(l), "ISS ·B ·A");
});

test("長いリストは、いまの行を真ん中に切り出す", () => {
  assert.equal(windowStart(100, 50, 20), 40);
  assert.equal(windowStart(100, 3, 20), 0);
  assert.equal(windowStart(100, 99, 20), 80);
  assert.equal(windowStart(5, 4, 20), 0);
});

test("折り返し：句読点を行の頭に置かず、数字の途中で切らない", () => {
  const w = (s) => [...s].length;
  assert.deepEqual(wrap("あいうえお。かきく", 5, w), ["あいうえ", "お。かきく"]);
  assert.deepEqual(wrap("質量は 12,572 kg", 7, w), ["質量は", "12,572", "kg"]);
  assert.deepEqual(wrap("これは「試験」だ", 4, w), ["これは", "「試験」", "だ"]);
  assert.equal(clip("あいうえおか", 4, w), "あいう…");
});
