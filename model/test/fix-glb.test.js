import { test } from "node:test";
import assert from "node:assert/strict";
import { fixGlb, parseGlb, writeGlb, webpHasAlpha, ROOT_NAME, INCH_M } from "../fix-glb.mjs";

const riff = (fourcc, body) => {
  const b = new Uint8Array(20 + body.length);
  b.set([..."RIFF"].map((c) => c.charCodeAt(0)), 0);
  b.set([..."WEBP"].map((c) => c.charCodeAt(0)), 8);
  b.set([...fourcc].map((c) => c.charCodeAt(0)), 12);
  b.set(body, 20);
  return b;
};
const WEBP_OPAQUE = riff("VP8 ", new Uint8Array(8));
const WEBP_ALPHA = riff("VP8X", Uint8Array.of(0x10, 0, 0, 0, 0, 0, 0, 0));

// 元のモデルと同じ作り：根の拡大率が負、テクスチャは PNG と WebP の 2 つを持つ。
function sample() {
  const parts = [Uint8Array.of(1, 2, 3, 4, 5), new Uint8Array(64).fill(9), WEBP_OPAQUE, new Uint8Array(64).fill(8), WEBP_ALPHA];
  const views = [];
  let off = 0;
  const bin = new Uint8Array(200);
  for (const p of parts) { off = (off + 3) & ~3; bin.set(p, off); views.push({ buffer: 0, byteOffset: off, byteLength: p.length }); off += p.length; }
  const json = {
    asset: { version: "2.0" },
    extensionsUsed: ["KHR_draco_mesh_compression", "EXT_texture_webp"],
    extensionsRequired: ["KHR_draco_mesh_compression"],
    scenes: [{ nodes: [0] }],
    nodes: [{ name: ROOT_NAME, scale: [-0.5, -0.5, -0.5], children: [1] }, { name: "PORT_ALPHA_ROT", mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0, extensions: { KHR_draco_mesh_compression: { bufferView: 0, attributes: { POSITION: 0 } } } }] }],
    accessors: [{ componentType: 5126, count: 1, type: "VEC3" }],
    materials: [
      { alphaMode: "BLEND", pbrMetallicRoughness: { baseColorTexture: { index: 0 } } },
      { alphaMode: "BLEND", pbrMetallicRoughness: { baseColorTexture: { index: 1 } } },
    ],
    textures: [
      { source: 0, extensions: { EXT_texture_webp: { source: 1 } } },
      { source: 2, extensions: { EXT_texture_webp: { source: 3 } } },
    ],
    images: [
      { bufferView: 1, mimeType: "image/png" }, { bufferView: 2, mimeType: "image/webp" },
      { bufferView: 3, mimeType: "image/png" }, { bufferView: 4, mimeType: "image/webp" },
    ],
    bufferViews: views,
    buffers: [{ byteLength: bin.length }],
  };
  return writeGlb({ json, bin });
}

test("glb を書いて読むと元に戻る", () => {
  const { json, bin } = parseGlb(sample());
  const again = parseGlb(writeGlb({ json, bin }));
  assert.deepEqual(again.json, json);
  assert.deepEqual(again.bin, bin);
});

test("根が鏡像でない回転とメートルになる", () => {
  const { json } = parseGlb(fixGlb(sample()).out);
  assert.deepEqual(json.nodes[0].rotation, [1, 0, 0, 0]);
  assert.deepEqual(json.nodes[0].scale, [INCH_M, INCH_M, INCH_M]);
  assert.equal(json.nodes[1].name, "PORT_ALPHA_ROT");
});

test("PNG の予備が消え、WebP と形のデータは中身ごと残る", () => {
  const { out, report } = fixGlb(sample());
  const { json, bin } = parseGlb(out);
  assert.equal(report.images, 2);
  assert.equal(json.images.length, 2);
  assert.ok(json.images.every((i) => i.mimeType === "image/webp"));
  assert.ok(json.textures.every((t) => t.source === undefined));
  assert.deepEqual(json.textures.map((t) => t.extensions.EXT_texture_webp.source), [0, 1]);
  assert.ok(json.extensionsRequired.includes("EXT_texture_webp"));
  const view = (i) => { const v = json.bufferViews[i]; assert.equal(v.byteOffset % 4, 0); return bin.subarray(v.byteOffset, v.byteOffset + v.byteLength); };
  assert.deepEqual(view(json.meshes[0].primitives[0].extensions.KHR_draco_mesh_compression.bufferView), Uint8Array.of(1, 2, 3, 4, 5));
  assert.deepEqual(view(json.images[0].bufferView), WEBP_OPAQUE);
  assert.deepEqual(view(json.images[1].bufferView), WEBP_ALPHA);
  assert.ok(bin.length < 200);
});

test("透明のない画像の材質だけ不透明になる", () => {
  const { json } = parseGlb(fixGlb(sample()).out);
  assert.equal(json.materials[0].alphaMode, undefined);
  assert.equal(json.materials[1].alphaMode, "BLEND");
});

test("WebP の透明の見分け（分からないものは透明あり扱い）", () => {
  assert.equal(webpHasAlpha(WEBP_OPAQUE), false);
  assert.equal(webpHasAlpha(WEBP_ALPHA), true);
  assert.equal(webpHasAlpha(riff("VP8L", Uint8Array.of(0x2f, 0, 0, 0, 0x00))), false);
  assert.equal(webpHasAlpha(riff("VP8L", Uint8Array.of(0x2f, 0, 0, 0, 0x10))), true);
  assert.equal(webpHasAlpha(new Uint8Array(4)), true);
});

test("根の形が想定と違えば止まる", () => {
  const { json, bin } = parseGlb(sample());
  json.nodes[0].scale = [1, 1, 1];
  assert.throws(() => fixGlb(writeGlb({ json, bin })), /想定と違う/);
});
