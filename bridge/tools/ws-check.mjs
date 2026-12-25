// posebridge を --fake で起動して、WebSocket まわりを確かめる（グラス不要）。
// 使い方: node tools/ws-check.mjs   （bridge/ で。先に make）
// Node 26 の組み込み WebSocket と net だけを使う。

import { spawn } from "node:child_process";
import crypto from "node:crypto";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const BIN = path.join(here, "..", "build", "posebridge");
const PORT = 20000 + Math.floor(Math.random() * 20000);
const HZ = 250;

let failures = 0;
function check(name, ok, detail = "") {
  console.log(`${ok ? "✓" : "✗"} ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- ブリッジの起動 ----
const bridge = spawn(BIN, ["--fake", "--port", String(PORT), "--hz", String(HZ)], { stdio: ["ignore", "ignore", "pipe"] });
let bridgeLog = "";
bridge.stderr.on("data", (d) => (bridgeLog += d));
const exited = new Promise((r) => bridge.on("exit", (code, sig) => r({ code, sig })));
for (let i = 0; i < 50 && !bridgeLog.includes("待ち受け"); i++) await sleep(50);
check("ブリッジが起動する", bridgeLog.includes("待ち受け"));

// ---- 生の TCP で HTTP を話す ----
function rawConnect() {
  return new Promise((res, rej) => {
    const s = net.connect(PORT, "127.0.0.1", () => res(s));
    s.on("error", rej);
  });
}

// 受信データを接続ごとに溜めて、条件がそろうまで待つ。101 応答とフレームの区切りが TCP の届き方に左右されないように。
class Raw {
  static async open() {
    return new Raw(await rawConnect());
  }
  constructor(s) {
    this.s = s;
    this.buf = Buffer.alloc(0);
    this.closed = false;
    this.waiters = [];
    s.on("data", (d) => {
      this.buf = Buffer.concat([this.buf, d]);
      this.poke();
    });
    s.on("close", () => {
      this.closed = true;
      this.poke();
    });
    s.on("error", () => {});
  }
  poke() {
    for (const w of [...this.waiters]) {
      if (this.closed || w.pred(this)) {
        this.waiters.splice(this.waiters.indexOf(w), 1);
        clearTimeout(w.timer);
        w.res();
      }
    }
  }
  wait(pred, timeout = 2000) {
    return new Promise((res) => {
      if (this.closed || pred(this)) return res();
      const w = { pred, res };
      w.timer = setTimeout(() => {
        this.waiters.splice(this.waiters.indexOf(w), 1);
        res();
      }, timeout);
      this.waiters.push(w);
    });
  }
  get headerEnd() {
    const i = this.buf.indexOf("\r\n\r\n");
    return i < 0 ? -1 : i + 4;
  }
  get status() {
    return this.buf.toString("latin1").split("\r\n")[0];
  }
  frames() {
    const h = this.headerEnd;
    return h < 0 ? [] : parseServerFrames(this.buf.subarray(h));
  }
  write(b) {
    this.s.write(b);
  }
  destroy() {
    this.s.destroy();
  }
}

function handshakeRequest(headers) {
  const lines = ["GET / HTTP/1.1", "Host: 127.0.0.1", ...Object.entries(headers).map(([k, v]) => `${k}: ${v}`)];
  return lines.join("\r\n") + "\r\n\r\n";
}

const KEY = crypto.randomBytes(16).toString("base64");
const wsHeaders = (extra = {}) => ({
  Upgrade: "websocket",
  Connection: "Upgrade",
  "Sec-WebSocket-Key": KEY,
  "Sec-WebSocket-Version": "13",
  ...extra,
});

async function rawStatus(request) {
  const r = await Raw.open();
  r.write(request);
  await r.wait((x) => x.headerEnd >= 0);
  r.destroy();
  return r.status;
}

check("WebSocket でない要求は 426", (await rawStatus(handshakeRequest({}))).includes(" 426 "));
check("POST は 405", (await rawStatus("POST / HTTP/1.1\r\nHost: x\r\n\r\n")).includes(" 405 "));
check("鍵がない要求は 400", (await rawStatus(handshakeRequest({ Upgrade: "websocket", Connection: "Upgrade", "Sec-WebSocket-Version": "13" }))).includes(" 400 "));
for (const origin of ["http://evil.example", "http://localhost.evil.example", "http://127.0.0.1:80x", "http://127.0.0.1:", "null", "https://localhost"]) {
  check(`Origin「${origin}」は 403`, (await rawStatus(handshakeRequest(wsHeaders({ Origin: origin })))).includes(" 403 "));
}
check("長すぎる Origin は 403", (await rawStatus(handshakeRequest(wsHeaders({ Origin: "http://localhost:" + "1".repeat(400) })))).includes(" 403 "));

// ---- フレーム ----
function frame(opcode, payload, { mask = true, fin = true } = {}) {
  const p = Buffer.from(payload);
  const b0 = (fin ? 0x80 : 0) | opcode;
  let header;
  if (p.length < 126) header = Buffer.from([b0, (mask ? 0x80 : 0) | p.length]);
  else if (p.length < 65536) {
    header = Buffer.alloc(4);
    header[0] = b0;
    header[1] = (mask ? 0x80 : 0) | 126;
    header.writeUInt16BE(p.length, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = b0;
    header[1] = (mask ? 0x80 : 0) | 127;
    header.writeBigUInt64BE(BigInt(p.length), 2);
  }
  if (!mask) return Buffer.concat([header, p]);
  const key = crypto.randomBytes(4);
  const m = Buffer.from(p);
  for (let i = 0; i < m.length; i++) m[i] ^= key[i & 3];
  return Buffer.concat([header, key, m]);
}

function parseServerFrames(buf) {
  const out = [];
  let i = 0;
  while (i + 2 <= buf.length) {
    const op = buf[i] & 0x0f;
    let len = buf[i + 1] & 0x7f;
    let h = 2;
    if (len === 126) {
      if (i + 4 > buf.length) break;
      len = buf.readUInt16BE(i + 2);
      h = 4;
    } else if (len === 127) break;
    if (i + h + len > buf.length) break;
    out.push({ op, payload: buf.subarray(i + h, i + h + len) });
    i += h + len;
  }
  return out;
}

async function rawUpgrade(origin) {
  const r = await Raw.open();
  r.write(handshakeRequest(wsHeaders(origin ? { Origin: origin } : {})));
  await r.wait((x) => x.headerEnd >= 0);
  const accept = (r.buf.toString("latin1").match(/Sec-WebSocket-Accept: (\S+)/) || [])[1];
  const expected = crypto.createHash("sha1").update(KEY + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
  return { r, status: r.status, acceptOk: accept === expected };
}

const closeFrame = (r) => r.frames().find((f) => f.op === 8);

async function closeCodeAfter(bytes) {
  const { r } = await rawUpgrade("http://127.0.0.1:8000");
  r.write(bytes);
  await r.wait((x) => closeFrame(x));
  const cl = closeFrame(r);
  r.destroy();
  return cl && cl.payload.length >= 2 ? cl.payload.readUInt16BE(0) : null;
}

{
  const { r, status, acceptOk } = await rawUpgrade("http://127.0.0.1:8000");
  check("許可した Origin は 101", status.includes(" 101 "), status);
  check("Sec-WebSocket-Accept が正しい", acceptOk);
  r.destroy();
}
{
  const { r, status } = await rawUpgrade("http://localhost:5173");
  check("http://localhost:5173 は 101", status.includes(" 101 "), status);
  r.destroy();
}
{
  const { r, status } = await rawUpgrade(null);
  check("Origin なし（ブラウザ以外）は 101", status.includes(" 101 "), status);
  r.destroy();
}
check("マスクなしのフレームは 1002 で閉じる", (await closeCodeAfter(frame(1, '{"type":"ping"}', { mask: false }))) === 1002);
check("分割フレームは 1003 で閉じる", (await closeCodeAfter(frame(1, '{"type":', { fin: false }))) === 1003);
check("大きすぎるフレームは 1009 で閉じる", (await closeCodeAfter(frame(1, "x".repeat(70000)))) === 1009);
{
  const { r } = await rawUpgrade("http://127.0.0.1:8000");
  r.write(frame(9, "hi"));
  await r.wait((x) => x.frames().some((f) => f.op === 10));
  const pong = r.frames().find((f) => f.op === 10);
  check("WebSocket の ping に pong を返す", pong && pong.payload.toString() === "hi");
  r.write(frame(8, Buffer.from([0x03, 0xe8])));
  await r.wait((x) => x.closed);
  const cl = closeFrame(r);
  check("close に close を返して切る", cl && cl.payload.readUInt16BE(0) === 1000 && r.closed);
  r.destroy();
}

// ---- 組み込み WebSocket でメッセージを確かめる ----
function openWs() {
  return new Promise((res, rej) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/`);
    const msgs = [];
    ws.onmessage = (e) => msgs.push({ at: performance.now(), m: JSON.parse(e.data) });
    ws.onopen = () => res({ ws, msgs });
    ws.onerror = rej;
  });
}

