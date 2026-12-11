import { readFile } from "node:fs/promises";
import { expect, test } from "./fixtures";

test("boots Raspberry Pi OS, runs the product over UART, and reads the guest microSD", async ({
  page,
}) => {
  test.setTimeout(300_000);
  await page.goto("/");
  const run = page.getByRole("button", { name: "Pi 4 で UART 計測・保存" });
  const preview = page.getByLabel("保存した計測データ");
  const list = page.getByLabel("保存した計測ファイル");

  await run.click();
  await expect(page.getByText("計測結果を保存しました")).toBeVisible({
    timeout: 260_000,
  });
  await expect(page.getByLabel("計測したゲスト")).toContainText(
    "Raspberry Pi 4 Model B",
  );
  await expect(preview).toContainText('"distance_mm": 1953');
  const normal = await list.inputValue();

  await page.getByLabel("配線プリセット").selectOption("miswired");
  await run.click();
  await expect(preview).toContainText('"status": "read_error"');
  const fault = await list.inputValue();

  await page.getByLabel("配線プリセット").selectOption("normal");
  await page
    .getByRole("button", { name: "SEN0598 を選択または移動", exact: true })
    .click();
  await page.getByLabel("仮想センサーの応答（JSON）").fill('"ff 00 14 13"');
  await page.getByRole("button", { name: "応答を反映" }).click();
  await run.click();
  await expect(preview).toContainText('"distance_mm": 20');
  const boundary = await list.inputValue();
  expect(new Set([normal, fault, boundary]).size).toBe(3);

  await page.reload();
  await page.getByRole("button", { name: "microSD", exact: true }).click();
  await list.selectOption(normal);
  await expect(preview).toContainText('"distance_mm": 1953');
  await list.selectOption(fault);
  await expect(preview).toContainText('"status": "read_error"');
  await list.selectOption(boundary);
  await expect(preview).toContainText('"distance_mm": 20');
  const downloaded = page.waitForEvent("download");
  await page.getByRole("link", { name: "計測 JSON を保存" }).click();
  const download = await downloaded;
  expect(download.suggestedFilename()).toBe(boundary);
  const document = JSON.parse(await readFile(await download.path(), "utf8"));
  expect(document.guest.model).toMatch(/^Raspberry Pi 4 Model B/);
  expect(document.guest.os).toContain("Raspberry Pi");
  expect(document.guest.root_device).toMatch(/mmcblk\dp2/);
  expect(document.guest.root_filesystem).toBe("ext4");
  expect(Math.abs(Date.now() - Date.parse(document.recorded_at))).toBeLessThan(
    120_000,
  );
  expect(document.readings.uart).toMatchObject({
    status: "ok",
    values: { distance_mm: 20 },
  });
});
