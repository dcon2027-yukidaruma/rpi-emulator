import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures";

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
  for (const [capacity, dt, sck] of [
    [5, 5, 6],
    [10, 13, 19],
  ]) {
    const part = page.getByTestId(`part-hx711_${capacity}kg`);
    for (const [role, gpio] of [
      ["DT", dt],
      ["SCK", sck],
    ]) {
      await expect(
        part.getByRole("button", {
          name: `HX711 · ${capacity} kg ${role} 端子`,
        }),
      ).toHaveAttribute("aria-description", `GPIO${gpio} に接続済み`);
    }
  }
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

test("recovers from an interrupted load and rejects invalid imports and sample JSON", async ({
  page,
}) => {
  await page.route(
    "**/api/catalog",
    (route) => route.fulfill({ status: 503, body: "Unavailable" }),
    { times: 1 },
  );
  await page.goto("/");
  await expect(page.getByRole("alert")).toContainText("HTTP 503");
  await page.getByRole("button", { name: "再試行" }).click();
  await expect(page.getByText("7 部品 · 12 本の信号線")).toBeVisible();

  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "配線 JSON を読み込む" }).click();
  await (
    await chooser
  ).setFiles({
    name: "oversize.json",
    mimeType: "application/json",
    buffer: Buffer.alloc(128 * 1024 + 1),
  });
  const alert = page.getByRole("alert");
  await expect(alert).toContainText("128 KB");
  await page.getByLabel("配線 JSON ファイル").setInputFiles({
    name: "unsupported.json",
    mimeType: "application/json",
    buffer: Buffer.from('{"sensors":{"unknown":{"pins":{},"sample":null}}}'),
  });
  await expect(alert).toContainText("unknown");
  await expect(page.getByText("7 部品 · 12 本の信号線")).toBeVisible();

  const sample = page.getByLabel("仮想センサーの応答（JSON）");
  await sample.fill("[");
  await page.getByRole("button", { name: "応答を反映" }).click();
  await expect(alert.filter({ hasText: "有効な JSON" })).toBeVisible();
  await sample.fill("[16000,12000,500]");
  await page.getByRole("button", { name: "応答を反映" }).click();
  await expect(alert).toHaveCount(0);
  await page.getByRole("button", { name: "選択中の部品を外す" }).click();
  await expect(page.getByTestId("part-ads1115")).toHaveCount(0);
  await expect(page.getByText("6 部品 · 10 本の信号線")).toBeVisible();
});

test("moves by keyboard and restores the previous view when a pan is cancelled", async ({
  page,
}) => {
  await page.goto("/");
  const panel = page.getByRole("region", { name: "配線キャンバス" });
  const picture = page.getByTestId("diagram");
  const transform = () =>
    picture.evaluate((element) => element.style.transform);
  await expect(picture).toBeVisible();
  const home = await transform();

  await panel.focus();
  await panel.press("ArrowLeft");
  await expect.poll(transform).not.toBe(home);
  await panel.press("=");
  await panel.press("-");
  await panel.press("0");
  await expect.poll(transform).toBe(home);
  const part = page.getByTestId("part-uart");
  const grip = part.getByRole("button", { name: "SEN0598 を選択または移動" });
  const top = await part.evaluate((element) => parseFloat(element.style.top));
  await grip.press("ArrowDown");
  await expect
    .poll(() => part.evaluate((element) => parseFloat(element.style.top)))
    .toBe(top + 16);

  for (const deltaMode of [1, 2]) {
    await panel.dispatchEvent("wheel", { deltaY: 1, deltaMode });
    await expect.poll(transform).not.toBe(home);
    await page.getByRole("button", { name: "全体を表示" }).click();
  }
  await panel.dispatchEvent("wheel", { deltaX: 20, deltaY: 0 });
  expect(await transform()).toBe(home);
  const bounds = (await panel.boundingBox())!;
  await page.mouse.move(bounds.x + 36, bounds.y + 36);
  await page.mouse.down();
  await page.mouse.move(bounds.x + 100, bounds.y + 84);
  await expect.poll(transform).not.toBe(home);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect.poll(transform).toBe(home);
});

test("reports a missing microSD and lets the operator retry to an empty card", async ({
  page,
}) => {
  await page.route("**/api/sd", (route) =>
    route.fulfill({ json: { files: [] } }),
  );
  await page.route(
    "**/api/sd",
    (route) =>
      route.fulfill({ status: 503, json: { error: "microSD unavailable" } }),
    { times: 1 },
  );
  await page.route("**/api/capture", (route) =>
    route.fulfill({ status: 503, json: { error: "Pi 4 unavailable" } }),
  );
  await page.goto("/");
  const storage = page.getByRole("region", { name: "Pi 4 の microSD" });
  await page.getByRole("button", { name: "microSD", exact: true }).click();
  await expect(storage.getByRole("alert")).toHaveText("microSD unavailable");
  await storage.getByRole("button", { name: "再試行" }).click();
  await expect(
    storage.getByText(/ゲストの microSD に書き込みます/),
  ).toBeVisible();
  await page.getByRole("button", { name: "Pi 4 で UART 計測・保存" }).click();
  await expect(page.getByRole("alert")).toHaveText("Pi 4 unavailable");
});
