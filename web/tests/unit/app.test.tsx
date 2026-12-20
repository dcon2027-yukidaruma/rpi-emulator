import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "@/App";
import type { Capture, Catalog, Scenario } from "@/lib/workbench";

const defaults: Scenario = {
  sensors: {
    ads1115: { pins: { sda: 2, scl: 3 }, sample: [16_000, 12_000, 500] },
    uart: { pins: { tx: 14, rx: 15 }, sample: "ff 07 a1 a7" },
  },
};
const catalog: Catalog = {
  defaults,
  presets: ["empty", "normal", "miswired"],
  devices: {
    ads1115: {
      label: "ADC",
      bus: "I2C",
      pins: { sda: { bcm: 2, header: 3 }, scl: { bcm: 3, header: 5 } },
    },
    uart: {
      label: "UART",
      bus: "UART",
      pins: { tx: { bcm: 14, header: 8 }, rx: { bcm: 15, header: 10 } },
    },
  },
  header: [
    { physical: 1, bcm: null, name: "3V3" },
    { physical: 3, bcm: 2, name: "GPIO2" },
    { physical: 5, bcm: 3, name: "GPIO3" },
    { physical: 8, bcm: 14, name: "GPIO14" },
    { physical: 10, bcm: 15, name: "GPIO15" },
  ],
};

const canvas = {
  setTransform: vi.fn(),
  clearRect: vi.fn(),
  beginPath: vi.fn(),
  moveTo: vi.fn(),
  bezierCurveTo: vi.fn(),
  setLineDash: vi.fn(),
  stroke: vi.fn(),
};

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
    canvas as never,
  );
  // Synthetic pointer events do not register active pointers in jsdom.
  // Browser integration tests exercise actual pointer capture.
  vi.spyOn(Element.prototype, "setPointerCapture").mockImplementation(() => {});
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function mockApi() {
  const api = vi.fn((path: string, init?: RequestInit) => {
    if (path === "/api/catalog") return Response.json(catalog);
    if (path === "/api/preset/empty") return Response.json({ sensors: {} });
    if (path === "/api/preset/normal") return Response.json(defaults);
    if (path === "/api/preset/miswired")
      return Response.json({
        sensors: {
          ...defaults.sensors,
          uart: { ...defaults.sensors.uart, pins: { tx: 15, rx: 14 } },
        },
      });
    if (path === "/api/sd") return Response.json({ files: [stored.file] });
    if (path === `/api/sd/${stored.file.name}`) return Response.json(stored);
    if (path === "/api/capture") return Response.json(stored);
    const scenario = JSON.parse(String(init?.body)) as Scenario;
    if (!scenario.sensors)
      return Response.json({ error: "invalid scenario" }, { status: 400 });
    return Response.json({
      readings: {
        ads1115:
          scenario.sensors.ads1115?.pins.sda === 2
            ? { status: "ok", values: { counts: 16000 } }
            : { status: "disconnected", error: "sda is unconnected" },
        uart:
          scenario.sensors.uart?.pins.tx === 14
            ? { status: "ok", values: { distance_mm: 1953 } }
            : { status: "wiring_error", error: "expected GPIO14" },
      },
    });
  });
  vi.stubGlobal("fetch", api);
  return api;
}

const stored: Capture = {
  file: {
    name: "readings-test.json",
    size: 120,
    modified_at: "2026-12-11T00:00:00Z",
  },
  recorded_at: "2026-12-11T00:00:00Z",
  guest: {
    model: "Raspberry Pi 4 Model B",
    os: "Raspberry Pi reference 2026-12-11",
    kernel: "6.18",
    boot_id: "test-boot",
    root_device: "/dev/mmcblk1p2",
    root_filesystem: "ext4",
    uart_device: "/dev/ttyS0",
  },
  readings: { uart: { status: "ok", values: { distance_mm: 1953 } } },
};

function setupPointerFrames() {
  let paint: FrameRequestCallback | undefined;
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
    paint = callback;
    return 1;
  });
  vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {
    paint = undefined;
  });
  return () =>
    act(() => {
      paint?.(0);
    });
}

