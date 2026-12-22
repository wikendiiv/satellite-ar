// 動いている posebridge に接続して、届く間隔と姿勢の古さを測る。
// 使い方: node tools/ws-probe.mjs [--port 8765] [--secs 10] [--predict 秒]
// 姿勢の古さ = 受け取った時刻 − 姿勢の時刻 t。時計の差は、往復時間が最小の ping から求める。

const arg = (name, def) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? Number(process.argv[i + 1]) : def;
};
const PORT = arg("--port", 8765);
const SECS = arg("--secs", 10);
const PREDICT = arg("--predict", 0);

const pct = (xs, p) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.round((p / 100) * (s.length - 1)))];
};
const f = (x, d = 2) => (Number.isFinite(x) ? x.toFixed(d) : "-");

const ws = new WebSocket(`ws://127.0.0.1:${PORT}/`);
const poses = []; // { at: performance.now() ms, m }
let best = { rtt: Infinity, offset: 0 }; // offset: ブリッジの秒 − performance.now() の秒
let hello = null, device = null;

ws.onmessage = (e) => {
  const at = performance.now();
  const m = JSON.parse(e.data);
  if (m.type === "pose") poses.push({ at, m });
  else if (m.type === "pong") {
    const rtt = at - m.id;
    if (rtt < best.rtt) best = { rtt, offset: m.t - (m.id + rtt / 2) / 1000 };
  } else if (m.type === "hello") hello = m;
  else if (m.type === "device") device = m;
};
ws.onerror = () => {
  console.error(`ws://127.0.0.1:${PORT} に接続できない。posebridge は動いている？`);
  process.exit(1);
};
await new Promise((r) => (ws.onopen = r));
if (PREDICT > 0) ws.send(JSON.stringify({ type: "predict", seconds: PREDICT }));
const pinger = setInterval(() => ws.send(JSON.stringify({ type: "ping", id: performance.now() })), 100);
await new Promise((r) => setTimeout(r, SECS * 1000));
clearInterval(pinger);
ws.close();

console.log(`接続先: ${hello?.source} / ${device?.device || "-"} ${device?.firmware || ""}（状態 ${device?.state}）`);
if (poses.length < 2) {
  console.log("姿勢が届かなかった");
  process.exit(1);
}
const iv = poses.slice(1).map((p, i) => p.at - poses[i].at);
const age = poses.map((p) => (p.at / 1000 + best.offset - p.m.t) * 1000);
const unstable = poses.filter((p) => p.m.status !== 0).length;
const dur = (poses[poses.length - 1].at - poses[0].at) / 1000;
console.log(`受信 ${poses.length} 件 / ${f(dur, 1)} 秒 = ${f(poses.length / dur, 1)} Hz`);
console.log(`間隔 ms: 中央値 ${f(iv.length ? pct(iv, 50) : NaN)}  99% ${f(pct(iv, 99))}  最大 ${f(Math.max(...iv))}`);
console.log(`受け取った時点の姿勢の古さ ms: 中央値 ${f(pct(age, 50), 3)}  99% ${f(pct(age, 99), 3)}  最大 ${f(Math.max(...age), 3)}（時計合わせの往復 ${f(best.rtt, 3)} ms）`);
console.log(`不安定 ${unstable} 件（${f((100 * unstable) / poses.length, 1)}%）`);
const last = poses[poses.length - 1].m;
console.log(`最後の姿勢: 位置(cm) ${last.position.map((v) => f(v * 100, 1)).join(", ")}  quaternion ${last.quaternion.map((v) => f(v, 3)).join(", ")}`);
