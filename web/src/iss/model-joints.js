// テレメトリの関節と、NASA モデル（IGOAL 版）の回転部品の対応。
// 回転の中心はモデルの側で、すでに関節の位置に置かれている。軸は部品自身の座標で、SARJ と BGA は Z、TRRJ は X。
// 角度の向き（sign）と 0° の位置（zeroDeg）は、実データと見比べるまで決められない（ステップ4）。
export const MODEL_JOINTS = {
  sarjPort: { node: "PORT_ALPHA_ROT", axis: "z" },
  sarjStbd: { node: "STBD_ALPHA_ROT", axis: "z" },
  bga2A: { node: "PORT_BETA_ROT_2A", axis: "z" },
  bga4A: { node: "PORT_BETA_ROT_4A", axis: "z" },
  bga2B: { node: "PORT_BETA_ROT_2B", axis: "z" },
  bga4B: { node: "PORT_BETA_ROT_4B", axis: "z" },
  bga1A: { node: "STBD_BETA_ROT_1A", axis: "z" },
  bga3A: { node: "STBD_BETA_ROT_3A", axis: "z" },
  bga1B: { node: "STBD_BETA_ROT_1B", axis: "z" },
  bga3B: { node: "STBD_BETA_ROT_3B", axis: "z" },
  trrjPort: { node: "PORT_TRRJ_GAMMA_ROT", axis: "x" },
  trrjStbd: { node: "STBD_TRRJ_GAMMA_ROT", axis: "x" },
};
