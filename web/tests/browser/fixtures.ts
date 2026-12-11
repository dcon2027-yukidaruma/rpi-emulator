import { test as base } from "@playwright/test";

export { expect } from "@playwright/test";

export const test = base.extend<{ browserCoverage: void }>({
  browserCoverage: [
    async ({ page }, use, testInfo) => {
      await page.coverage.startJSCoverage({ resetOnNavigation: false });
      await use();
      const entries = (await page.coverage.stopJSCoverage()).filter(({ url }) =>
        new URL(url).pathname.startsWith("/assets/"),
      );
      await testInfo.attach("browser-coverage", {
        body: JSON.stringify(entries),
        contentType: "application/json",
      });
    },
    { auto: true },
  ],
});
