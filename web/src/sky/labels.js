// 空に置く文字。左右の目で同じ位置に見えるよう、HTML ではなく 3D の板にする。
import * as THREE from "three";

export function textSprite(text, { color = "#9c9", px = 64, worldHeight = 8 } = {}) {
  const c = document.createElement("canvas");
  const ctx = c.getContext("2d");
  ctx.font = `bold ${px}px ui-monospace, Menlo, monospace`;
  const w = Math.ceil(ctx.measureText(text).width) + 16;
  c.width = w; c.height = px + 16;
  ctx.font = `bold ${px}px ui-monospace, Menlo, monospace`;
  ctx.fillStyle = color;
  ctx.textBaseline = "middle";
  ctx.fillText(text, 8, c.height / 2);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
  s.scale.set((worldHeight * c.width) / c.height, worldHeight, 1);
  s.renderOrder = 10;
  return s;
}
