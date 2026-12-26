// グラスのカメラで手を追い、操作に使う値（手の形、指先の位置）を毎コマ渡す
import { FilesetResolver, HandLandmarker } from "../../node_modules/@mediapipe/tasks-vision/vision_bundle.mjs";
import { classify, GestureFilter } from "./gesture.js";

// 手の震えを抑えつつ、速く動かしたときは遅れないようにする（One Euro フィルタ）
export class OneEuro {
  constructor(minCutoff = 1.2, beta = 0.03, dCutoff = 1) { Object.assign(this, { minCutoff, beta, dCutoff }); this.x = null; this.dx = 0; this.t = 0; }
  static a(cutoff, dt) { const r = 2 * Math.PI * cutoff * dt; return r / (r + 1); }
  filter(x, tMs) {
    if (this.x === null) { this.x = x; this.t = tMs; return x; }
    const dt = Math.max((tMs - this.t) / 1000, 1e-3);
    this.t = tMs;
    const dx = (x - this.x) / dt;
    this.dx += OneEuro.a(this.dCutoff, dt) * (dx - this.dx);
    this.x += OneEuro.a(this.minCutoff + this.beta * Math.abs(this.dx), dt) * (x - this.x);
    return this.x;
  }
  reset() { this.x = null; }
}

export class HandTracker {
  constructor({ onFrame, onStatus = () => {}, holdMs = 150 } = {}) {
    this.onFrame = onFrame; this.onStatus = onStatus;
    this.filter = new GestureFilter(holdMs);
    this.fx = new OneEuro(); this.fy = new OneEuro();
    this.video = Object.assign(document.createElement("video"), { muted: true, playsInline: true, autoplay: true });
    this.running = false;
  }

  async start() {
    if (this.running) return;
    this.running = true;
    this.onStatus("カメラを開いています…");
    this.stream = await this.openCamera();
    if (!this.running) { this.stream.getTracks().forEach((t) => t.stop()); return; }
    this.video.srcObject = this.stream;
    await new Promise((r) => (this.video.readyState >= 2 ? r() : (this.video.onloadeddata = r)));
    if (!this.hands) {
      this.onStatus("手の認識を準備しています…");
      // wasm とモデルはこのサーバーから読む。映像はどこへも送らない
      const fileset = await FilesetResolver.forVisionTasks("./node_modules/@mediapipe/tasks-vision/wasm");
      this.hands = await HandLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: "./models/hand_landmarker.task", delegate: "GPU" },
        runningMode: "VIDEO", numHands: 1,
      });
    }
    this.onStatus("");
    this.lastTime = -1;
    const loop = (now, meta) => {
      if (!this.running) return;
      if (meta.mediaTime !== this.lastTime) { this.lastTime = meta.mediaTime; this.step(performance.now()); }
      this.video.requestVideoFrameCallback(loop);
    };
    this.video.requestVideoFrameCallback(loop);
  }

  stop() {
    this.running = false;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
  }

  // グラスを外しているとカメラが止まり、開く処理が返らないので、待ちきれなければ開き直す
  async openCamera() {
    for (let n = 1; this.running; n++) {
      const req = navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } } });
      const s = await Promise.race([req, new Promise((r) => setTimeout(() => r(null), 6000))]);
      if (s) return s;
      req.then((late) => late?.getTracks().forEach((t) => t.stop()), () => {});
      this.onStatus(`カメラが開きません。グラスをかけてください（${n} 回目の開き直し）`);
    }
  }

  step(now) {
    const res = this.hands.detectForVideo(this.video, now);
    if (!res.landmarks.length) {
      this.fx.reset(); this.fy.reset();
      this.onFrame({ hand: false, gesture: this.filter.update("none", now), raw: "none", now });
      return;
    }
    const p = res.landmarks[0];
    const raw = classify(res.worldLandmarks[0]);
    const gesture = this.filter.update(raw, now);
    // つまむときは親指と人差し指の間、それ以外は人差し指の先をポインタにする（つまむと指先が動くため）
    const src = gesture === "pinch" || raw === "pinch" ? { x: (p[4].x + p[8].x) / 2, y: (p[4].y + p[8].y) / 2 } : p[8];
    this.onFrame({ hand: true, gesture, raw, now, landmarks: p, x: this.fx.filter(src.x, now), y: this.fy.filter(src.y, now) });
  }
}
