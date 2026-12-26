# ステップ3：モデル

## 目的

NASA の ISS モデルを、関節ごとに回せる glTF にする。テレメトリとつなぐのはステップ4。

## 元のモデル

- NASA 公式 GitHub `nasa/NASA-3D-Resources` の
  `3D Models/International Space Station (ISS) (D) (IGOAL)/International Space Station (ISS).glb`
- 作者：NASA JSC のグラフィックス部門（IGOAL）。書き出しは Blender の glTF 出力（v4.2.57）。
- コミット `412a38cd18b16b216d53bec14b81488a795ba8c0`（2025-03-20）、95,875,648 バイト、
  git の blob ハッシュ `c838f9ad22073d92e6caebe72ecb7dd8053cf942`。
- 利用条件：リポジトリの README では著作権なしで自由に使える。ただし NASA の利用指針により、機関のロゴ（モデルに描かれている）の使い方は制限される。配布するなら、その前にロゴを消すか確かめる。

取り方（`model/source/` は git に入れない）：

```sh
mkdir -p model/source
curl -fL -o model/source/iss-igoal.glb "https://raw.githubusercontent.com/nasa/NASA-3D-Resources/412a38cd18b16b216d53bec14b81488a795ba8c0/3D%20Models/International%20Space%20Station%20(ISS)%20(D)%20(IGOAL)/International%20Space%20Station%20(ISS).glb"
git hash-object model/source/iss-igoal.glb   # → c838f9ad22073d92e6caebe72ecb7dd8053cf942
node model/fix-glb.mjs model/source/iss-igoal.glb model/dist/iss.glb
```

## 分かったこと

- 中身：部品 588、三角形 271 万、材質 49、画像 220。形のデータは Draco 圧縮。
- **関節は最初から分かれていた。** 回転の中心も関節の位置にある。Blender での作業は要らない。
- 単位はインチ。

| テレメトリ | 部品の名前 | 回す軸（部品の座標） |
|---|---|---|
| SARJ 左舷・右舷 | `PORT_ALPHA_ROT`・`STBD_ALPHA_ROT` | Z |
| BGA 2A・4A（左舷、P4） | `PORT_BETA_ROT_2A`・`_4A` | Z |
| BGA 2B・4B（左舷、P6） | `PORT_BETA_ROT_2B`・`_4B` | Z |
| BGA 1A・3A（右舷、S4） | `STBD_BETA_ROT_1A`・`_3A` | Z |
| BGA 1B・3B（右舷、S6） | `STBD_BETA_ROT_1B`・`_3B` | Z |
| TRRJ 左舷・右舷 | `PORT_TRRJ_GAMMA_ROT`・`STBD_TRRJ_GAMMA_ROT` | X |

対応は `web/src/iss/model-joints.js` に置いた。軸は、ほかの 2 つのプロジェクト（maximvs101/iss-live、slklnarnv/orbital、どちらも MIT）の結論とも一致する。

## 直したところ（`model/fix-glb.mjs`）

1. **鏡像**：根 `SSREF_IGOAL` の拡大率が (−0.00258, −0.00258, −0.00258) で、表示が実物の鏡像になっていた。中のデータ（SSREF：前 +X、右舷 −Z、天底 +Y）は正しい。根を X 軸まわり 180° の回転と拡大率 0.0254（インチ → メートル）に置き換えた。表示の座標は **+X 前、+Y 天頂、+Z 右舷**。
   - ほかにも拡大率が負の部品が 7 つある（JEM のカメラなど）。これは左右対称の部品を使い回したもので、そのままにした。
2. **重い**：220 枚の画像のうち 110 枚は、WebP 版と同じ画像の PNG 版（61 MB）。PNG を消して WebP だけにした（`EXT_texture_webp` を必須にする。Chrome と three.js は読める）。
3. **半透明**：半透明の材質 19 個のうち、色の画像に透明がないと分かる 1 個を不透明にした。残り 18 個は画像に透明の印があるので、そのまま。

結果：95.9 MB → 34.7 MB。変換は 0.1 秒以内。試験は `node --test model/test/`（6 個）。

## Chrome での確認（2026-12-26、`web/model.html`）

- 読み込み 2.1 秒、三角形 2.71 M、約 54 fps（Mac mini の Chrome、ウィンドウ 968×687）。
- 大きさ 73.4 × 30.6 × 99.3 m（X × Y × Z）。実物（約 109 × 73 m）に近い。トラスの方向が Z、パネルの幅が X。
- 向き：Node1 → US Lab → Node2 → PMA2 が +X に並ぶ。Columbus は +Z（右舷）、きぼうは −Z（左舷）。Z1 は上、キューポラと MLM は下。根の行列式は正。→ 鏡像は直った。
- 12 関節すべてがスライダーで回った。

## 残したこと

- **角度の向きと 0° の位置**：テレメトリの角度をモデルにどう当てるかは、実データと見比べないと決まらない（ステップ4）。ほかのプロジェクトの値は鏡像のモデルに合わせたものなので、そのまま使えない。
- **描画の速さ**：平面の画面では約 54 fps。立体視（左右 2 回描く）で足りるかは、ステップ5で測る。足りなければ細かい部品を間引く。
- **ロゴ**：配布するなら、その前に確かめる。
- **残りの半透明 18 個**：本当に透けるかは、画像を開かないと分からない。描画順で困ったら見直す。