it("loads the wiring diagram, validates a preset, and reports faults", async () => {
  mockApi();
  render(<App />);
  expect(screen.getByRole("status").textContent).toContain("読み込み中");
  await screen.findByText("2 部品 · 4 本の信号線");
  expect(canvas.stroke).toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "配線を検証" }));
  await screen.findByText("2 / 2 正常");
  expect(screen.getByLabelText("選択中のセンサー結果").textContent).toContain(
    "16000",
  );

  fireEvent.change(screen.getByLabelText("配線プリセット"), {
    target: { value: "miswired" },
  });
  const part = await screen.findByTestId("part-uart");
  fireEvent.click(
    within(part).getByRole("button", { name: "SEN0598 を選択または移動" }),
  );
  fireEvent.click(screen.getByRole("button", { name: "配線を検証" }));
  await screen.findByText("1 / 2 正常");
  expect(screen.getByLabelText("選択中のセンサー結果").textContent).toContain(
    "expected GPIO14",
  );
  expect(screen.getByRole("heading", { name: "エミュレーター" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: /テーマ/ })).toBeNull();
  expect(
    screen.queryByRole("complementary", { name: "センサー部品" }),
  ).toBeNull();
});

it("adds a module through the toolbar, moves it, and handles keyboard and mouse pin input", async () => {
  mockApi();
  render(<App />);
  await screen.findByText("2 部品 · 4 本の信号線");
  fireEvent.change(screen.getByLabelText("配線プリセット"), {
    target: { value: "empty" },
  });
  await screen.findByText("0 部品 · 0 本の信号線");
  const diagram = screen.getByTestId("diagram");
  const frame = setupPointerFrames();
  vi.spyOn(diagram, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 0, 840, 711),
  );
  vi.spyOn(diagram.parentElement!, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 0, 840, 711),
  );
  canvas.stroke.mockClear();
  fireEvent.change(screen.getByRole("combobox", { name: "部品を追加" }), {
    target: { value: "ads1115" },
  });
  expect(canvas.stroke).not.toHaveBeenCalled();
  const part = screen.getByTestId("part-ads1115");
  const handle = within(part).getByRole("button", {
    name: "ADS1115 を選択または移動",
  });
  vi.spyOn(part, "getBoundingClientRect").mockReturnValue(
    new DOMRect(39, 93, 171, 99),
  );
  fireEvent.pointerDown(handle, { button: 0, clientX: 180, clientY: 210 });
  fireEvent.pointerMove(window, { clientX: 290, clientY: 310 });
  frame();
  expect(part.style.transform).toMatch(/translate3d\(1\d{2}/);
  fireEvent.pointerUp(window, { clientX: 290, clientY: 310 });
  expect(part.style.transform).toBe("");
  const droppedAt = parseFloat(part.style.top);
  expect(droppedAt).toBeGreaterThan(93 + 95);
  fireEvent.keyDown(handle, { key: "ArrowDown" });
  expect(parseFloat(part.style.top)).toBe(droppedAt + 16);

  fireEvent.pointerDown(handle, { button: 0, clientX: 290, clientY: 310 });
  fireEvent.pointerMove(window, { clientX: 290, clientY: 389 });
  frame();
  fireEvent.keyDown(window, { key: "Escape" });
  expect(parseFloat(part.style.top)).toBe(droppedAt + 16);
  expect(part.style.transform).toBe("");
  const sda = within(part).getByRole("button", { name: "ADS1115 SDA 端子" });
  const scl = within(part).getByRole("button", { name: "ADS1115 SCL 端子" });
  fireEvent.click(sda, { detail: 0 });
  fireEvent.pointerMove(diagram, { clientX: 100, clientY: 130 });
  expect(canvas.setLineDash).toHaveBeenCalledWith([5, 5]);
  fireEvent.keyDown(window, { key: "Escape" });
  expect(screen.queryByText(/を GPIO に接続/)).toBeNull();
  fireEvent.click(sda, { detail: 0 });
  fireEvent.click(screen.getByRole("button", { name: /^GPIO2 · 物理ピン3$/ }));
  fireEvent.pointerDown(scl, { button: 0 });
  fireEvent.pointerUp(
    screen.getByRole("button", { name: /^GPIO3 · 物理ピン5$/ }),
    { button: 0 },
  );
  expect(screen.getByText("1 部品 · 2 本の信号線")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "SDA の配線を外す" }));
  expect(screen.getByText("1 部品 · 1 本の信号線")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "選択中の部品を外す" }));
  expect(screen.queryByTestId("part-ads1115")).toBeNull();
  fireEvent.change(screen.getByRole("combobox", { name: "部品を追加" }), {
    target: { value: "uart" },
  });
  expect(screen.getByTestId("part-uart")).toBeTruthy();
});

