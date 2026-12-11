import { expect, test, type Locator, type Page } from "@playwright/test";

async function wireWithMouse(page: Page, from: Locator, to: Locator) {
  await from.hover();
  await page.mouse.down();
  await to.hover();
  await page.mouse.up();
}

async function movePart(page: Page, from: Locator, x: number, y: number) {
  const stage = await page.getByTestId("diagram").boundingBox();
  if (!stage) throw new Error("The drawing area is missing");
  await from.hover();
  await page.mouse.down();
  await page.mouse.move(stage.x + x, stage.y + y, { steps: 15 });
  await page.mouse.move(stage.x + x + 1, stage.y + y + 1);
  await page.mouse.up();
}

test("tests the physical pin map and assigns wires by dragging", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "検証する" }).click();
  await expect(page.getByText("7 / 7 正常")).toBeVisible();
  await page.getByLabel("配線プリセット").selectOption("empty");
  await expect(page.getByText("0 部品 · 0 本の信号線")).toBeVisible();

  await movePart(
    page,
    page.getByRole("button", { name: "ADS1115 を配置" }),
    100,
    140,
  );
  const part = page.getByTestId("part-ads1115");
  await expect(part).toBeVisible();
  const initialPosition = await part.boundingBox();
  await movePart(
    page,
    part.getByRole("button", { name: "ADS1115 を選択または移動" }),
    123,
    298,
  );
  expect((await part.boundingBox())!.y).toBeGreaterThan(
    initialPosition!.y + 80,
  );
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
