import { readFile } from "node:fs/promises";
import { expect, test, type Locator, type Page } from "@playwright/test";

async function wireWithMouse(page: Page, from: Locator, to: Locator) {
  await from.hover();
  await page.mouse.down();
  await to.hover();
  await page.mouse.up();
}

async function dragPart(page: Page, from: Locator, x: number, y: number) {
  const stage = await page.getByTestId("diagram").boundingBox();
  if (!stage) throw new Error("The drawing area is missing");
  await from.hover();
  await page.mouse.down();
  await page.mouse.move(stage.x + x, stage.y + y, { steps: 15 });
  return { x: stage.x + x, y: stage.y + y };
}

test("tests the physical pin map and assigns wires by dragging", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "検証する" }).click();
  await expect(page.getByText("7 / 7 正常")).toBeVisible();
  await page.getByLabel("配線プリセット").selectOption("empty");
  await expect(page.getByText("0 部品 · 0 本の信号線")).toBeVisible();

  const placement = await dragPart(
    page,
    page.getByRole("button", { name: "ADS1115 を配置" }),
    100,
    140,
  );
  const preview = page.getByTestId("drag-preview");
  await expect(preview).toContainText("ADS1115");
  expect((await preview.boundingBox())?.x).toBeCloseTo(placement.x - 85);
  const part = page.getByTestId("part-ads1115");
  await expect(part).toHaveCount(0);
  await page.mouse.up();
  await expect(preview).toHaveCount(0);
  await expect(part).toBeVisible();
  const initialPosition = await part.boundingBox();
  await dragPart(
    page,
    part.getByRole("button", { name: "ADS1115 を選択または移動" }),
    123,
    298,
  );
  await expect
    .poll(async () => (await part.boundingBox())!.y)
    .toBeGreaterThan(initialPosition!.y + 80);
  await page.mouse.up();
  await expect(part).not.toHaveClass(/is-moving/);
  await wireWithMouse(
    page,
    part.getByRole("button", { name: "ADS1115 SDA 端子" }),
    page.getByRole("button", { name: "GPIO2 · 物理ピン3", exact: true }),
  );
  await wireWithMouse(
    page,
    part.getByRole("button", { name: "ADS1115 SCL 端子" }),
    page.getByRole("button", { name: "GPIO3 · 物理ピン5", exact: true }),
  );
  await expect(page.getByText("1 部品 · 2 本の信号線")).toBeVisible();
  await page.getByRole("button", { name: "検証する" }).click();
  await expect(page.getByText("1 / 7 正常")).toBeVisible();
  await expect(page.getByLabel("選択中のセンサー結果")).toContainText("16000");

  const canvas = page.locator(".wire-layer");
  const originalWire = await canvas.evaluate((element) =>
    (element as HTMLCanvasElement).toDataURL(),
  );
  await dragPart(
    page,
    part.getByRole("button", { name: "ADS1115 を選択または移動" }),
    142,
    465,
  );
  await expect(part).toHaveClass(/is-moving/);
  await expect
    .poll(() =>
      canvas.evaluate((element) => (element as HTMLCanvasElement).toDataURL()),
    )
    .not.toBe(originalWire);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(part).not.toHaveClass(/is-moving/);
  await expect
    .poll(() =>
      canvas.evaluate((element) => (element as HTMLCanvasElement).toDataURL()),
    )
    .toBe(originalWire);
});

test("reports reverse wiring, an open wire, and SEN0598 frame errors", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByLabel("配線プリセット").selectOption("miswired");
  await page
    .getByRole("button", { name: "SEN0598 を選択", exact: true })
    .click();
  await page.getByRole("button", { name: "検証する" }).click();
  await expect(page.getByLabel("選択中のセンサー結果")).toContainText(
    "expected GPIO14",
  );
  await page.getByRole("button", { name: "TX の配線を外す" }).click();
  await page.getByRole("button", { name: "検証する" }).click();
  await expect(page.getByLabel("選択中のセンサー結果")).toContainText(
    "tx is unconnected",
  );
  await page.getByLabel("配線プリセット").selectOption("bad-data");
  await page
    .getByRole("button", { name: "SEN0598 を選択", exact: true })
    .click();
  await page.getByRole("button", { name: "検証する" }).click();
  await expect(page.getByLabel("選択中のセンサー結果")).toContainText(
    "checksum mismatch",
  );

  const sample = page.getByLabel("仮想センサーの応答（JSON）");
  await sample.fill('"ff 00 14 13"');
  await page.getByRole("button", { name: "応答を反映" }).click();
  await page.getByRole("button", { name: "検証する" }).click();
  await expect(page.getByLabel("選択中のセンサー結果")).toContainText(
    '"distance_mm": 20',
  );
  await sample.fill('"ff 00 13 12"');
  await page.getByRole("button", { name: "応答を反映" }).click();
  await page.getByRole("button", { name: "検証する" }).click();
  await expect(page.getByLabel("選択中のセンサー結果")).toContainText(
    "out of range",
  );
});

test("round-trips a CLI scenario through JSON and preserves the theme", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByLabel("配線 JSON ファイル").setInputFiles({
    name: "wiring.json",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify({
        sensors: {
          ds18b20: { pins: { data: 4 }, sample: "crc YES\nt=125000" },
        },
      }),
    ),
  });
  await expect(page.getByText("1 部品 · 1 本の信号線")).toBeVisible();
  await page.getByRole("button", { name: "検証する" }).click();
  await expect(page.getByLabel("選択中のセンサー結果")).toContainText(
    '"temperature_c": 125',
  );
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "配線 JSON を保存" }).click();
  expect((await download).suggestedFilename()).toBe("wiring.json");

  await page.getByRole("button", { name: "ライトテーマにする" }).click();
  await expect(page.locator("html")).not.toHaveClass("dark");
  await page.reload();
  await expect(
    page.getByRole("button", { name: "ダークテーマにする" }),
  ).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.locator("html").evaluate((element) => element.scrollWidth),
  ).toBe(390);
});

test("runs Python, persists normal, faulty, and boundary measurements, and downloads the stored data", async ({
  page,
}) => {
  await page.goto("/");
  const run = page.getByRole("button", { name: "Python で計測・保存" });
  const preview = page.getByLabel("保存した計測データ");
  const list = page.getByLabel("保存した計測ファイル");

  await run.click();
  await expect(page.getByText("計測結果を保存しました")).toBeVisible();
  await expect(preview).toContainText('"distance_mm": 1953');
  const normal = await list.inputValue();

  await page.getByLabel("配線プリセット").selectOption("miswired");
  await run.click();
  await expect(preview).toContainText('"status": "wiring_error"');
  const fault = await list.inputValue();

  await page.getByLabel("配線プリセット").selectOption("normal");
  await page
    .getByRole("button", { name: "SEN0598 を選択", exact: true })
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
  await expect(preview).toContainText('"status": "wiring_error"');
  await list.selectOption(boundary);
  await expect(preview).toContainText('"distance_mm": 20');
  const downloaded = page.waitForEvent("download");
  await page.getByRole("link", { name: "計測 JSON を保存" }).click();
  const download = await downloaded;
  expect(download.suggestedFilename()).toBe(boundary);
  const document = JSON.parse(await readFile(await download.path(), "utf8"));
  expect(document.readings.uart).toMatchObject({
    status: "ok",
    values: { distance_mm: 20 },
  });
});
