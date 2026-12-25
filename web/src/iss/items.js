// ISSLive（Lightstreamer の ISSLIVE アダプタ）の項目名。
// 意味と単位は、Lightstreamer の ISSLive 例にある PUIList.xml による。

// 地上との通信の状態と時刻。Status.Class が "24" なら通信中（ISS Mimic と同じ判定）。
export const TIME_ITEM = "TIME_000001";

// LVLH（進行方向と地球方向が基準）に対する ISS の姿勢。四元数の成分 0〜3 で、成分 0 がスカラー。
export const ATTITUDE_ITEMS = ["USLAB000018", "USLAB000019", "USLAB000020", "USLAB000021"];

// 関節の角度（度）。SARJ は翼全体、BGA は翼 1 枚ずつ、TRRJ はラジエーターを回す。
export const JOINT_ITEMS = [
  { key: "sarjPort", id: "S0000004", label: "SARJ 左舷" },
  { key: "sarjStbd", id: "S0000003", label: "SARJ 右舷" },
  { key: "bga2A", id: "P4000007", label: "BGA 2A（左舷）" },
  { key: "bga4A", id: "P4000008", label: "BGA 4A（左舷）" },
  { key: "bga2B", id: "P6000008", label: "BGA 2B（左舷）" },
  { key: "bga4B", id: "P6000007", label: "BGA 4B（左舷）" },
  { key: "bga1A", id: "S4000007", label: "BGA 1A（右舷）" },
  { key: "bga3A", id: "S4000008", label: "BGA 3A（右舷）" },
  { key: "bga1B", id: "S6000008", label: "BGA 1B（右舷）" },
  { key: "bga3B", id: "S6000007", label: "BGA 3B（右舷）" },
  { key: "trrjPort", id: "S0000002", label: "TRRJ 左舷（ラジエーター）" },
  { key: "trrjStbd", id: "S0000001", label: "TRRJ 右舷（ラジエーター）" },
];

export const ALL_ITEMS = [TIME_ITEM, ...ATTITUDE_ITEMS, ...JOINT_ITEMS.map((j) => j.id)];
