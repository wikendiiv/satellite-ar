# satellite-ar — 人工衛星AR（図鑑EX 第1弾：ISS）

ISS を実際の姿勢と太陽電池パネル角で動かし、VITURE Luma Ultra に枠なし・立体視で重ねて表示する。
技術選定の詳細は [docs/tech-selection.md](docs/tech-selection.md)。

## 構成

```
VITURE Glasses SDK ─USB─→ bridge/（常駐・WebSocket）─ws://localhost─→ web/（Three.js・SBS）→ Luma Ultra
CelesTrak / ISS テレメトリ（Lightstreamer）───────────────────────────→ web/
```

| フォルダ | 中身 |
|---|---|
| `bridge/` | SDK で頭の姿勢（6DoF）を読み、WebSocket で流す常駐プロセス（C か Rust） |
| `web/` | Three.js の描画、テレメトリ購読、SGP4 計算 |
| `model/` | ISS モデルの元データ（Blender）と書き出した glTF |
| `docs/` | 設計・技術選定 |
| `notes/` | 計測ログ、調査メモ |

## 姿勢メッセージ（bridge → web）

```json
{ "type": "pose", "t": 0, "position": [0, 0, 0], "quaternion": [0, 0, 0, 1], "status": 0, "predict": 0 }
```

- 最初の形 `{ t, position, quaternion }` に `type`・`status`・`predict` を足した。詳しくは [docs/bridge-design.md](docs/bridge-design.md)。

## 動かし方（bridge/）

```sh
cd bridge && make        # posecap（記録）と posebridge（ブリッジ）をビルド
make test                # グラスなしで WebSocket まわりを試験
./build/posebridge       # 姿勢を ws://127.0.0.1:8765 で流す（--fake でグラスなし）
./build/dispmode 3d90    # グラスを 3840×1200@90 の立体視モードに（2d で戻す。ブリッジの起動前に使う）
python3 -m http.server 8000 -b 127.0.0.1 -d ../web   # → http://127.0.0.1:8000/bridge-test.html
```

- posecap と posebridge は同時に使えない（どちらもグラスを開くため）。
- ブリッジを動かしたまま記録するときは `node tools/ws-record.mjs`、遅れを測るときは `node tools/ws-probe.mjs`。

## 動かし方（web/）

```sh
cd web && npm install    # 初回だけ（Lightstreamer のクライアント、three.js、satellite.js）
cp local-config.example.js local-config.js   # 空モードで使う場所（git に入らない）
npm run serve            # → http://127.0.0.1:8000/telemetry.html（ISS テレメトリ）
                         #   http://127.0.0.1:8000/model.html（ISS モデルと関節）
                         #   http://127.0.0.1:8000/iss.html（テレメトリ連動の ISS）
                         #   http://127.0.0.1:8000/ar.html（グラス用。分解・カード・コントローラー操作つき。?mode=mono で机でも見られる）
                         #   http://127.0.0.1:8000/sky.html（空モード。ブリッジは --dof 3 で起動）
                         #   http://127.0.0.1:8000/mock-explode.html（分解と図鑑カードの、机の画面用モック）
npm test                 # データ層の試験（配信にはつながない）
```

## モデルの用意（model/）

元のモデル（96 MB）はリポジトリに入れていない。取り方は [notes/step3-model.md](notes/step3-model.md)。

```sh
node model/fix-glb.mjs model/source/iss-igoal.glb model/dist/iss.glb   # 鏡像と重複を直す（web/model から見える）
node --test model/test/                                                # 変換の試験
```

## 進め方

- [x] 1. SDK の検証：ブリッジの雛形、姿勢ログでブレとズレを計測（グラスのみ）→ 手順と結果は [notes/step1-measurement.md](notes/step1-measurement.md)
- [x] 2. テレメトリの確認：ブラウザで ISS のクォータニオンとパネル角を表示（グラス不要）→ [notes/step2-telemetry.md](notes/step2-telemetry.md)（ISS の配信が止まっていたので、実データの確認は戻ってから。止まっている間は近似で動く）
- [x] 3. モデル：NASA の ISS モデルを関節ごとに分けて glTF に → [notes/step3-model.md](notes/step3-model.md)（NASA の IGOAL 版が分割済みだったので、Blender は使わずスクリプトで直した）
- [x] 4. 統合：テレメトリ連動の ISS を平面の画面で表示 → [notes/step4-integration.md](notes/step4-integration.md)（BGA と TRRJ の角度の当て方は仮。配信が戻ってから合わせる）
- [x] 5. AR 化：ブリッジの姿勢をつなぎ、SBS で立体視 → [notes/step5-ar.md](notes/step5-ar.md)
- [x] 6. 空モード：北の向きのキャリブレーションと SGP4 による配置 → [notes/step6-sky.md](notes/step6-sky.md)
- [x] 7. 分解できる図鑑：広げて、選んで、カードを読む。ゲームコントローラーで操作 → [notes/hand-mock.md](notes/hand-mock.md)、[notes/explode-ar.md](notes/explode-ar.md)

## ライセンス

このリポジトリのコードは MIT（[LICENSE](LICENSE)）。次のものは入っておらず、それぞれの条件に従う。

- VITURE Glasses SDK：VITURE のライセンスにより公開できない。各自で VITURE の開発者サイトから入手して `bridge/vendor/` に置く。
- NASA の ISS モデル：NASA 3D Resources から各自で取る（[notes/step3-model.md](notes/step3-model.md)）。NASA のロゴの使い方は NASA の利用指針に従う。