it("rejects invalid response text, imports a fixture and exports JSON", async () => {
  mockApi();
  render(<App />);
  const sample = await screen.findByLabelText("仮想センサーの応答（JSON）");
  fireEvent.change(sample, { target: { value: "invalid" } });
  fireEvent.click(screen.getByRole("button", { name: "応答を反映" }));
  expect(screen.getByRole("alert").textContent).toContain("有効な JSON");
  fireEvent.change(sample, { target: { value: "[1,2,3]" } });
  fireEvent.click(screen.getByRole("button", { name: "応答を反映" }));
  expect(screen.queryByRole("alert")).toBeNull();
  const fakeFile = {
    size: 6,
    text: async () =>
      JSON.stringify({ sensors: { uart: defaults.sensors.uart } }),
  };
  const input = screen.getByLabelText("配線 JSON ファイル");
  fireEvent.change(input, { target: { files: [fakeFile] } });
  await screen.findByText("1 部品 · 2 本の信号線");

  const click = vi
    .spyOn(HTMLAnchorElement.prototype, "click")
    .mockImplementation(() => {});
  const createObjectURL = vi.fn(() => "blob:scenario");
  const revokeObjectURL = vi.fn();
  vi.stubGlobal(
    "URL",
    Object.assign(class extends URL {}, { createObjectURL, revokeObjectURL }),
  );
  fireEvent.click(screen.getByRole("button", { name: "配線 JSON を保存" }));
  expect(createObjectURL).toHaveBeenCalledOnce();
  expect(click).toHaveBeenCalledOnce();
  await act(() => new Promise((resolve) => setTimeout(resolve, 2)));
  expect(revokeObjectURL).toHaveBeenCalledWith("blob:scenario");
});

it("recovers when startup fails", async () => {
  const api = mockApi();
  api.mockReturnValueOnce(new Response("broken", { status: 503 }));
  render(<App />);
  expect((await screen.findByRole("alert")).textContent).toContain("503");
  fireEvent.click(screen.getByRole("button", { name: "再試行" }));
  await screen.findByText("2 部品 · 4 本の信号線");
});

it("runs the Python logger and reads existing microSD files", async () => {
  const api = mockApi();
  render(<App />);
  await screen.findByText("2 部品 · 4 本の信号線");
  fireEvent.click(screen.getByRole("button", { name: /^microSD$/ }));
  const preview = await screen.findByLabelText("保存した計測データ");
  expect(preview.textContent).toContain("1953");
  fireEvent.click(
    screen.getByRole("button", { name: "Pi 4 で UART 計測・保存" }),
  );
  await screen.findByText("計測結果を保存しました");
  expect(
    api.mock.calls.find(([path]) => path === "/api/capture")?.[1]?.body,
  ).toBe(JSON.stringify(defaults));
  expect(
    screen.getByRole("link", { name: "計測 JSON を保存" }).getAttribute("href"),
  ).toContain(stored.file.name);
});

