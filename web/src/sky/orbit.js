// ISS の位置と、観測する場所から見た方向。軌道要素は CelesTrak の GP（JSON）、計算は satellite.js（SGP4）。
import * as sat from "satellite.js";

export const ISS_CATNR = 25544;
export const GP_URL = `https://celestrak.org/NORAD/elements/gp.php?CATNR=${ISS_CATNR}&FORMAT=JSON`;
// CelesTrak は同じ軌道要素を 2 時間より短い間隔で取りに来ないよう求めている。ISS は噴射で軌道が変わるので、半日は空けすぎない。
export const GP_REFRESH_MS = 6 * 3600 * 1000;
const CACHE_KEY = "sky.gp.iss";

export async function loadGp({ fetchFn = fetch, storage = globalThis.localStorage, nowMs = Date.now() } = {}) {
  const cached = storage && JSON.parse(storage.getItem(CACHE_KEY) || "null");
  if (cached && nowMs - cached.fetchedMs < GP_REFRESH_MS) return { gp: cached.gp, fetchedMs: cached.fetchedMs, from: "cache" };
  try {
    const res = await fetchFn(GP_URL);
    if (!res.ok) throw new Error(`CelesTrak ${res.status}`);
    const [gp] = await res.json();
    if (!gp?.MEAN_MOTION) throw new Error("軌道要素が空");
    storage?.setItem(CACHE_KEY, JSON.stringify({ gp, fetchedMs: nowMs }));
    return { gp, fetchedMs: nowMs, from: "network" };
  } catch (e) {
    // つながらないときは古くても手元の値で動かす（数日なら方向のずれは小さい）
    if (cached) return { gp: cached.gp, fetchedMs: cached.fetchedMs, from: "stale-cache", error: e.message };
    throw e;
  }
}

export function observerGeodetic({ latDeg, lonDeg, heightM = 0 }) {
  return { latitude: sat.degreesToRadians(latDeg), longitude: sat.degreesToRadians(lonDeg), height: heightM / 1000 };
}

export class IssOrbit {
  constructor(gp, observer) {
    this.gp = gp;
    this.satrec = sat.json2satrec(gp);
    this.observer = observer;
    this.obsGeo = observerGeodetic(observer);
    this.obsEcf = sat.geodeticToEcf(this.obsGeo);
  }

  epochMs() { return Date.parse(this.gp.EPOCH + "Z"); }

  // date の時点の ISS。方向は北から東回りの方位角と、地平線からの高度（度）。
  at(date) {
    const pv = sat.propagate(this.satrec, date);
    if (!pv || !pv.position) return null;
    const gmst = sat.gstime(date);
    const ecf = sat.eciToEcf(pv.position, gmst);
    const look = sat.ecfToLookAngles(this.obsGeo, ecf);
    const sunEci = sat.sunPos(sat.jday(date)).rsun;
    return {
      date,
      eci: pv.position,
      velEci: pv.velocity,
      gmst,
      azDeg: (sat.radiansToDegrees(look.azimuth) + 360) % 360,
      elDeg: sat.radiansToDegrees(look.elevation),
      rangeKm: look.rangeSat,
      sunlit: sat.shadowFraction(sunEci, pv.position) < 0.5,
      sunEci,
    };
  }

  // 観測する場所での太陽の高度（度）。空が暗いか（見えるか）の判定に使う。
  sunElevationDeg(date) {
    const au = 149597870.7;
    const s = sat.sunPos(sat.jday(date)).rsun;
    const ecf = sat.eciToEcf({ x: s.x * au, y: s.y * au, z: s.z * au }, sat.gstime(date));
    return sat.radiansToDegrees(sat.ecfToLookAngles(this.obsGeo, ecf).elevation);
  }

  // 地平線より上に来る通過を探す。30 秒ごとに調べ、出入りと最高点を 1 秒まで詰める。
  passes(fromDate, hours = 24, { minElDeg = 10 } = {}) {
    const step = 30 * 1000, end = fromDate.getTime() + hours * 3600 * 1000;
    const el = (ms) => this.at(new Date(ms))?.elDeg ?? -90;
    const edge = (a, b) => { // a と b の間で高度 0° をまたぐ時刻
      for (let i = 0; i < 20 && b - a > 1000; i++) { const m = (a + b) / 2; if ((el(m) > 0) === (el(a) > 0)) a = m; else b = m; }
      return (a + b) / 2;
    };
    const out = [];
    let prevMs = fromDate.getTime(), prevEl = el(prevMs), rise = prevEl > 0 ? prevMs : null;
    for (let t = prevMs + step; t <= end; t += step) {
      const e = el(t);
      if (prevEl <= 0 && e > 0) rise = edge(prevMs, t);
      if (prevEl > 0 && e <= 0 && rise != null) {
        const set = edge(prevMs, t);
        let a = rise, b = set; // 最高点は三分探索で
        for (let i = 0; i < 40 && b - a > 1000; i++) { const m1 = a + (b - a) / 3, m2 = b - (b - a) / 3; if (el(m1) < el(m2)) a = m1; else b = m2; }
        const top = this.at(new Date((a + b) / 2));
        if (top.elDeg >= minElDeg) {
          const mid = new Date((rise + set) / 2);
          out.push({
            rise: new Date(rise), set: new Date(set), top,
            riseAzDeg: this.at(new Date(rise)).azDeg, setAzDeg: this.at(new Date(set)).azDeg,
            // 肉眼で見えるのは、ISS に日が当たり、地上は暗いとき
            visible: top.sunlit && this.sunElevationDeg(mid) < -6,
          });
        }
        rise = null;
      }
      prevMs = t; prevEl = e;
    }
    return out;
  }

  // 通過中の道筋（方向の列）。空に線を引くのに使う。
  track(fromDate, toDate, stepS = 10) {
    const pts = [];
    for (let t = fromDate.getTime(); t <= toDate.getTime(); t += stepS * 1000) {
      const p = this.at(new Date(t));
      if (p) pts.push({ t, azDeg: p.azDeg, elDeg: p.elDeg });
    }
    return pts;
  }
}
