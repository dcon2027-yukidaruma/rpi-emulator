import { afterEach, expect, it, vi } from "vitest";
import {
  clampPart,
  headerPosition,
  placeDevice,
  request,
  terminalPosition,
  type Catalog,
} from "@/lib/workbench";

afterEach(() => vi.unstubAllGlobals());

it("clamps shapes into the drawing and maps the two rows of pin coordinates", () => {
  expect(clampPart({ x: -20, y: 900 })).toEqual({ x: 12, y: 599 });
  expect(clampPart({ x: 900, y: 5 })).toEqual({ x: 656, y: 38 });
  expect(clampPart({ x: 400, y: 120 })).toEqual({ x: 286, y: 120 });
  expect(clampPart({ x: 500, y: 120 })).toEqual({ x: 573, y: 120 });
  expect(headerPosition(1)).toEqual({ x: 505, y: 119 });
  expect(headerPosition(4)).toEqual({ x: 534, y: 141 });
  expect(terminalPosition({ x: 50, y: 20 }, 1)).toEqual({ x: 149, y: 100 });
});

it("does not add unrecognized or duplicate parts", () => {
  const scenario = { sensors: { test: { pins: {}, sample: null } } };
  const catalog: Catalog = {
    defaults: scenario,
    devices: {},
    header: [],
    presets: [],
  };
  expect(placeDevice(scenario, catalog, "other")).toBe(scenario);
  expect(placeDevice(scenario, catalog, "test")).toBe(scenario);
});

it("uses a structured API error when present and falls back to the status", async () => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({ error: "unsupported sensor" }, { status: 400 }),
      )
      .mockResolvedValueOnce(Response.json({}, { status: 500 })),
  );
  await expect(request("/test")).rejects.toThrow("unsupported sensor");
  await expect(request("/test")).rejects.toThrow("HTTP 500");
});
