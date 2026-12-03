// Fixture writer and drift check for the two bundled sample runs.
//
// `pnpm --filter @ghost-callers/web fixtures` runs this file in `--mode web-fixtures`, which writes
// src/runs/fixtures/*.json from the real pipeline. Any other mode regenerates the runs and compares
// them with the committed files, so a pipeline change that alters a report fails here until the
// fixtures are regenerated.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { isSyntheticMsisdn } from "@ghost-callers/haunted-bank/engine";
import type { RunReport } from "@ghost-callers/report";
import { describe, expect, it } from "vitest";

import { generateFixtureRuns } from "../testing/fixtures";

const WRITE_MODE = import.meta.env.MODE === "web-fixtures";
const FIXTURE_DIR = join(dirname(fileURLToPath(import.meta.url)), "fixtures");

/** Any Nigerian-shaped number: international form (with or without +) or the local 0-prefixed form. */
const MSISDN_SHAPE = /\+?234\d{10}(?!\d)|(?<![\d+])0[789]\d{9}(?!\d)/g;

const toJson = (report: RunReport): string => `${JSON.stringify(report, null, 2)}\n`;

const readFixture = (file: string): string => readFileSync(join(FIXTURE_DIR, file), "utf8");

const msisdnsIn = (text: string): string[] => text.match(MSISDN_SHAPE) ?? [];

const find = <T extends { readonly file: string }>(runs: readonly T[], file: string): T => {
  const run = runs.find((r) => r.file === file);
  if (run === undefined) throw new Error(`Generator produced no ${file}`);
  return run;
};

describe("fixtures are real pipeline output (Property 13)", () => {
  // **Property 13: Fixtures are real pipeline output**
  // **Validates: Requirements 4.1, 4.2, 4.5, 4.6, 4.7, 4.8, 4.9**

  it.runIf(WRITE_MODE)("writes the generated runs to src/runs/fixtures", async () => {
    const runs = await generateFixtureRuns();
    mkdirSync(FIXTURE_DIR, { recursive: true });
    for (const { file, report } of runs) {
      writeFileSync(join(FIXTURE_DIR, file), toJson(report), "utf8");
    }
    expect(runs.length).toBeGreaterThan(0);
  });

  describe.skipIf(WRITE_MODE)("committed files", () => {
    it("matches the regenerated reports, file by file", async () => {
      const runs = await generateFixtureRuns();
      for (const { file, report } of runs) {
        const committed: unknown = JSON.parse(readFixture(file));
        const regenerated: unknown = JSON.parse(JSON.stringify(report));
        expect(
          committed,
          `${file} has drifted from the pipeline output. Run: pnpm --filter @ghost-callers/web fixtures`,
        ).toEqual(regenerated);
        expect(readFixture(file), `${file} must be two-space JSON with a trailing newline`).toBe(toJson(report));
      }
    });

    it("keeps every MSISDN-shaped string in the synthetic range", async () => {
      const runs = await generateFixtureRuns();
      for (const { file } of runs) {
        const numbers = msisdnsIn(readFixture(file));
        expect(numbers.length, `${file} holds no phone number`).toBeGreaterThan(0);
        for (const number of numbers) {
          expect(isSyntheticMsisdn(number), `${file} holds a number outside the synthetic range`).toBe(true);
        }
      }
    });

    it("drops no step record", async () => {
      const runs = await generateFixtureRuns();
      for (const { file } of runs) {
        const report = JSON.parse(readFixture(file)) as RunReport;
        expect(report.trace.steps.length, `${file} has no steps`).toBeGreaterThan(0);
        for (const step of report.trace.steps) {
          expect(step.record.dropped, `${file} step ${step.record.stepIndex} was dropped`).toBe(false);
          expect(step.record.replyKind, `${file} step ${step.record.stepIndex} has no reply`).not.toBeNull();
        }
      }
    });

    it("ends the broken run in a tombstone with at least one haunting and one whisper", async () => {
      const runs = await generateFixtureRuns();
      const file = find(runs, "broken-mama-ngozi.json").file;
      const report = JSON.parse(readFixture(file)) as RunReport;
      expect(report.target.mode).toBe("broken");
      expect(report.ending.kind).toBe("tombstone");
      expect(report.hauntings).toBeGreaterThanOrEqual(1);
      expect(report.whispers).toBeGreaterThanOrEqual(1);
    });

    it("lets the fixed run reach its goal, end exorcised and hold no haunting", async () => {
      const runs = await generateFixtureRuns();
      const file = find(runs, "fixed-mama-ngozi.json").file;
      const report = JSON.parse(readFixture(file)) as RunReport;
      expect(report.target.mode).toBe("fixed");
      expect(report.goalReached).toBe(true);
      expect(report.ending.kind).toBe("exorcised");
      expect(report.hauntings).toBe(0);
      expect(report.verdicts.some((v) => v.verdict === "haunting")).toBe(false);
    });
  });
});
