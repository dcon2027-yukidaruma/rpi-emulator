# Raspberry Pi GPIO エミュレーター

Raspberry Pi 4 と、ユキミルで使用する7種類のセンサーを使った開発用の配線作業台です。Vite、React、shadcn/ui を使っています。ブラウザーと CLI は同じ検証処理と配線 JSON を使います。

## Docker Compose で起動

```bash
git clone https://github.com/dcon2027-yukidaruma/rpi-emulator.git
cd rpi-emulator
docker compose up --build --wait
```

ブラウザーで [127.0.0.1:4173](http://127.0.0.1:4173) を開きます。ホスト側の公開先はローカルループバックです。ポートを変える場合は `EMU_PORT=4180 docker compose up --build --wait` を使います。

## 配線の操作

1. 左の「部品」から、部品をキャンバスへドラッグします。配置された部品は上部をつかんで移動できます。
2. センサーの信号端子を GPIO ピンまでドラッグします。端子を選び、行き先のピンをクリックしても接続できます。端子を選んでいる間は Esc で解除できます。
3. 「検証する」で個別の結果を表示します。部品を選ぶと応答値、誤配線の理由、指定 GPIO が分かります。

最初は正常配線です。「配線プリセット」で空の作業台、断線、UART の逆接、応答異常に切り替えられます。「配線の詳細」で信号線を外したり、応答を JSON で変更したりできます。右上から配線 JSON の読み込み・保存と、ライト／ダークテーマの切り替えができます。

## 対応部品

| 部品 | BCM GPIO |
| --- | --- |
| ADS1115（曲げセンサー2本と RPR-220） | SDA 2、SCL 3 |
| DS18B20 | DATA 4 |
| DFRobot SEN0598 水中超音波 | Pi 側 TX 14、RX 15 |
| HX711／10 kg | DT 5、SCK 6 |
| HX711／5 kg | DT 13、SCK 19 |
| HC-SR04 | TRIG 23、ECHO 24 |
| AM2302 | DATA 17 |

検証対象は信号線の割り当て・重複、仮想センサーの応答、値の変換と境界です。電源と GND は位置参照として表示します。実機の電圧、レベル変換、波形および物理的な測定精度は実機試験で確認します。SEN0598 は4バイトの距離応答を認識し、チェックサムと 20–3000 mm の範囲を検証します。[DFRobot の通信仕様](https://wiki.dfrobot.com/sen0598/docs/18120)

## CLI と開発

Python 3.13 と uv を使います。

```bash
uv sync --locked
uv run rpi-emulator pins
uv run rpi-emulator simulate --preset miswired --json
uv run rpi-emulator example > wiring.json
uv run rpi-emulator simulate --scenario wiring.json --sensor uart
```

従来の仮想配線 JSON はそのまま読み込めます。製品側で Pi の実 GPIO を読むコマンドは [yukimiru-client](https://github.com/dcon2027-yukidaruma/yukimiru-client) にあります。

フロントエンドの開発では、先にルートで `uv run python -m rpi_emulator.server` を起動し、別の端末で `cd web && npm ci && npm run dev` を実行します。Vite 開発サーバーは `/api` をローカルの Python API に転送します。

## CI/CD と配布

GitHub Actions は整形、lint、Python と Web のテスト、Vite の型チェックとビルド、Docker Compose 上での Playwright E2E を実行します。Web はアプリケーションコードの文・行・分岐・関数カバレッジすべてに80%の最低基準を設定しています。テストにはマウスでの配置・移動・接続、断線・逆接、UART 応答の境界、JSON 入出力、テーマ切り替えを含みます。

全チェックを通過した `main` では、テスト済みの Web ファイルと Python wheel を GitHub Releases に配布します。配布アーカイブの展開先で、Python 3.13 の仮想環境を作成してオフラインでインストールできます。

```bash
python3.13 -m venv .venv
.venv/bin/pip install --no-index --find-links wheels rpi-emulator
.venv/bin/python -m rpi_emulator.server --static site --port 4173
```
