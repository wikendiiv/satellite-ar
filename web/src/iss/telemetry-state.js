// 受け取ったテレメトリをまとめる。Lightstreamer に依存しない部分なので、Node で試験できる。

import { ATTITUDE_ITEMS, JOINT_ITEMS, TIME_ITEM } from "./items.js";
import { issHoursToMs } from "./iss-time.js";
import { yprDeg, norm } from "./attitude.js";
import { DEFAULT_TRRJ_DEG, LVLH_ALIGNED_Q, defaultBgaDeg, sarjDeg } from "./approx.js";

const AOS_CLASS = "24";
// 通信中でも時刻がこれより古ければ、配信が止まっているとみなす（ISS Mimic と同じ 5 秒）。
const STALE_MS = 5000;

export function createState() {
  return { connection: "DISCONNECTED", items: new Map() };
}

// u: { id, value, timeStamp, statusClass, receivedMs, snapshot }
// snapshot は購読した直後に届く「最後の値」で、いつのものか分からない。間隔と遅れの集計には入れない。
export function applyUpdate(state, u) {
  const prev = state.items.get(u.id);
  const hasStamp = u.timeStamp != null && u.timeStamp !== "";
  const t = hasStamp ? issHoursToMs(Number(u.timeStamp), u.receivedMs) : null;
  const num = u.value == null || u.value === "" ? NaN : Number(u.value);
  const it = {
    id: u.id,
    raw: u.value,
    value: Number.isFinite(num) ? num : null,
    statusClass: u.statusClass ?? prev?.statusClass ?? null,
    t,
    receivedMs: u.receivedMs,
    snapshot: !!u.snapshot,
    count: (prev?.count ?? 0) + 1,
    live: prev?.live ?? { n: 0, sumDt: 0, nDt: 0, sumDelay: 0, maxDelay: -Infinity, lastT: null },
  };
  if (!it.snapshot && t != null) {
    const L = { ...it.live };
    L.n += 1;
    if (L.lastT != null) { L.sumDt += t - L.lastT; L.nDt += 1; }
    const delay = u.receivedMs - t;
    L.sumDelay += delay;
    L.maxDelay = Math.max(L.maxDelay, delay);
    L.lastT = t;
    it.live = L;
  }
  state.items.set(u.id, it);
  return it;
}

export function signal(state, nowMs) {
  const it = state.items.get(TIME_ITEM);
  if (!it) return { state: "unknown", age: null, t: null };
  const age = it.t == null ? null : nowMs - it.t;
  if (it.statusClass !== AOS_CLASS) return { state: "los", age, t: it.t };
  if (age == null || age > STALE_MS) return { state: "stale", age, t: it.t };
  return { state: "aos", age, t: it.t };
}

export function attitude(state) {
  const its = ATTITUDE_ITEMS.map((id) => state.items.get(id));
  if (its.some((it) => !it || it.value == null)) return null;
  const q = its.map((it) => it.value);
  return { q, norm: norm(q), ...yprDeg(q), t: Math.max(...its.map((it) => it.t ?? -Infinity)), items: its };
}

export function joints(state) {
  return JOINT_ITEMS.map((j) => ({ ...j, item: state.items.get(j.id) ?? null }));
}

// 描画が使う値。通信中なら実データ、そうでなければ近似にする。
// 近似の出どころ: hold = 最後の実データのまま、extrapolated = 最後の実データから回し続けた、default = 近似の初期値。
// 通信が切れている間は値が止まるが、SARJ は実際には回り続けているので、止まった値は使わない。
export function current(state, nowMs) {
  const sg = signal(state, nowMs);
  const live = sg.state === "aos";
  const a = attitude(state);
  const att = a ? { q: a.q, source: live ? "live" : "hold" } : { q: LVLH_ALIGNED_Q, source: "default" };
  Object.assign(att, yprDeg(att.q));
  const js = {};
  for (const j of JOINT_ITEMS) {
    const it = state.items.get(j.id);
    const last = it && it.value != null && it.t != null ? { value: it.value, t: it.t } : null;
    if (last && live) js[j.key] = { angle: last.value, source: "live" };
    else if (j.key === "sarjPort" || j.key === "sarjStbd") js[j.key] = { angle: sarjDeg(j.key === "sarjPort" ? "port" : "stbd", nowMs, last), source: last ? "extrapolated" : "default" };
    else if (last) js[j.key] = { angle: last.value, source: "hold" };
    else js[j.key] = { angle: j.key.startsWith("bga") ? defaultBgaDeg(j.key) : DEFAULT_TRRJ_DEG, source: "default" };
  }
  return { source: live ? "live" : "approx", signal: sg, attitude: att, joints: js };
}
