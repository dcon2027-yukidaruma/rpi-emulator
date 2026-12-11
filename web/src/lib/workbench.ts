export type Scenario = {
  sensors: Record<
    string,
    { pins: Record<string, number | null>; sample: unknown }
  >;
};
export type GridPoint = { x: number; y: number };
export type Terminal = { device: string; role: string };
export type HeaderPin = { physical: number; bcm: number | null; name: string };
export type Device = {
  label: string;
  bus: string;
  pins: Record<string, { bcm: number; header: number }>;
};
export type Catalog = {
  devices: Record<string, Device>;
  header: HeaderPin[];
  presets: string[];
  defaults: Scenario;
};
export type Reading =
  | { status: "ok"; values: Record<string, unknown> }
  | { status: "disconnected" | "wiring_error" | "read_error"; error: string };
export type Report = Record<string, Reading>;
export type SdFile = { name: string; size: number; modified_at: string };
export type GuestInfo = {
  model: string;
  os: string;
  kernel: string;
  boot_id: string;
  root_device: string;
  root_filesystem: string;
  uart_device: string;
};
export type Recording = {
  recorded_at: string;
  readings: Report;
  guest: GuestInfo;
};
export type Capture = Recording & { file: SdFile };

export const stage = { width: 840, height: 711 };
export const partInfo: Record<
  string,
  { title: string; detail: string; point: GridPoint }
> = {
  ads1115: {
    title: "ADS1115",
    detail: "曲げ ×2 / RPR-220",
    point: { x: 39, y: 93 },
  },
  ds18b20: {
    title: "DS18B20",
    detail: "防水温度",
    point: { x: 42, y: 253 },
  },
  hx711_10kg: {
    title: "HX711 · 10 kg",
    detail: "ロードセル",
    point: { x: 31, y: 413 },
  },
  hx711_5kg: {
    title: "HX711 · 5 kg",
    detail: "ロードセル",
    point: { x: 68, y: 570 },
  },
  uart: {
    title: "SEN0598",
    detail: "水中超音波 · IP68",
    point: { x: 636, y: 104 },
  },
  hc_sr04: {
    title: "HC-SR04",
    detail: "超音波距離",
    point: { x: 630, y: 307 },
  },
  am2302: {
    title: "AM2302",
    detail: "温度 / 湿度",
    point: { x: 645, y: 510 },
  },
};
export const presetLabels: Record<string, string> = {
  normal: "正常配線",
  empty: "空の作業台",
  disconnected: "断線・未接続",
  miswired: "UART 逆接",
  "bad-data": "応答・データ異常",
};
export const statusLabels = {
  ok: "正常",
  disconnected: "未接続",
  wiring_error: "誤配線",
  read_error: "応答異常",
};

export function placeDevice(
  scenario: Scenario,
  catalog: Catalog,
  name: string,
): Scenario {
  if (
    Object.hasOwn(scenario.sensors, name) ||
    !Object.hasOwn(catalog.devices, name)
  )
    return scenario;
  const pins = Object.fromEntries(
    Object.keys(catalog.devices[name].pins).map((role) => [role, null]),
  );
  return {
    sensors: {
      ...scenario.sensors,
      [name]: { pins, sample: catalog.defaults.sensors[name].sample },
    },
  };
}

export function removeDevice(scenario: Scenario, name: string): Scenario {
  const sensors = { ...scenario.sensors };
  delete sensors[name];
  return { sensors };
}

export function connections(scenario: Scenario) {
  return Object.entries(scenario.sensors).flatMap(([device, { pins }]) =>
    Object.entries(pins).flatMap(([role, bcm]) =>
      bcm === null ? [] : [{ device, role, bcm }],
    ),
  );
}

export function sameTerminal(a: Terminal | null, b: Terminal) {
  return a?.device === b.device && a.role === b.role;
}

export function isPinOccupied(
  scenario: Scenario,
  source: Terminal,
  bcm: number,
) {
  return connections(scenario).some(
    (connection) => connection.bcm === bcm && !sameTerminal(source, connection),
  );
}

export function wire(
  scenario: Scenario,
  source: Terminal,
  bcm: number | null,
): Scenario {
  const device = scenario.sensors[source.device];
  if (
    device.pins[source.role] === bcm ||
    (bcm !== null && isPinOccupied(scenario, source, bcm))
  ) {
    return scenario;
  }
  return {
    sensors: {
      ...scenario.sensors,
      [source.device]: {
        ...device,
        pins: { ...device.pins, [source.role]: bcm },
      },
    },
  };
}

export function changeSample(
  scenario: Scenario,
  name: string,
  source: string,
): Scenario {
  return {
    sensors: {
      ...scenario.sensors,
      [name]: { ...scenario.sensors[name], sample: JSON.parse(source) },
    },
  };
}

export function wireCount(scenario: Scenario) {
  return connections(scenario).length;
}

export function clampPart(point: GridPoint): GridPoint {
  let x = Math.max(12, Math.min(stage.width - 184, point.x));
  // Keep the physical header and its labels available while arranging modules.
  if (x > 286 && x < 573) x = x < 429.5 ? 286 : 573;
  return {
    x,
    y: Math.max(38, Math.min(stage.height - 112, point.y)),
  };
}

export function headerPosition(physical: number): GridPoint {
  return {
    x: physical % 2 ? 505 : 534,
    y: 119 + Math.floor((physical - 1) / 2) * 22,
  };
}

export function terminalPosition(point: GridPoint, index: number): GridPoint {
  return { x: point.x + 31 + 68 * index, y: point.y + 80 };
}

export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, init);
  if (!response.ok) {
    let message = `HTTP ${response.status}`;
    if (response.headers.get("content-type")?.includes("application/json")) {
      const payload = (await response.json()) as { error?: string };
      message = payload.error ?? message;
    }
    throw new Error(message);
  }
  return (await response.json()) as T;
}

function sendScenario<T>(path: string, scenario: unknown) {
  return request<T>(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(scenario),
  });
}

export const validate = (scenario: unknown) =>
  sendScenario<{ readings: Report }>("/api/validate", scenario);

export const capture = (scenario: Scenario) =>
  sendScenario<Capture>("/api/capture", scenario);
