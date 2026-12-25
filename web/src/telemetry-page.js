import { IssTelemetry } from "./iss/telemetry.js";
import { attitude, joints, signal } from "./iss/telemetry-state.js";
import { TIME_ITEM } from "./iss/items.js";

const $ = (id) => document.getElementById(id);
const f = (x, d = 1) => (Number.isFinite(x) ? x.toFixed(d) : "-");
const sec = (ms, d = 1) => (Number.isFinite(ms) ? `${(ms / 1000).toFixed(d)} 秒` : "-");
const utc = (ms) => (Number.isFinite(ms) ? new Date(ms).toISOString().replace("T", " ").replace(/\.\d+Z$/, " UTC") : "-");
const SOURCE = {
  live: '<span class="ok">実データ</span>',
  hold: '<span class="warn">近似（最後の実データのまま）</span>',
  extrapolated: '<span class="warn">近似（最後の実データから回した）</span>',
  default: '<span class="warn">近似（初期値）</span>',
};

const tel = new IssTelemetry();
tel.addEventListener("error", (e) => {
  $("errors").textContent += `購読エラー ${e.detail.code}: ${e.detail.message}\n`;
});
tel.start();

function stats(it, now) {
  if (!it) return '<td>-</td><td>-</td><td>-</td><td>-</td><td>-</td><td>-</td>';
  const L = it.live;
  const delay = L.n ? `${sec(L.sumDelay / L.n, 2)} / ${sec(L.maxDelay, 2)}` : "-";
  const last = it.t == null ? "-" : `${sec(now - it.t)}前${it.snapshot ? "（購読前の値）" : ""}`;
  return `<td>${it.raw}</td><td>${it.count}</td><td>${L.nDt ? sec(L.sumDt / L.nDt) : "-"}</td><td>${delay}</td><td>${last}</td><td>${it.statusClass ?? "-"}</td>`;
}

const STATS_HEAD = "<th>受け取った値</th><th>更新</th><th>間隔（平均）</th><th>届くまで（平均 / 最大）</th><th>最後の更新</th><th>Status.Class</th>";

function render() {
  const now = Date.now();
  const s = tel.state;
  const c = s.connection;
  $("conn").innerHTML = c.startsWith("CONNECTED") ? `<span class="ok">${c}</span>` : `<span class="warn">${c}</span>`;

  const sg = signal(s, now);
  $("signal").innerHTML = {
    aos: '<span class="ok">通信中（AOS）</span>',
    los: '<span class="warn">通信が切れている（LOS）</span>',
    stale: `<span class="bad">止まっている（時刻が ${sec(sg.age)}前）</span>`,
    unknown: '<span class="bad">まだ届いていない</span>',
  }[sg.state];
  const ti = s.items.get(TIME_ITEM);
  $("isstime").textContent = ti ? `${utc(ti.t)}（いまとの差 ${sec(now - ti.t)}、Value ${ti.raw}）` : "-";

  const cur = tel.current(now);
  $("source").innerHTML = cur.source === "live" ? SOURCE.live : '<span class="warn">近似（配信が止まっている間）</span>';

  const at = cur.attitude;
  $("attsource").innerHTML = SOURCE[at.source];
  $("quat").textContent = at.q.map((v) => f(v, 6)).join("  ");
  $("yaw").textContent = `${f(at.yaw, 2)}°`;
  $("pitch").textContent = `${f(at.pitch, 2)}°`;
  $("roll").textContent = `${f(at.roll, 2)}°`;
  const a = attitude(s);
  const ids = ["USLAB000018", "USLAB000019", "USLAB000020", "USLAB000021"];
  $("attitems").innerHTML = `<tr><th>成分</th>${STATS_HEAD}</tr>`
    + ids.map((id, i) => `<tr><td>成分 ${i} <span class="id">${id}</span></td>${stats(a ? a.items[i] : s.items.get(id), now)}</tr>`).join("");

  $("joints").innerHTML = `<tr><th>項目</th><th>使う値</th><th>出どころ</th>${STATS_HEAD}</tr>`
    + joints(s).map((j) => {
      const v = cur.joints[j.key];
      return `<tr><td>${j.label} <span class="id">${j.id}</span></td><td>${f(v.angle, 2)}°</td><td>${SOURCE[v.source]}</td>${stats(j.item, now)}</tr>`;
    }).join("");
}

setInterval(render, 250);
render();