const A = await openWs();
const B = await openWs();
await sleep(100);
check("最初に hello が届く", A.msgs[0]?.m.type === "hello" && A.msgs[0].m.version === 1 && A.msgs[0].m.source === "fake", JSON.stringify(A.msgs[0]?.m));
check("次に device（connected）が届く", A.msgs[1]?.m.type === "device" && A.msgs[1].m.state === "connected");

B.ws.send(JSON.stringify({ type: "predict", seconds: 0.05 }));
await sleep(200);
const from = A.msgs.length;
await sleep(2000);
const poses = A.msgs.slice(from).filter((x) => x.m.type === "pose").map((x) => x.m);
const rate = poses.length / 2;
check(`送信頻度がおよそ ${HZ}Hz`, Math.abs(rate - HZ) / HZ < 0.1, `${rate.toFixed(1)} Hz`);
const shapeOk = poses.every(
  (p) => typeof p.t === "number" && p.position?.length === 3 && p.quaternion?.length === 4 && (p.status === 0 || p.status === 1) && typeof p.predict === "number",
);
check("pose の形（t, position[3], quaternion[4], status, predict）", shapeOk);
const qn = poses.map((p) => Math.hypot(...p.quaternion));
check("quaternion の長さが 1", qn.every((n) => Math.abs(n - 1) < 1e-4));
check("t が増えていく", poses.every((p, i) => i === 0 || p.t > poses[i - 1].t));
const bPoses = B.msgs.slice(-200).filter((x) => x.m.type === "pose").map((x) => x.m);
check("predict がクライアントごとに反映される", bPoses.length > 0 && bPoses.every((p) => Math.abs(p.predict - 0.05) < 1e-6) && poses.every((p) => p.predict === 0));

