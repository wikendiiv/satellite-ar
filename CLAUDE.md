# satellite-ar

- 返答は日本語。短く平易に。
- 方針と理由は docs/tech-selection.md が正。変える判断をしたらそこを更新する。
- 実行環境は Mac mini（Apple Silicon）のローカルのみ。グラスは VITURE Luma Ultra を USB-C で接続。
- 層を分けておく：bridge（姿勢）／web（描画・データ）／model（glTF）。姿勢メッセージの形式を勝手に変えない。
- VITURE SDK 本体はリポジトリに入れない（bridge/vendor/ は .gitignore 済み）。
- コードのコメントは「なぜ」だけ書く。
