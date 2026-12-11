import { defineConfig, devices } from "@playwright/test";

const origin = "http://127.0.0.1:4193";

export default defineConfig({
  testDir: "tests/browser",
  timeout: 20_000,
  retries: process.env.CI ? 1 : 0,
  forbidOnly: Boolean(process.env.CI),
  workers: 1,
  projects: [
    { name: "integration", testIgnore: "**/guest.spec.ts" },
    { name: "e2e", testIgnore: "**/integration.spec.ts" },
  ],
  reporter: [
    ["list"],
    ["./tests/browser/coverage-reporter.ts"],
    ...(process.env.CI ? [["html", { open: "never" }] as const] : []),
  ],
  webServer: {
    command:
      "BROWSER_COVERAGE=1 npm exec vite build -- --sourcemap && npm exec vite preview -- --host 127.0.0.1 --port 4193 --strictPort",
    url: origin,
  },
  use: {
    ...devices["Desktop Chrome"],
    viewport: { width: 1440, height: 950 },
    channel: "chromium",
    baseURL: origin,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
});
