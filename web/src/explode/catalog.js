// 図鑑カードの中身を引く。文章と数字は catalog.json にあり、1 件ごとに裏を取った出典が付いている。
// guess は、部品名とその装置の対応を、名前・形・位置から推定したもの。labels は、1 枚を複数の部品で使うときのリストの名前。
// name / names はモデルのノード名（three.js が "." などを取り除いたあと）、re は小物の種類ごとの正規表現。
import DATA from "./catalog.json" with { type: "json" };

export const CATALOG = {};
const PATTERNS = [];
for (const e of DATA) {
  for (const n of e.names ?? (e.name ? [e.name] : [])) CATALOG[n] = e;
  if (e.re) PATTERNS.push([new RegExp(e.re), e]);
}

const WORDS = [
  ["Handrails", "手すり"], ["HandRails", "手すり"], ["Handrail", "手すり"], ["Antennas", "アンテナ"], ["Antenna", "アンテナ"],
  ["Cameras", "カメラ"], ["Camera", "カメラ"], ["Connectors", "コネクタ"], ["Misc", "その他"], ["DockingTargets", "ドッキング目標"],
  ["DockingTarget", "ドッキング目標"], ["Hatches", "ハッチ"], ["TransferHatch", "ハッチ"], ["Shutter", "窓のシャッター"],
  ["Cover", "カバー"], ["Site", "取付場所"], ["Straps", "ベルト"], ["SunSensors", "太陽センサ"], ["Decals", "表示"],
  ["Payload", "実験装置"], ["Details", "細部"],
];

// カードのないパーツの名前を、親の名前を外して読みやすくする
export function partLabel(name, parentName = "") {
  let n = name.replace(/__body$/, "");
  if (name.endsWith("__body")) return "本体";
  if (parentName && n.startsWith(parentName + "_")) n = n.slice(parentName.length + 1);
  n = n.replace(/^Details_/, "").replace(/_Details_/, "_");
  for (const [en, ja] of WORDS) if (n.startsWith(en)) return `${ja}${n.slice(en.length).replace(/^_?/, " ").trimEnd()}`.trim();
  return n.replace(/_/g, " ");
}

const find = (name) => CATALOG[name] ?? PATTERNS.find(([re]) => re.test(name))?.[1];

// label はリスト用の短い名前、ja はカードの見出し
export function cardFor(item) {
  const parentName = item.parent?.name ?? "";
  const parent = CATALOG[parentName];
  if (item.kind === "body") {
    const base = find(item.name.replace(/__body$/, ""));
    return base ? { ...base, label: "本体", ja: `${base.ja} の本体`, known: true } : plain(item, parent, "本体");
  }
  const own = CATALOG[item.name];
  // 同じ装置の「細部」は、親と同じ説明になるので名前だけ分ける
  if (own?.labels?.[item.name]) return { ...own, label: own.labels[item.name], known: true };
  if (own && own === parent) return { ...own, label: "細部", ja: `${own.ja} の細部`, known: true };
  if (own) return { ...own, label: shortName(own.ja), known: true };
  const label = partLabel(item.name, parentName);
  const hit = find(item.name);
  if (hit) return { ...hit, label: /[ぁ-んァ-ヶ一-龠]/.test(label) ? label : shortName(hit.ja), of: parent?.ja, known: true };
  return plain(item, parent, label);
}
const shortName = (ja) => ja.replace(/（.*/, "");
function plain(item, parent, label) {
  return { label, ja: label, en: item.name.replace(/__body$/, "").replace(/_/g, " "), country: null, year: null, of: parent?.ja, known: false };
}
