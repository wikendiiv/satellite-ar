// NASA の ISS モデル（IGOAL 版）を、このアプリで使える形に直す。
// 追加の道具を入れずに済むよう、glb を直接いじる（形のデータは Draco 圧縮のまま触らない）。
// 使い方: node model/fix-glb.mjs model/source/iss-igoal.glb model/dist/iss.glb

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

const GLB_MAGIC = 0x46546c67;
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;

export const ROOT_NAME = "SSREF_IGOAL";
// 中のデータはインチ。メートルにそろえる。
export const INCH_M = 0.0254;
// 元の根は拡大率が負（-s, -s, -s）で、表示が鏡像になっていた。
// X 軸まわりに 180° 回すと、中の SSREF（前 +X、右舷 -Z、天底 +Y）が、表示で前 +X・天頂 +Y・右舷 +Z になる。
export const ROOT_ROTATION = [1, 0, 0, 0];

export function parseGlb(buf) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (dv.getUint32(0, true) !== GLB_MAGIC) throw new Error("glb ではない");
  if (dv.getUint32(4, true) !== 2) throw new Error("glTF 2.0 ではない");
  let off = 12, json = null, bin = null;
  while (off < buf.byteLength) {
    const len = dv.getUint32(off, true), type = dv.getUint32(off + 4, true);
    const body = buf.subarray(off + 8, off + 8 + len);
    if (type === CHUNK_JSON) json = JSON.parse(new TextDecoder().decode(body));
    else if (type === CHUNK_BIN && !bin) bin = body;
    off += 8 + len;
  }
  if (!json) throw new Error("JSON がない");
  return { json, bin: bin ?? new Uint8Array(0) };
}

const pad4 = (n) => (n + 3) & ~3;

export function writeGlb({ json, bin }) {
  const jsonBytes = new TextEncoder().encode(JSON.stringify(json));
  const jsonLen = pad4(jsonBytes.length), binLen = pad4(bin.length);
  const total = 12 + 8 + jsonLen + (bin.length ? 8 + binLen : 0);
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, GLB_MAGIC, true); dv.setUint32(4, 2, true); dv.setUint32(8, total, true);
  dv.setUint32(12, jsonLen, true); dv.setUint32(16, CHUNK_JSON, true);
  out.set(jsonBytes, 20);
  // JSON の詰め物は空白と決まっている
  out.fill(0x20, 20 + jsonBytes.length, 20 + jsonLen);
  if (bin.length) {
    const o = 20 + jsonLen;
    dv.setUint32(o, binLen, true); dv.setUint32(o + 4, CHUNK_BIN, true);
    out.set(bin, o + 8);
  }
  return out;
}

// WebP に透明があるか。ないと分かるものだけ false（迷ったら true）。
export function webpHasAlpha(bytes) {
  const s = (o, n) => String.fromCharCode(...bytes.subarray(o, o + n));
  if (bytes.length < 21 || s(0, 4) !== "RIFF" || s(8, 4) !== "WEBP") return true;
  const fourcc = s(12, 4);
  if (fourcc === "VP8 ") return false;
  if (fourcc === "VP8X") return (bytes[20] & 0x10) !== 0;
  if (fourcc === "VP8L" && bytes.length >= 25) return (bytes[24] & 0x10) !== 0;
  return true;
}

function remapKey(obj, key, map) {
  if (Array.isArray(obj)) { for (const v of obj) remapKey(v, key, map); return; }
  if (!obj || typeof obj !== "object") return;
  for (const [k, v] of Object.entries(obj)) {
    if (k === key && typeof v === "number") {
      if (!map.has(v)) throw new Error(`消した ${key} ${v} がまだ使われている`);
      obj[k] = map.get(v);
    } else remapKey(v, key, map);
  }
}

// PNG の予備を消す。どのテクスチャにも WebP 版があるので、見た目は変わらない。
export function dropPngFallbacks(gltf) {
  const { json } = gltf;
  const usedImages = new Set();
  for (const t of json.textures ?? []) {
    const webp = t.extensions?.EXT_texture_webp?.source;
    if (webp == null) { if (t.source != null) usedImages.add(t.source); continue; }
    delete t.source;
    usedImages.add(webp);
  }
  const imgMap = new Map(), keptImages = [];
  (json.images ?? []).forEach((img, i) => { if (usedImages.has(i)) { imgMap.set(i, keptImages.length); keptImages.push(img); } });
  const dropped = (json.images?.length ?? 0) - keptImages.length;
  json.images = keptImages;
  for (const t of json.textures ?? []) {
    if (t.source != null) t.source = imgMap.get(t.source);
    const ext = t.extensions?.EXT_texture_webp;
    if (ext) ext.source = imgMap.get(ext.source);
  }
  if (json.textures?.some((t) => t.extensions?.EXT_texture_webp && t.source == null)) {
    json.extensionsRequired = [...new Set([...(json.extensionsRequired ?? []), "EXT_texture_webp"])];
  }
  return dropped;
}

