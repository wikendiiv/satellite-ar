// ブリッジ（posebridge）から頭の姿勢を受け取る。メッセージの形は docs/bridge-design.md のとおりで、ここでは変えない。
export class HeadPose extends EventTarget {
  constructor({ port = 8765, predictS = 0 } = {}) {
    super();
    this.port = port;
    this.predictS = predictS;
    this.latest = null; // { t, position, quaternion, status, predict, at }
    this.hello = null;
    this.device = null;
    this.connected = false;
    this.pongs = [];
    this.arrivals = [];
    this._connect();
    setInterval(() => this._send({ type: "ping", id: performance.now() }), 500);
  }

  _connect() {
    const ws = (this.ws = new WebSocket(`ws://127.0.0.1:${this.port}/`));
    ws.onopen = () => {
      this.connected = true;
      if (this.predictS > 0) this.setPredict(this.predictS);
      this.dispatchEvent(new Event("change"));
    };
    ws.onclose = () => {
      this.connected = false;
      this.dispatchEvent(new Event("change"));
      setTimeout(() => this._connect(), 2000);
    };
    ws.onmessage = (e) => {
      const at = performance.now();
      const m = JSON.parse(e.data);
      if (m.type === "pose") {
        m.at = at;
        this.latest = m;
        this.arrivals.push(at);
        if (this.arrivals.length > 600) this.arrivals.splice(0, 300);
      } else if (m.type === "pong") {
        this.pongs.push({ rtt: at - m.id, offset: m.t - (m.id + (at - m.id) / 2) / 1000 });
        if (this.pongs.length > 40) this.pongs.shift();
      } else if (m.type === "hello") {
        this.hello = m;
        this.dispatchEvent(new Event("change"));
      } else if (m.type === "device") {
        this.device = m;
        this.dispatchEvent(new Event("change"));
      }
    };
  }

  _send(obj) { if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(obj)); }
  setPredict(seconds) { this.predictS = seconds; this._send({ type: "predict", seconds }); }
  recenter() { this._send({ type: "recenter" }); }

  // ブリッジの時計とブラウザの時計の差（往復がいちばん短い ping から求める）
  offset() { return this.pongs.reduce((b, p) => (p.rtt < b.rtt ? p : b), { rtt: Infinity, offset: NaN }).offset; }

  // 描画する時点で、使う姿勢を読んでからどれだけたったか（ミリ秒）。先読みの分は含めない。
  ageMs(nowMs = performance.now()) {
    const off = this.offset();
    if (!this.latest || !Number.isFinite(off)) return NaN;
    return (nowMs / 1000 + off - this.latest.t) * 1000;
  }

  rateHz(nowMs = performance.now()) { return this.arrivals.filter((t) => nowMs - t < 1000).length; }
}
