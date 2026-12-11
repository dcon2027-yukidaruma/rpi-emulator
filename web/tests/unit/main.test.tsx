import { act } from "@testing-library/react";
import { expect, it, vi } from "vitest";

vi.mock("@/App", () => ({
  App: () => <h1>エミュレーター</h1>,
}));

it("mounts the workbench at the HTML root", async () => {
  const root = document.createElement("div");
  root.id = "root";
  document.body.append(root);
  try {
    await act(async () => {
      await import("@/main");
    });
    expect(root.querySelector("h1")?.textContent).toBe("エミュレーター");
  } finally {
    root.remove();
  }
});
