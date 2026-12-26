// モデルのノードの木から、分解して選べる単位（モジュール → その中のパーツ）の木を作る。
// three.js の Object3D でも、同じ形の素のオブジェクトでも動く（テストのため）。

// 自分の形と子のノードを両方持つノードは、自分の形だけを「本体」として別にしておく。
// そうしないと、本体を動かすと子まで一緒に動き、子だけを広げることもできない。
export function splitBodies(root, isNode, makeGroup) {
  const nodes = [];
  walk(root, (o) => { if (isNode(o)) nodes.push(o); });
  const nodeSet = new Set(nodes);
  const bodies = new Set();
  for (const o of nodes) {
    const kids = o.children.filter((c) => nodeSet.has(c));
    if (!kids.length) continue;
    if (o.isMesh) {
      // ノード自身が形のとき：同じ置き方のグループを代わりに置き、形はその中へ入れる
      const g = makeGroup(o.name);
      copyTransform(o, g);
      const parent = o.parent;
      parent.children[parent.children.indexOf(o)] = g;
      g.parent = parent;
      for (const c of [...o.children]) moveTo(c, g);
      resetTransform(o);
      o.name = `${g.name}__body`;
      moveTo(o, g);
      nodeSet.delete(o);
      nodeSet.add(g);
      bodies.add(o);
    } else {
      const own = o.children.filter((c) => !nodeSet.has(c));
      if (!own.some(hasMesh)) continue;
      const b = makeGroup(`${o.name}__body`);
      for (const c of own) moveTo(c, b);
      moveTo(b, o);
      bodies.add(b);
    }
  }
  return { nodeSet, bodies };
}

// 中身のないノード（関節や置き場所だけのもの）は飛ばして、その子を一段上に並べる
export function buildTree(root, nodeSet, bodies) {
  const make = (obj, parent, kind) => ({ obj, name: obj.name, parent, kind, children: [] });
  const top = make(root, null, "root");
  const fill = (item, obj) => {
    for (const c of obj.children) {
      if (bodies.has(c)) { item.children.push(make(c, item, "body")); continue; }
      if (!nodeSet.has(c)) continue;
      const hasBody = c.children.some((k) => bodies.has(k));
      const hasNodes = c.children.some((k) => nodeSet.has(k));
      if (!hasNodes) {
        if (hasMesh(c)) item.children.push(make(c, item, "part"));
        continue;
      }
      if (!hasBody) { fill(item, c); continue; }
      const it = make(c, item, "group");
      fill(it, c);
      item.children.push(it);
    }
  };
  fill(top, root);
  return top;
}

export function* items(tree) {
  yield tree;
  for (const c of tree.children) yield* items(c);
}

function walk(o, fn) { fn(o); for (const c of o.children) walk(c, fn); }
function hasMesh(o) { let f = false; walk(o, (x) => { if (x.isMesh) f = true; }); return f; }
function moveTo(c, p) {
  const old = c.parent;
  if (old) { const i = old.children.indexOf(c); if (i >= 0) old.children.splice(i, 1); }
  p.children.push(c);
  c.parent = p;
}
function copyTransform(a, b) {
  if (a.position?.clone) { b.position.copy(a.position); b.quaternion.copy(a.quaternion); b.scale.copy(a.scale); }
}
function resetTransform(o) {
  if (o.position?.set) { o.position.set(0, 0, 0); o.quaternion.identity(); o.scale.set(1, 1, 1); }
}
