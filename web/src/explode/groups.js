// 一番上のモジュールを、機能ごとにまとめる。
// NASA の要素一覧は国別（米国・国際パートナー・トラス）で、機能別の公式の一覧は見つからなかった。
// そこで、部品ごとの公式の役割（catalog.json の出典）をもとに分けた。いくつも役割を持つものは、主な役割の側に入れる。
const ELEMENTS = "https://www.nasa.gov/international-space-station/international-space-station-assembly-elements/";
const TRUSS = "https://www.nasa.gov/international-space-station/integrated-truss-structure/";

export const GROUPS = [
  {
    id: "research", ja: "実験・観測", en: "Research",
    names: ["USLab", "Columbus", "JEM_PM", "JEM_PS", "JEM_EF", "MLM", "AMS"],
    role: "無重力や真空を使う実験と、宇宙や地球の観測をする場所。各国の実験棟、船外の実験台、素粒子の観測装置が入る。",
    how: "米国のデスティニー、欧州のコロンバス、日本のきぼうの 3 つは、中継所のハーモニーを囲むように付いている。ナウカはロシア側の実験室。AMS は人が入らない観測装置で、トラスの上にある。",
  },
  {
    id: "living", ja: "暮らしと運用", en: "Living and Operations",
    names: ["Zvezda_SM", "Node3", "Cupola"],
    role: "乗組員が暮らし、ステーションを動かす場所。寝室、生命維持の装置、トイレ、運動器具、操縦のためのコンピュータや窓がある。",
    how: "ズヴェズダはロシア側の中心で、軌道を変えるエンジンも持つ。トランクウィリティーは空気と水を再生する設備室で、そこに付くキューポラの窓から、ロボットアームの操作や宇宙船の見守りをする。",
  },
  {
    id: "connect", ja: "つなぐ・迎える", en: "Nodes and Docking",
    names: ["Node1", "Node2", "PMA1", "PMA2", "PMA3", "Russian_RSNode_DockingModule", "MRM1", "MRM2"],
    role: "モジュールどうしをつなぎ、宇宙船を迎える場所。人の通路になるほか、電力や空気なども中継する。",
    how: "ユニティは米国側とロシア側の交差点、ハーモニーは 3 つの実験棟をつなぐ中継所。与圧結合アダプタは、規格のちがう結合口を橋渡しする。ロシアの宇宙船は、プリチャル、ラスヴェト、ポイスクなどに着く。ラスヴェトは倉庫と実験室、ポイスクはエアロックも兼ねる。",
  },
  {
    id: "airlock", ja: "船外への出入口", en: "Airlocks",
    names: ["Airlock", "Bishop_Airlock"],
    role: "空気を逃がさずに、人や物を宇宙空間へ出し入れする部屋。",
    how: "人が通るのはクエスト、物だけを通すのはビショップ。ロシア側の出入口はポイスクが兼ねている（「つなぐ・迎える」に入れた）。",
  },
  {
    id: "storage", ja: "船内の倉庫", en: "Pressurized Storage",
    names: ["Zarya_FGB", "PMM", "BEAM"],
    role: "食料、消耗品、予備品などを、空気のある所にしまう場所。",
    how: "どれも、はじめから今の形の倉庫だったわけではない。ザーリャは最初に届いて電力や姿勢制御を受け持ち、レオナルドはシャトルで荷物を運ぶ箱、ビームは膨らむ壁の試験用だった。",
  },
  {
    id: "platform", ja: "船外の荷物台", en: "External Stowage and Logistics",
    names: ["ESP1", "ESP2", "ESP3", "ELC_1", "ELC_2", "ELC_3", "ELC_4"],
    role: "壊れたときにすぐ交換できるよう、予備の部品を船外に置いておく台。",
    how: "保管台（ESP）は予備品の置き場。荷物台（ELC）は、観測装置に電気とデータを渡す場所も持つ。ESP-1 はデスティニー、ESP-2 はクエストの脇にあり、ESP-3 と ELC はトラスに付いている。",
  },
  {
    id: "power", ja: "発電", en: "Electrical Power",
    names: ["Truss_P3", "Truss_P4", "Truss_P6", "Truss_S3", "Truss_S4", "Truss_S6"],
    role: "太陽の光で電気を作り、ためて、ステーション全体へ送る。",
    how: "発電所は P4・P6・S4・S6 の 4 つで、左右に 2 つずつある。それぞれが太陽電池の翼 2 枚と蓄電池、専用の放熱板を持つ。P3 と S3 の大きな回転継手が、そこから外側をまるごと回して、翼を太陽へ向け続ける。",
    sources: [TRUSS],
  },
  {
    id: "cooling", ja: "冷却", en: "Thermal Control",
    names: ["Truss_S1", "Truss_P1"],
    role: "機器と人が出す熱を集めて、宇宙へ捨てる。",
    how: "S1 と P1 が 1 系統ずつ受け持つ。中を流れるアンモニアが熱を運び、3 組ずつの大きな放熱板から赤外線として放つ。",
    sources: [TRUSS],
  },
  {
    id: "structure", ja: "骨組みと姿勢", en: "Structure and Attitude Control",
    names: ["Truss_S0", "Z1", "Truss_P5", "Truss_S5"],
    role: "ステーションを支える背骨。向きを保つジャイロと、通信のアンテナもここにある。",
    how: "S0 が真ん中で、左右のトラスと人が入る区画を結ぶ。P5 と S5 は発電所の間をあける短い継ぎ。Z1 はジャイロ 4 台で、燃料を使わずに姿勢を保つ。",
    sources: [TRUSS],
  },
  {
    id: "robotics", ja: "ロボット", en: "Mobile Servicing System",
    names: ["MT", "SSRMS_SH_LEE", "SPDM"],
    role: "荷物を運び、部品を交換し、船外活動の飛行士を助ける。",
    how: "台車がトラスのレールを走ってカナダアーム2を作業場所へ運び、デクスターが細かい交換作業をする。きぼうのアームとナウカの欧州アーム（ERA）は、それぞれのモジュールの中にある。",
    sources: ["https://www.nasa.gov/international-space-station/mobile-servicing-system/"],
  },
];

export const GROUP_NOTE = "分け方：機能別の公式の一覧は見つからなかったので、部品ごとの公式の役割をもとに、この図鑑で分けたもの";

// リストと注目に使う「まとまり」。モデルの木には入れない（広げ方と組み立て史は、モジュール単位のまま）
export function buildGroups(tree) {
  const rest = new Set(tree.children);
  const make = (g, children) => {
    for (const c of children) rest.delete(c);
    const card = { label: g.ja, ja: g.ja, en: g.en, role: g.role, how: g.how, sources: g.sources ?? [ELEMENTS], note: GROUP_NOTE, known: true };
    const it = { kind: "func", name: `group:${g.id}`, parent: tree, children, card, meshes: children.flatMap((c) => c.meshes ?? []) };
    for (const c of children) c.group = it;
    return it;
  };
  const out = GROUPS.map((g) => make(g, tree.children.filter((c) => g.names.includes(c.name))));
  if (rest.size) out.push(make({ id: "other", ja: "その他", en: "Others", role: "まだ分けていないもの。", how: "" }, [...rest]));
  return out.filter((g) => g.children.length);
}
