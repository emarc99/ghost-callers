import { describe, expect, it } from "vitest";
import { getReport } from "./handlers.js";
import {
  createMemoryFiles,
  makeDeps,
  RUNS_FILE,
  sampleReport,
  sampleRunsFileText,
} from "./testing/fixtures.js";

const textOf = (result: Awaited<ReturnType<typeof getReport>>): string => {
  const item = result.content[0];
  return item !== undefined && item.type === "text" ? item.text : "";
};

const NO_REPORT = "no_report: No haunt has produced a report yet. Call haunt first.";

describe("get_report", () => {
  it("returns no_report with the exact message before any haunt", async () => {
    const result = await getReport(makeDeps());
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(NO_REPORT);
  });

  it("returns the cached report when the store has one", async () => {
    const deps = makeDeps();
    deps.store.latest = sampleReport();
    const result = await getReport(deps);
    expect(result.isError).toBeFalsy();
    expect(JSON.parse(textOf(result))).toEqual(sampleReport());
  });

  it("falls back to a schemaVersion 1 Runs_File", async () => {
    const files = createMemoryFiles([[RUNS_FILE, sampleRunsFileText(1)]]);
    const result = await getReport(
      makeDeps({ readFile: files.readFile, writeFile: files.writeFile }),
    );
    expect(result.isError).toBeFalsy();
    expect(JSON.parse(textOf(result))).toEqual(JSON.parse(sampleRunsFileText(1)));
  });

  it.each([
    ["missing", undefined],
    ["not JSON", "this is not json"],
    ["a different schemaVersion", sampleRunsFileText(2)],
    ["an array", "[]"],
  ])("returns no_report when the Runs_File is %s", async (_label, content) => {
    const files = createMemoryFiles(content === undefined ? [] : [[RUNS_FILE, content]]);
    const result = await getReport(
      makeDeps({ readFile: files.readFile, writeFile: files.writeFile }),
    );
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(NO_REPORT);
  });
});
