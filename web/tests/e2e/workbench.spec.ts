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
  await page.mouse.move(
    stage.x + (x * stage.width) / 840,
    stage.y + (y * stage.height) / 711,
    { steps: 15 },
  );
}

test("tests the physical pin map and assigns wires by dragging", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "配線を検証" }).click();
  await expect(page.getByText("7 / 7 正常")).toBeVisible();
  await page.getByLabel("配線プリセット").selectOption("empty");
  await expect(page.getByText("0 部品 · 0 本の信号線")).toBeVisible();

  await page
    .getByRole("combobox", { name: "部品を追加" })
    .selectOption("ads1115");
  const part = page.getByTestId("part-ads1115");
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
  await page.getByRole("button", { name: "配線を検証" }).click();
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
    .getByRole("button", { name: "SEN0598 を選択または移動", exact: true })
    .click();
  await page.getByRole("button", { name: "配線を検証" }).click();
  await expect(page.getByLabel("選択中のセンサー結果")).toContainText(
    "expected GPIO14",
  );
  await page.getByRole("button", { name: "TX の配線を外す" }).click();
  await page.getByRole("button", { name: "配線を検証" }).click();
  await expect(page.getByLabel("選択中のセンサー結果")).toContainText(
    "tx is unconnected",
  );
  await page.getByLabel("配線プリセット").selectOption("bad-data");
  await page
    .getByRole("button", { name: "SEN0598 を選択または移動", exact: true })
    .click();
  await page.getByRole("button", { name: "配線を検証" }).click();
  await expect(page.getByLabel("選択中のセンサー結果")).toContainText(
    "checksum mismatch",
  );

  const sample = page.getByLabel("仮想センサーの応答（JSON）");
  await sample.fill('"ff 00 14 13"');
  await page.getByRole("button", { name: "応答を反映" }).click();
  await page.getByRole("button", { name: "配線を検証" }).click();
  await expect(page.getByLabel("選択中のセンサー結果")).toContainText(
    '"distance_mm": 20',
  );
  await sample.fill('"ff 00 13 12"');
  await page.getByRole("button", { name: "応答を反映" }).click();
  await page.getByRole("button", { name: "配線を検証" }).click();
  await expect(page.getByLabel("選択中のセンサー結果")).toContainText(
    "out of range",
  );
});

test("round-trips a CLI scenario and follows the system appearance", async ({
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
  await page.getByRole("button", { name: "配線を検証" }).click();
  await expect(page.getByLabel("選択中のセンサー結果")).toContainText(
    '"temperature_c": 125',
  );
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "配線 JSON を保存" }).click();
  expect((await download).suggestedFilename()).toBe("wiring.json");

  const canvas = page.getByRole("region", { name: "配線キャンバス" });
  await page.emulateMedia({ colorScheme: "light" });
  const stageBackground = await canvas.evaluate((element) =>
    getComputedStyle(element).getPropertyValue("--stage"),
  );
  await page.emulateMedia({ colorScheme: "dark" });
  await expect
    .poll(() =>
      canvas.evaluate((element) =>
        getComputedStyle(element).getPropertyValue("--stage"),
      ),
    )
    .not.toBe(stageBackground);
  await expect(
    page.getByRole("heading", { name: "エミュレーター", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: /テーマ/ })).toHaveCount(0);
  await expect(
    page.getByRole("complementary", { name: "センサー部品" }),
  ).toHaveCount(0);
  for (const size of [
    { width: 1512, height: 809 },
    { width: 1024, height: 700 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(size);
    expect(
      await page.evaluate(() => ({
        width: document.documentElement.scrollWidth,
        height: document.documentElement.scrollHeight,
      })),
    ).toEqual(size);
  }
});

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

test("pans the background, zooms about the pointer, and reconnects at an enlarged scale", async ({
  page,
}) => {
  await page.goto("/");
  const viewport = page.getByRole("region", { name: "配線キャンバス" });
  const part = page.getByTestId("part-ads1115");
  await expect(part).toBeVisible();
  const initial = (await part.boundingBox())!;
  const background = (await viewport.boundingBox())!;
  const from = { x: background.x + 45, y: background.y + 45 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 55, from.y + 34, { steps: 8 });
  await expect
    .poll(async () => Math.round((await part.boundingBox())!.x - initial.x))
    .toBe(55);
  await page.mouse.up();
  const moved = (await part.boundingBox())!;
  expect(Math.round(moved.y - initial.y)).toBe(34);
  const anchor = {
    x: moved.x + moved.width / 2,
    y: moved.y + moved.height / 2,
  };
  await page.mouse.move(anchor.x, anchor.y);
  await page.mouse.wheel(0, -25);
  await expect
    .poll(async () => (await part.boundingBox())!.width)
    .toBeGreaterThan(moved.width);
  const enlarged = (await part.boundingBox())!;
  expect(Math.abs(enlarged.x + enlarged.width / 2 - anchor.x)).toBeLessThan(1);
  expect(Math.abs(enlarged.y + enlarged.height / 2 - anchor.y)).toBeLessThan(1);
  await page.getByRole("button", { name: "全体を表示" }).click();
  await expect
    .poll(async () => (await part.boundingBox())!.width)
    .toBe(initial.width);

  await page.getByRole("button", { name: "拡大", exact: true }).click();
  const sda = part.getByRole("button", { name: "ADS1115 SDA 端子" });
  const occupied = page.getByRole("button", {
    name: "GPIO3 · 物理ピン5",
    exact: true,
  });
  const available = page.getByRole("button", {
    name: "GPIO18 · 物理ピン12",
    exact: true,
  });
  const beforeWire = await occupied.boundingBox();
  await sda.hover();
  await page.mouse.down();
  await expect(page.getByText(/SDA を GPIO に接続/)).toBeVisible();
  expect(await occupied.boundingBox()).toEqual(beforeWire);
  await occupied.hover();
  await page.mouse.up();
  await expect(occupied).toHaveAttribute("aria-disabled", "true");
  await expect(page.getByRole("alert")).toContainText("GPIO3 は使用中");
  expect(await occupied.boundingBox()).toEqual(beforeWire);
  await available.click();
  await expect(sda).toHaveAttribute("aria-description", "GPIO18 に接続済み");
  await expect(
    page.getByRole("button", { name: "GPIO2 · 物理ピン3", exact: true }),
  ).not.toHaveClass(/is-wired/);
  await expect(page.getByText("7 部品 · 12 本の信号線")).toBeVisible();
});
