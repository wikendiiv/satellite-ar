// 動いている posebridge の姿勢を、posecap と同じ形の poll.csv に保存する。
// SDK を開き直さずに記録できるので、VIO が安定した状態を保ったまま計測できる。
// 使い方: node tools/ws-record.mjs --secs 70 --label still-desk   → logs/<日時>-<ラベル>-ws/
// 集計は python3 -I tools/analyze.py logs/<フォルダ>

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const argv = process.argv;
const opt = (name, def) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : def);
const PORT = Number(opt("--port", 8765));
const SECS = Number(opt("--secs", 60));
const LABEL = opt("--label", "");

const here = path.dirname(fileURLToPath(import.meta.url));
const d = new Date();
const p2 = (n) => String(n).padStart(2, "0");
const stamp = `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}`;
const dir = path.join(here, "..", "logs", `${stamp}${LABEL ? "-" + LABEL : ""}-ws`);
fs.mkdirSync(dir, { recursive: true });

const rows = ["host_t,rc,status,px,py,pz,qw,qx,qy,qz,mark"];
let device = null;
const ws = new WebSocket(`ws://127.0.0.1:${PORT}/`);
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.type === "device") device = m;
  if (m.type !== "pose") return;
  const [x, y, z, w] = m.quaternion;
  rows.push([m.t.toFixed(6), 0, m.status, ...m.position, w, x, y, z, 0].join(","));
};
ws.onerror = () => {
  console.error(`ws://127.0.0.1:${PORT} に接続できない。posebridge は動いている？`);
  process.exit(1);
};
await new Promise((r) => (ws.onopen = r));
console.error(`記録中 ${SECS} 秒 → ${dir}`);
await new Promise((r) => setTimeout(r, SECS * 1000));
ws.close();

fs.writeFileSync(path.join(dir, "poll.csv"), rows.join("\n") + "\n");
fs.writeFileSync(
  path.join(dir, "meta.txt"),
  [`device=${device?.device ?? "?"}`, `firmware=${device?.firmware ?? "?"}`, "source=posebridge", `secs=${SECS}`, "predict=none:0", ""].join("\n"),
);
console.error(`保存: ${rows.length - 1} 件`);