// どこからも参照されない bufferView を消し、BIN を詰め直す。
export function compactBuffer(gltf) {
  const { json, bin } = gltf;
  const used = new Set();
  (function walk(o) {
    if (Array.isArray(o)) return o.forEach(walk);
    if (!o || typeof o !== "object") return;
    for (const [k, v] of Object.entries(o)) {
      if (k === "bufferView" && typeof v === "number") used.add(v); else walk(v);
    }
  })({ ...json, bufferViews: undefined });
  const views = json.bufferViews ?? [];
  if (views.some((v) => (v.buffer ?? 0) !== 0)) throw new Error("buffer が 2 つ以上ある");
  const map = new Map(), kept = [];
  let size = 0;
  views.forEach((v, i) => { if (used.has(i)) { map.set(i, kept.length); kept.push(v); size = pad4(size) + v.byteLength; } });
  // 頂点の読み出しが崩れないよう、各 bufferView の先頭は 4 の倍数にそろえる
  const out = new Uint8Array(pad4(size));
  let off = 0;
  for (const v of kept) {
    off = pad4(off);
    out.set(bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength), off);
    v.byteOffset = off;
    off += v.byteLength;
  }
  const dropped = views.length - kept.length;
  json.bufferViews = kept;
  remapKey({ ...json, bufferViews: undefined }, "bufferView", map);
  json.buffers = [{ byteLength: out.length }];
  gltf.bin = out;
  return dropped;
}

// 元の根を、鏡像にならない回転とメートルの拡大率に置き換える。
export function fixRoot(gltf) {
  const root = gltf.json.nodes.find((n) => n.name === ROOT_NAME);
  if (!root) throw new Error(`${ROOT_NAME} がない`);
  const s = root.scale ?? [1, 1, 1];
  if (!(s[0] < 0 && s[0] === s[1] && s[1] === s[2]) || root.rotation || root.matrix) {
    throw new Error(`${ROOT_NAME} の形が想定と違う: ${JSON.stringify({ scale: root.scale, rotation: root.rotation, matrix: root.matrix })}`);
  }
  root.rotation = ROOT_ROTATION;
  root.scale = [INCH_M, INCH_M, INCH_M];
}

// 透明を使わない材質は不透明にする。半透明のままだと描画の順番が乱れ、重くもなる。
export function opaqueWhereNoAlpha(gltf) {
  const { json, bin } = gltf;
  const imageHasAlpha = (i) => {
    const img = json.images[i];
    if (img.mimeType !== "image/webp" || img.bufferView == null) return true;
    const v = json.bufferViews[img.bufferView];
    return webpHasAlpha(bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength));
  };
  let changed = 0;
  for (const m of json.materials ?? []) {
    if (m.alphaMode !== "BLEND") continue;
    const pbr = m.pbrMetallicRoughness ?? {};
    if ((pbr.baseColorFactor?.[3] ?? 1) < 1) continue;
    const ti = pbr.baseColorTexture?.index;
    if (ti != null) {
      const t = json.textures[ti];
      const src = t.extensions?.EXT_texture_webp?.source ?? t.source;
      if (src == null || imageHasAlpha(src)) continue;
    }
    delete m.alphaMode;
    changed++;
  }
  return changed;
}

export function fixGlb(buf) {
  const gltf = parseGlb(buf);
  fixRoot(gltf);
  const images = dropPngFallbacks(gltf);
  const views = compactBuffer(gltf);
  const opaque = opaqueWhereNoAlpha(gltf);
  gltf.json.asset.extras = { ...(gltf.json.asset.extras ?? {}), fixedBy: "satellite-ar model/fix-glb.mjs" };
  return { out: writeGlb(gltf), report: { images, views, opaque } };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [src, dst] = process.argv.slice(2);
  if (!src || !dst) { console.error("使い方: node model/fix-glb.mjs 元.glb 出力.glb"); process.exit(2); }
  const inBuf = readFileSync(src);
  const { out, report } = fixGlb(new Uint8Array(inBuf.buffer, inBuf.byteOffset, inBuf.byteLength));
  mkdirSync(dirname(dst), { recursive: true });
  writeFileSync(dst, out);
  const mb = (n) => (n / 1e6).toFixed(1) + " MB";
  console.log(`${mb(inBuf.length)} → ${mb(out.length)}（画像 ${report.images} 枚、bufferView ${report.views} 個を削除、不透明にした材質 ${report.opaque} 個）`);
}
