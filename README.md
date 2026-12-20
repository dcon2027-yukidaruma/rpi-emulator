# Raspberry Pi GPIO エミュレーター

Raspberry Pi 4 の QEMU ゲストと、ユキミルのセンサー配線を編集できる作業台です。実機用アプリの実行と、7種類の配線・模擬応答の確認に使います。

## Docker Compose で起動

```bash
git clone https://github.com/dcon2027-yukidaruma/rpi-emulator.git
cd rpi-emulator
sh ./scripts/start-pi4
```

ブラウザーで [127.0.0.1:4173](http://127.0.0.1:4173) を開きます。ホスト側の公開先はローカルループバックです。ポートを変える場合は `EMU_PORT=4180 sh ./scripts/start-pi4` を使います。

初回は SHA-256 を固定した Raspberry Pi OS Lite 64-bit の公式イメージ（2026-12-11、約524 MiB）を取得します。準備には Docker ホストの空き容量が一時的に6 GiB以上必要です。展開は疎なファイルに行い、最後に4 GiBの仮想容量を持つ圧縮 QCOW2 に変換して、一時ファイルとダウンロードを削除します。OS や SD イメージを Docker イメージや GitHub Releases に同梱しません。

## 配線の操作

1. センサーを追加するときは、上部の「部品を追加」から選びます。部品は上部をつかんで移動でき、接続済みの線も追従します。矢印キーでも部品を移動できます。
2. センサーの端子を GPIO ピンへドラッグします。端子と GPIO を順にクリックしても接続できます。端子の接続先を変えると前の接続が置き換わります。使用中の GPIO は、元の信号線を外すと選べるようになります。Esc で接続操作や部品の移動を取り消せます。
3. キャンバスの背景をドラッグすると視点を移動できます。ホイールでポインターの位置を基準に拡大・縮小できます。左下の表示操作で倍率を変えたり全体表示に戻したりできます。キャンバスにフォーカスすると、矢印キーで視点を移動し、+、−、0 キーで表示を操作できます。
4. 「配線を検証」で各センサーのピン割り当てと模擬応答を確認します。部品の端子には接続中の GPIO を表示し、詳細パネルで指定 GPIO、応答値、誤配線の理由を確認できます。

最初は正常配線です。「配線プリセット」で空の作業台、断線、UART の逆接、応答異常に切り替えられます。「配線の詳細」で信号線を外したり、応答を JSON で変更したりできます。右上から配線 JSON を読み込み・保存できます。ライト／ダーク表示はシステムの外観設定に連動します。

## Raspberry Pi OS 上で実機用アプリを起動する

「Pi 4 で UART 計測・保存」をクリックすると、QEMU の `raspi4b` が公式の Raspberry Pi OS Lite を起動します。ゲストの Python が公開 wheel の `yukimiru read --sensor uart` を実行し、実機用 `PiReader` がゲスト内の UART デバイスに送る SEN0598 の要求バイトを QEMU がホストへ転送します。ホストは正常な TX/RX 配線で応答を設定している場合だけ、設定されたフレームを UART に返します。逆接・未接続の場合、ゲストの実機用アプリは応答タイムアウトを報告します。

Web 側の管理通信はローカルの仮想 USB シリアルを使います。計測前にゲストの時計をホストの時刻に合わせます。結果の JSON は Raspberry Pi OS が起動した microSD の ext4 に書かれます。右側の「microSD」でゲストからファイルを読み出せます。JSON にはゲストのモデル名、OS、起動 ID、ルートデバイスと UART デバイスを記録します。Docker の名前付きボリューム `pi4` が QCOW2 を保持するため、コンテナを再作成しても結果を取り出せます。

ゲストとつないだセンサーは SEN0598（UART）です。ADS1115、DS18B20、HX711、HC-SR04、AM2302 は「配線を検証」で模擬応答を確認できます。この操作では Raspberry Pi OS の起動や microSD への書き込みは発生しません。電源・GND は位置参照として表示します。

## 対応部品

| 部品 | BCM GPIO |
| --- | --- |
| ADS1115（曲げセンサー2本と RPR-220） | SDA 2、SCL 3 |
| DS18B20 | DATA 4 |
| DFRobot SEN0598 水中超音波 | Pi 側 TX 14、RX 15 |
| HX711／10 kg | DT 13、SCK 19 |
| HX711／5 kg | DT 5、SCK 6 |
| HC-SR04 | TRIG 23、ECHO 24 |
| AM2302 | DATA 17 |

v0.3.2 の HX711 は配線担当者の資料に合わせています。保存済みの配線JSONは5 kg用と10 kg用の信号線を上表の割り当てに合わせてから検証してください。

検証対象は信号線の割り当て・重複、仮想センサーの応答、値の変換と境界です。電源と GND は位置参照として表示します。実機の電圧、レベル変換、波形および物理的な測定精度は実機試験で確認します。SEN0598 は4バイトの距離応答を認識し、チェックサムと 20–3000 mm の範囲を検証します。[DFRobot の通信仕様](https://wiki.dfrobot.com/sen0598/docs/18120)

## CLI と開発

Python 3.13 と uv を使います。

```bash
uv sync --locked
uv run rpi-emulator pins
uv run rpi-emulator simulate --preset miswired --json
uv run rpi-emulator example > wiring.json
uv run rpi-emulator simulate --scenario wiring.json --sensor uart
uv run rpi-emulator capture --scenario wiring.json --sd .micro-sd --json
```

CLI の `simulate` と `capture` はホスト上で動く配線検証です。CLI の `capture` は JSON を `--sd` で指定したホストのディレクトリに書き込み、既定は `.micro-sd` です。

従来の仮想配線 JSON はそのまま読み込めます。エミュレーターは [yukimiru-client](https://github.com/dcon2027-yukidaruma/yukimiru-client) のリリース wheel を固定バージョンとハッシュで取得し、`yukimiru.sensors` の BCM ピン定義、`Reader`、読み取り・デコード処理を直接使います。製品側は実 GPIO を使う `PiReader` を渡し、このリポジトリは仮想配線を使う `Emulator` を渡します。Raspberry Pi OS 上の実行では、配布済みの実機用 CLI をゲスト内から呼び出します。

フロントエンドの開発では、先にルートで `sh ./scripts/start-pi4` を起動し、別の端末で `cd web && npm ci && npm run dev` を実行します。Vite の `/api` はローカルの Docker Compose に転送します。ホストに `qemu-system-aarch64`、`qemu-img`、`mcopy`、`fdtput` がある場合は `uv run python -m rpi_emulator.pi4_image` で `.pi4` を準備し、`uv run python -m rpi_emulator.server --port 4173` でも起動できます。

## CI/CD と配布

GitHub Actions は、整形、lint、型チェック、ビルド、Python と Web のテストを実行します。Pi 4 のキャッシュにはゲストを初回起動する前の microSD とカーネルを保存します。OS の定義、ゲストブリッジ、Dockerfile またはランナーのアーキテクチャが変わると再準備し、各ジョブはキャッシュのコピーを専用ボリュームで使います。計測結果はそのボリュームに保存されます。

Web のテストは、単体・結合・E2E ごとに文・分岐・関数・行がそれぞれ80%以上必要です。単体は Vitest、結合はブラウザーから Python API まで、E2E はさらに Pi OS ゲストの UART と microSD まで実行します。結合では microSD と UART の応答をテスト内で制御し、読み込み失敗と再試行を検証します。ブラウザーの実行カバレッジは Vite のソースマップで TypeScript に戻し、各スイートのレポートを `web/coverage/` に出力します。

起動済みの Docker Compose を使って、`web/` で次を実行できます。

```bash
npm ci
npx playwright install chromium
npm run test:coverage
npm run test:integration
npm run test:e2e
```

[yukimiru-client の CI](https://github.com/dcon2027-yukidaruma/yukimiru-client/actions) は、テスト対象のコミットから作った wheel を仮想 USB シリアルでゲストへ渡します。その wheel で SEN0598 の通常値・応答タイムアウト・下限値を計測し、microSD への保存と読み戻しを検証します。

全チェックを通過した `main` では、テスト済みの Web ファイルと Python wheel を GitHub Releases に配布します。配布アーカイブの展開先で、Python 3.13 の仮想環境を作成してオフラインでインストールできます。

```bash
python3.13 -m venv .venv
.venv/bin/pip install --no-index --find-links wheels rpi-emulator
.venv/bin/python -m rpi_emulator.pi4_image --state .pi4
.venv/bin/python -m rpi_emulator.server --static site --port 4173 --pi4 .pi4
```
