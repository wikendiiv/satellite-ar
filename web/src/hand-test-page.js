// グラスのカメラで手の 21 点を取り、手の形と、認識にかかる時間を見る確認ページ
import { FilesetResolver, HandLandmarker } from "../node_modules/@mediapipe/tasks-vision/vision_bundle.mjs";
import { classify, bends, pinchRatio, GestureFilter, TH } from "./hand/gesture.js";

const $ = (id) => document.getElementById(id);
const v = $("v"), c = $("c"), g = c.getContext("2d");
const LABEL = { open: "✋ パー", fist: "✊ グー", pinch: "🤏 つまむ", point: "👉 指さし", other: "…", none: "" };
const BONES = [[0,1],[1,2],[2,3],[3,4],[0,5],[5,6],[6,7],[7,8],[5,9],[9,10],[10,11],[11,12],[9,13],[13,14],[14,15],[15,16],[13,17],[17,18],[18,19],[19,20],[0,17]];

// グラスを外しているとカメラが止まり、開く処理が返らないことがあるので、待ちきれなければ開き直す
async function openCamera() {
  for (let n = 1; ; n++) {
    const req = navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } } });
    const s = await Promise.race([req, new Promise((r) => setTimeout(() => r(null), 6000))]);
    if (s) return s;
    req.then((late) => late?.getTracks().forEach((t) => t.stop()), () => {});
    $("info").textContent = `カメラが開きません。グラスをかけてください（${n} 回目の開き直し）`;
  }
}
const stream = await openCamera();
v.srcObject = stream;
await new Promise((r) => (v.readyState >= 2 ? r() : (v.onloadeddata = r)));
const track = stream.getVideoTracks()[0];

// 手の認識はすべて手元で動かす（wasm とモデルはこのサーバーから読む。外へは何も送らない）
const fileset = await FilesetResolver.forVisionTasks("./node_modules/@mediapipe/tasks-vision/wasm");
const hands = await HandLandmarker.createFromOptions(fileset, {
  baseOptions: { modelAssetPath: "./models/hand_landmarker.task", delegate: "GPU" },
  runningMode: "VIDEO", numHands: 2,
});

const filters = [new GestureFilter(), new GestureFilter()];
const times = [];
let frames = 0, found = 0, lastVideoTime = -1;
const stats = { inferMs: 0, detectRate: 0, fps: 0 };
let t0 = performance.now();

function loop(now, meta) {
  if (meta.mediaTime !== lastVideoTime) {
    lastVideoTime = meta.mediaTime;
    const a = performance.now();
    const res = hands.detectForVideo(v, a);
    times.push(performance.now() - a);
    frames++;
    if (res.landmarks.length) found++;
    draw(res, a);
  }
  if (now - t0 > 1000) {
    times.sort((x, y) => x - y);
    stats.inferMs = times[Math.floor(times.length / 2)] ?? 0;
    stats.maxMs = times.at(-1) ?? 0;
    stats.fps = frames * 1000 / (now - t0);
    stats.detectRate = frames ? found / frames : 0;
    times.length = 0; frames = 0; found = 0; t0 = now;
  }
  v.requestVideoFrameCallback(loop);
}

