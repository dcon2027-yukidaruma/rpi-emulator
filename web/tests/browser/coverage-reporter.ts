import { readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import type {
  FullResult,
  Reporter,
  TestCase,
  TestResult,
} from "@playwright/test/reporter";
import {
  CoverageReport,
  type V8CoverageEntry,
} from "monocart-coverage-reports";

const thresholds = ["statements", "branches", "functions", "lines"] as const;

export default class BrowserCoverage implements Reporter {
  private suites = new Map<string, V8CoverageEntry[]>();

  onTestEnd(test: TestCase, result: TestResult) {
    const project = test.parent.project()?.name;
    const attachment = result.attachments.find(
      ({ name }) => name === "browser-coverage",
    );
    if (!project || !attachment?.body || result.status !== "passed") return;
    const entries = this.suites.get(project) ?? [];
    entries.push(...JSON.parse(attachment.body.toString()));
    this.suites.set(project, entries);
  }

  async onEnd(result: FullResult) {
    if (result.status === "passed" && !this.suites.size) {
      console.error("No browser coverage was collected");
      return { status: "failed" } as const;
    }
    let failed = false;
    for (const [project, entries] of this.suites) {
      const report = new CoverageReport({
        name: `${project} coverage`,
        outputDir: join("coverage", project),
        reports: ["html", "json-summary", "text"],
        sourceFilter: "src/**/*.{ts,tsx}",
        sourceMapResolver: async (url) =>
          JSON.parse(
            await readFile(
              join("dist", "assets", basename(new URL(url).pathname)),
              "utf8",
            ),
          ),
      });
      await report.add(entries);
      const summary = (await report.generate())?.summary;
      for (const metric of thresholds) {
        const value = summary?.[metric];
        if (!value?.total || Number(value.pct) < 80) {
          console.error(
            `${project} ${metric}: ${value?.pct ?? "missing"}% (minimum 80%)`,
          );
          failed = true;
        }
      }
    }
    if (failed) return { status: "failed" } as const;
  }
}
