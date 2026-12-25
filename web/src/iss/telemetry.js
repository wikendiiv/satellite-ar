// ISS のテレメトリを Lightstreamer で購読する。描画からは、このクラスのイベントと state だけを使う。

import { LightstreamerClient, Subscription } from "lightstreamer-client-web";
import { ALL_ITEMS } from "./items.js";
import { applyUpdate, createState, current } from "./telemetry-state.js";

// NASA の ISSLive サイトは終わったが、この配信は続いている（ISS Mimic も同じ所から受けている）。
export const DEFAULT_SERVER = "https://push.lightstreamer.com";
export const DEFAULT_ADAPTER_SET = "ISSLIVE";
const FIELDS = ["TimeStamp", "Value", "Status.Class"];

export class IssTelemetry extends EventTarget {
  constructor({ server = DEFAULT_SERVER, adapterSet = DEFAULT_ADAPTER_SET, items = ALL_ITEMS } = {}) {
    super();
    this.state = createState();
    this.client = new LightstreamerClient(server, adapterSet);
    // 回線が遅いと見なされたときに、サーバーが更新を間引かないようにする。
    this.client.connectionOptions.setSlowingEnabled(false);
    this.client.addListener({
      onStatusChange: (status) => {
        this.state.connection = status;
        this.dispatchEvent(new CustomEvent("status", { detail: status }));
      },
    });
    this.subscription = new Subscription("MERGE", items, FIELDS);
    this.subscription.setRequestedSnapshot("yes");
    this.subscription.setRequestedMaxFrequency("unlimited");
    this.subscription.addListener({
      onItemUpdate: (u) => {
        const it = applyUpdate(this.state, {
          id: u.getItemName(),
          value: u.getValue("Value"),
          timeStamp: u.getValue("TimeStamp"),
          statusClass: u.getValue("Status.Class"),
          receivedMs: Date.now(),
          snapshot: u.isSnapshot(),
        });
        this.dispatchEvent(new CustomEvent("item", { detail: it }));
      },
      onSubscriptionError: (code, message) => {
        this.dispatchEvent(new CustomEvent("error", { detail: { code, message } }));
      },
    });
  }

  start() {
    this.client.connect();
    this.client.subscribe(this.subscription);
  }

  stop() {
    this.client.unsubscribe(this.subscription);
    this.client.disconnect();
  }

  // 描画が毎フレーム読む値。配信が止まっていても、近似で埋めて返す。
  current(nowMs = Date.now()) {
    return current(this.state, nowMs);
  }
}