function draw(res, nowMs) {
  const s = track.getSettings();
  c.width = innerWidth * devicePixelRatio; c.height = innerHeight * devicePixelRatio;
  // object-fit: contain と同じ位置に描く
  const k = Math.min(c.width / s.width, c.height / s.height);
  const ox = (c.width - s.width * k) / 2, oy = (c.height - s.height * k) / 2;
  const P = (q) => [ox + q.x * s.width * k, oy + q.y * s.height * k];
  g.clearRect(0, 0, c.width, c.height);
  const out = [];
  res.landmarks.forEach((p, i) => {
    const w = res.worldLandmarks[i];
    const raw = classify(w);
    const st = filters[i]?.update(raw, nowMs) ?? raw;
    const side = res.handedness[i]?.[0]?.categoryName ?? "?";
    const b = bends(w), pr = pinchRatio(w);
    out.push(`${side}: ${LABEL[st]}（生 ${raw}）\n  曲がり 親${b.thumb.toFixed(0)} 人${b.index.toFixed(0)} 中${b.middle.toFixed(0)} 薬${b.ring.toFixed(0)} 小${b.pinky.toFixed(0)}  つまみ ${pr.toFixed(2)}`);
    if (i === 0) {
      record(raw, b, pr, nowMs);
      const mark = (x, idx) => (x < (idx ? TH.point.index : TH.open.other) ? "伸" : x > (idx ? TH.fist.index : TH.point.middle) ? "曲" : "・");
      $("fingers").textContent = `親 ${b.thumb.toFixed(0)}  人 ${mark(b.index, true)}${b.index.toFixed(0)}  中 ${mark(b.middle)}${b.middle.toFixed(0)}  薬 ${mark(b.ring)}${b.ring.toFixed(0)}  小 ${mark(b.pinky)}${b.pinky.toFixed(0)}  つまみ ${pr.toFixed(2)}`;
    }
    g.lineWidth = 3 * devicePixelRatio;
    g.strokeStyle = st === "pinch" ? "#ffb340" : st === "fist" ? "#ff5a5a" : st === "open" ? "#5aff9a" : "#6fb4ff";
    for (const [a, b] of BONES) { g.beginPath(); g.moveTo(...P(p[a])); g.lineTo(...P(p[b])); g.stroke(); }
    g.fillStyle = "#fff";
    for (const q of p) { const [x, y] = P(q); g.beginPath(); g.arc(x, y, 3 * devicePixelRatio, 0, 7); g.fill(); }
  });
  $("big").textContent = session ? sessionText(nowMs) : out.length ? LABEL[filters[0].stable] : "";
  if (!res.landmarks.length) record(null, null, null, nowMs);
  $("info").textContent =
    `カメラ ${s.width}×${s.height} @ ${s.frameRate?.toFixed(0)} fps\n` +
    `認識 ${stats.fps.toFixed(1)} 回/秒、1 回 中央 ${stats.inferMs.toFixed(1)} ms・最大 ${(stats.maxMs ?? 0).toFixed(1)} ms\n` +
    `手が見つかった割合 ${(stats.detectRate * 100).toFixed(0)}%\n` + out.join("\n") +
    `\n\nS キー：採点（パー→グー→指さし→つまむ、各 4 秒）` + (lastReport ? `\n${lastReport}` : "");
  window.__hand = { ...stats, hands: out, session, samples, lastReport };
}


// ---- 採点モード：指示した形のあいだの値を記録し、しきい値を決める材料にする ----
const ALL_STEPS = ["open", "fist", "point", "pinch"];
let STEPS = ALL_STEPS, STEP_MS = 4000;
const GAP_MS = 1200;
let session = null, samples = [], lastReport = "";
function sessionText(now) {
  const t = now - session.t0;
  const i = Math.floor(t / (STEP_MS + GAP_MS));
  if (i >= STEPS.length) return "";
  const inGap = t % (STEP_MS + GAP_MS) < GAP_MS;
  return inGap ? `次：${LABEL[STEPS[i]]}` : `${LABEL[STEPS[i]]} を続けて`;
}
function record(raw, b, pr, now) {
  if (!session) return;
  const t = now - session.t0;
  const i = Math.floor(t / (STEP_MS + GAP_MS));
  if (i >= STEPS.length) { finish(); return; }
  if (t % (STEP_MS + GAP_MS) < GAP_MS + 500) return;
  samples.push({ want: STEPS[i], got: raw, b, pr });
}
function finish() {
  session = null;
  const lines = STEPS.map((want) => {
    const xs = samples.filter((s) => s.want === want);
    const ok = xs.filter((s) => s.got === want).length;
    const seen = xs.filter((s) => s.b).length;
    const mean = (k) => (seen ? xs.filter((s) => s.b).reduce((a, s) => a + s.b[k], 0) / seen : NaN).toFixed(0);
    const pr = seen ? (xs.filter((s) => s.b).reduce((a, s) => a + s.pr, 0) / seen).toFixed(2) : "-";
    return `${LABEL[want]} 正解 ${xs.length ? Math.round((ok / xs.length) * 100) : 0}%（手あり ${seen}/${xs.length}） 平均曲がり 人${mean("index")} 中${mean("middle")} 薬${mean("ring")} 小${mean("pinky")} つまみ ${pr}`;
  });
  lastReport = "採点結果\n" + lines.join("\n");
  window.__handLast = { th: { ...TH }, samples };
  console.log("[hand] " + JSON.stringify({ th: TH, samples }));
}
function startSession(steps = ALL_STEPS, ms = 4000) { STEPS = steps; STEP_MS = ms; samples = []; lastReport = ""; session = { t0: performance.now() }; document.activeElement?.blur(); }
addEventListener("keydown", (e) => {
  if (e.key === "s" || e.key === "S") startSession();
  if (e.key === "p" || e.key === "P") startSession(["point"], 6000);
});
$("start").onclick = () => startSession();
$("startPoint").onclick = () => startSession(["point"], 6000);

v.requestVideoFrameCallback(loop);
