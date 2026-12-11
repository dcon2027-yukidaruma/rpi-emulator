import { expect, test } from "./fixtures";

test("passes the prepared wiring to capture and recovers from a missing recorded file", async ({
  page,
}) => {
  const current = {
    name: "current.json",
    size: 120,
    modified_at: "2026-12-12T00:01:00Z",
  };
  const older = {
    name: "older.json",
    size: 100,
    modified_at: "2026-12-12T00:00:00Z",
  };
  const record = {
    recorded_at: current.modified_at,
    readings: { uart: { status: "ok", values: { distance_mm: 20 } } },
    guest: { model: "Raspberry Pi 4 Model B", root_device: "/dev/mmcblk1p2" },
  };
  await page.route("**/api/capture", (route) => {
    expect(route.request().postDataJSON().sensors.uart).toEqual({
      pins: { tx: 14, rx: 15 },
      sample: "ff 00 14 13",
    });
    return route.fulfill({ status: 201, json: { ...record, file: current } });
  });
  await page.route("**/api/sd", (route) =>
    route.fulfill({ json: { files: [current, older] } }),
  );
  await page.route("**/api/sd/older.json", (route) =>
    route.fulfill({
      json: { ...record, readings: { uart: { status: "read_error" } } },
    }),
  );
  await page.route(
    "**/api/sd/older.json",
    (route) =>
      route.fulfill({
        status: 404,
        json: { error: "保存ファイルが見つかりません。" },
      }),
    { times: 1 },
  );
  await page.goto("/");
  await page.getByRole("button", { name: "SEN0598 を選択または移動" }).click();
  await page.getByLabel("仮想センサーの応答（JSON）").fill('"ff 00 14 13"');
  await page.getByRole("button", { name: "応答を反映" }).click();
  await page.getByRole("button", { name: "配線を検証" }).click();
  await expect(page.getByLabel("選択中のセンサー結果")).toContainText(
    '"distance_mm": 20',
  );
  await page.getByRole("button", { name: "Pi 4 で UART 計測・保存" }).click();
  const storage = page.getByRole("region", { name: "Pi 4 の microSD" });
  const preview = storage.getByLabel("保存した計測データ");
  await expect(preview).toContainText('"distance_mm": 20');
  const list = storage.getByLabel("保存した計測ファイル");
  await list.selectOption(older.name);
  await expect(storage.getByRole("alert")).toHaveText(
    "保存ファイルが見つかりません。",
  );
  await storage.getByRole("button", { name: "再試行" }).click();
  await expect(preview).toContainText('"status": "read_error"');
  await list.selectOption(current.name);
  await expect(preview).toContainText('"distance_mm": 20');
});