// B（50ms 先読み）の姿勢は、A が 50ms 後に受け取る姿勢と一致するはず（偽データは時刻の式なので）。
function interp(list, t) {
  for (let i = 1; i < list.length; i++) {
    if (list[i].t >= t) {
      const a = list[i - 1], b = list[i], f = (t - a.t) / (b.t - a.t);
      return a.position.map((v, k) => v + f * (b.position[k] - v));
    }
  }
  return null;
}
const errs = bPoses
  .map((p) => {
    const q = interp(poses, p.t + 0.05);
    return q ? Math.hypot(...q.map((v, k) => v - p.position[k])) : null;
  })
  .filter((e) => e !== null);
check("先読みした姿勢が 50ms 後の姿勢と合う", errs.length > 10 && Math.max(...errs) < 0.0005, `最大 ${(Math.max(...errs) * 1000).toFixed(3)} mm, ${errs.length} 点`);

// SDK は先読みを 50 ms ほどで頭打ちにする（計測 D）。いったん別の値にしてから大きい値を送り、上限で切れるのを見る。
B.ws.send(JSON.stringify({ type: "predict", seconds: 0.01 }));
await sleep(100);
B.ws.send(JSON.stringify({ type: "predict", seconds: 0.2 }));
await sleep(200);
const capped = B.msgs.slice(-20).filter((x) => x.m.type === "pose").map((x) => x.m);
check("predict は 0.05 秒で頭打ち", capped.length > 0 && capped.every((p) => Math.abs(p.predict - 0.05) < 1e-6), capped[0] ? `predict ${capped[0].predict}` : "");

A.ws.send(JSON.stringify({ type: "ping", id: 12345.678 }));
await sleep(100);
const pong = A.msgs.find((x) => x.m.type === "pong")?.m;
check("ping に pong（id をそのまま返す）", pong && pong.id === 12345.678 && typeof pong.t === "number");
check("pong の t は pose と同じ時計", pong && Math.abs(pong.t - poses[poses.length - 1].t) < 5, pong ? `差 ${(pong.t - poses[poses.length - 1].t).toFixed(3)} s` : "");

A.ws.send(JSON.stringify({ type: "recenter" }));
await sleep(50);
const after = A.msgs.filter((x) => x.m.type === "pose").slice(-3).map((x) => x.m);
check("recenter のあと位置が原点付近", after.length === 3 && Math.hypot(...after[0].position) < 0.005, `${(Math.hypot(...after[0].position) * 1000).toFixed(2)} mm`);

A.ws.send("not json");
A.ws.send(JSON.stringify({ type: "predict", seconds: "abc" }));
A.ws.send(JSON.stringify({ type: "unknown" }));
await sleep(100);
check("壊れたメッセージでも接続が続く", A.ws.readyState === WebSocket.OPEN);

A.ws.close();
B.ws.close();
await sleep(200);

// ---- 接続数の上限 ----
{
  const socks = [];
  for (let i = 0; i < 16; i++) socks.push(await rawConnect());
  const extra = await Raw.open();
  await extra.wait((x) => x.closed, 1000);
  check("17 本目の接続は断られる", extra.closed);
  for (const s of socks) s.destroy();
  extra.destroy();
}
await sleep(200);

// ---- 終了 ----
bridge.kill("SIGTERM");
const { code } = await Promise.race([exited, sleep(3000).then(() => ({ code: "timeout" }))]);
check("SIGTERM で正しく終わる", code === 0 && bridgeLog.includes("終了"), `exit ${code}`);

console.log(failures === 0 ? "\nすべて通った" : `\n${failures} 件失敗`);
if (failures) console.log("\n--- ブリッジのログ ---\n" + bridgeLog);
process.exit(failures ? 1 : 0);