it("shows the microSD empty state and allows retry after a list failure", async () => {
  const api = mockApi();
  render(<App />);
  await screen.findByText("2 部品 · 4 本の信号線");
  api.mockReturnValueOnce(
    Response.json(
      { error: "仮想 microSD を読み込めませんでした。" },
      { status: 500 },
    ),
  );
  fireEvent.click(screen.getByRole("button", { name: /^microSD$/ }));
  await screen.findByRole("alert");
  api.mockReturnValueOnce(Response.json({ files: [] }));
  fireEvent.click(screen.getByRole("button", { name: "再試行" }));
  await screen.findByText(
    "「Pi 4 で UART 計測・保存」で SEN0598 の結果をゲストの microSD に書き込みます。",
  );
  api.mockReturnValueOnce(
    Response.json(
      { error: "仮想 microSD に保存できませんでした。" },
      { status: 500 },
    ),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Pi 4 で UART 計測・保存" }),
  );
  await screen.findByText("仮想 microSD に保存できませんでした。");
});

it("pans and zooms without moving parts and returns to the fit view", async () => {
  mockApi();
  render(<App />);
  await screen.findByTestId("part-ads1115");
  const diagram = screen.getByTestId("diagram");
  const viewport = screen.getByRole("region", { name: "配線キャンバス" });
  vi.spyOn(viewport, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 0, 840, 711),
  );
  const initial = diagram.style.transform;
  fireEvent.pointerDown(viewport, { button: 0, clientX: 80, clientY: 100 });
  fireEvent.pointerMove(viewport, { clientX: 150, clientY: 180 });
  expect(viewport.classList.contains("is-panning")).toBe(true);
  expect(diagram.style.transform).not.toBe(initial);
  fireEvent.pointerUp(viewport);
  expect(viewport.classList.contains("is-panning")).toBe(false);
  const moved = diagram.style.transform;
  fireEvent.wheel(viewport, { clientX: 420, clientY: 350, deltaY: -120 });
  expect(diagram.style.transform).not.toBe(moved);
  fireEvent.wheel(viewport, {
    clientX: 420,
    clientY: 350,
    deltaY: 3,
    deltaMode: 1,
  });
  fireEvent.wheel(viewport, {
    clientX: 420,
    clientY: 350,
    deltaY: 1,
    deltaMode: 2,
  });
  fireEvent.wheel(viewport, { deltaX: 40 });
  fireEvent.click(screen.getByRole("button", { name: "全体を表示" }));
  expect(diagram.style.transform).toBe(initial);
  fireEvent.keyDown(viewport, { key: "ArrowUp" });
  expect(diagram.style.transform).not.toBe(initial);
  fireEvent.keyDown(viewport, { key: "+" });
  const enlarged = diagram.style.transform;
  fireEvent.keyDown(viewport, { key: "-" });
  expect(diagram.style.transform).not.toBe(enlarged);
  fireEvent.keyDown(viewport, { key: "0" });
  expect(diagram.style.transform).toBe(initial);
  fireEvent.click(screen.getByRole("button", { name: "拡大" }));
  expect(diagram.style.transform).not.toBe(initial);
  fireEvent.click(screen.getByRole("button", { name: "縮小" }));
  fireEvent.pointerDown(viewport, { button: 0, clientX: 80, clientY: 100 });
  fireEvent.pointerMove(viewport, { clientX: 160, clientY: 180 });
  fireEvent.keyDown(viewport, { key: "Escape" });
  expect(viewport.classList.contains("is-panning")).toBe(false);
});

it("keeps a signal on one pin and blocks a GPIO already used by another terminal", async () => {
  mockApi();
  render(<App />);
  const part = await screen.findByTestId("part-ads1115");
  const sda = within(part).getByRole("button", { name: "ADS1115 SDA 端子" });
  const sclPin = screen.getByRole("button", { name: /^GPIO3 · 物理ピン5$/ });
  const initial = screen.getByRole("button", { name: /^GPIO2 · 物理ピン3$/ });
  fireEvent.click(sda, { detail: 0 });
  expect(sclPin.getAttribute("aria-disabled")).toBe("true");
  fireEvent.click(sclPin);
  expect(screen.getByRole("alert").textContent).toContain("GPIO3 は使用中");
  expect(sda.getAttribute("aria-description")).toBe("GPIO2 に接続済み");
  fireEvent.click(initial);
  expect(screen.getByText("2 部品 · 4 本の信号線")).toBeTruthy();
});
