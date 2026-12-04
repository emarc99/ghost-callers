// Offline example tests for scripts/haunt-summary.mjs. No network, no LLM, no clock, no prior build.
//
// Fixtures: the two committed Mama Ngozi runs in eval/runs. Each test copies what it needs into its own
// temp folder, so the committed files are never touched, and points GITHUB_STEP_SUMMARY at a temp file.
// Every call passes an explicit env object: the real process.env is never consulted, because on a CI
// runner it carries a live GITHUB_STEP_SUMMARY.
//
// Expected receipts come from the real formatter (`formatBugReceiptMarkdown`), not from hard-coded text.
// The output is then checked for "the header, those receipts in order, and nothing else".

import { copyFile, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { formatBugReceiptMarkdown } from "@ghost-callers/report";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseArgs, runHauntSummary, writeStepSummary } from "./haunt-summary.mjs";

const RUNS = fileURLToPath(new URL("../eval/runs/", import.meta.url));
const BROKEN = "broken-mama-ngozi-seed2.json";
const FIXED = "fixed-mama-ngozi-seed2.json";

let dir;
let summaryPath;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "gc-haunt-summary-"));
  summaryPath = join(dir, "step-summary.md");
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** Copies one committed run into the temp folder. Returns its new path and its parsed content. */
async function copyRun(file) {
  const path = join(dir, file);
  await copyFile(join(RUNS, file), path);
  return { path, report: JSON.parse(await readFile(path, "utf8")) };
}

/** Runs the script with captured stdout and stderr. The env defaults to a step summary file in `dir`. */
async function haunt(argv, { env = { GITHUB_STEP_SUMMARY: summaryPath }, formatReceipt } = {}) {
  const out = [];
  const errors = [];
  const result = await runHauntSummary(argv, env, {
    stdout: (text) => out.push(text),
    stderr: (line) => errors.push(line),
    formatReceipt,
  });
  return { result, stdout: out.join(""), stderr: errors };
}

const argvFor = (path, mode, exitCode) => ["--report", path, "--mode", mode, "--exit-code", exitCode];
const headerLines = (mode, outcome, exitCode) => [`Mode: ${mode}`, `Outcome: ${outcome}`, `Exit code: ${exitCode}`];
const nonBlankLines = (text) => text.split("\n").filter((line) => line.trim() !== "");
const hauntingsOf = (report) => report.verdicts.filter((verdict) => verdict.verdict === "haunting");
const receiptsOf = (report) => hauntingsOf(report).map((haunting) => formatBugReceiptMarkdown(haunting, report.trace));

/**
 * Removes the given receipts from the output, which must hold them in this order, and returns what is left.
 * A missing or out-of-order receipt fails the calling test.
 */
function stripReceipts(output, receipts) {
  let cursor = 0;
  let rest = "";
  for (const [index, receipt] of receipts.entries()) {
    const at = output.indexOf(receipt, cursor);
    expect(at, `receipt ${index + 1} appears once, after the one before it`).toBeGreaterThanOrEqual(0);
    rest += output.slice(cursor, at);
    cursor = at + receipt.length;
  }
  return rest + output.slice(cursor);
}

describe("the broken sample run", () => {
  it("writes the header and exactly one receipt per haunting verdict, in order", async () => {
    const { path, report } = await copyRun(BROKEN);
    const receipts = receiptsOf(report);
    expect(receipts.length).toBeGreaterThan(1);

    const { result, stdout, stderr } = await haunt(argvFor(path, "broken", "3"));
    const output = await readFile(summaryPath, "utf8");

    expect(result).toEqual({ exitCode: 0 });
    expect(stdout).toBe("");
    expect(stderr).toEqual([]);
    expect(output.split("\n")).toEqual(expect.arrayContaining(headerLines("broken", report.outcome, "3")));
    // Header + the receipts + nothing else: a missing, extra or reordered receipt breaks this.
    expect(nonBlankLines(stripReceipts(output, receipts))).toEqual(headerLines("broken", report.outcome, "3"));
  });

  it("never prints the PIN", async () => {
    const { path, report } = await copyRun(BROKEN);
    const pin = report.trace.goal.facts.pin;
    // Guard against a vacuous pass: the PIN is a real value, and it is in the raw trace.
    expect(typeof pin).toBe("string");
    expect(pin).not.toBe("");
    expect(JSON.stringify(report.trace)).toContain(pin);

    await haunt(argvFor(path, "broken", "3"));

    expect(await readFile(summaryPath, "utf8")).not.toContain(pin);
  });
});

describe("the fixed sample run", () => {
  it("writes the header and `No proven hauntings.` with no receipt", async () => {
    const { path, report } = await copyRun(FIXED);
    expect(hauntingsOf(report)).toEqual([]);

    const { result, stdout, stderr } = await haunt(argvFor(path, "fixed", "0"));
    const output = await readFile(summaryPath, "utf8");

    expect(result).toEqual({ exitCode: 0 });
    expect(stdout).toBe("");
    expect(stderr).toEqual([]);
    expect(output.split("\n")).toContain("No proven hauntings.");
    // Any receipt would add lines beyond these.
    expect(nonBlankLines(output)).toEqual([...headerLines("fixed", report.outcome, "0"), "No proven hauntings."]);
  });
});

describe("a report that is missing or unusable", () => {
  it("states that no report was written when the file does not exist", async () => {
    const { result, stdout, stderr } = await haunt(argvFor(join(dir, "never-written.json"), "broken", "1"));
    const lines = nonBlankLines(await readFile(summaryPath, "utf8"));

    expect(result).toEqual({ exitCode: 0 });
    expect(stdout).toBe("");
    expect(stderr).toEqual([]);
    expect(lines.slice(0, 3)).toEqual(headerLines("broken", "no report", "1"));
    expect(lines).toHaveLength(4);
    expect(lines[3]).toMatch(/wrote no report/);
  });

  it.each([
    ["a file that is not JSON", "this is not json {"],
    ["an empty file", ""],
    ["JSON without an outcome", JSON.stringify({ verdicts: [], trace: {} })],
    ["JSON without verdicts", JSON.stringify({ outcome: "dropped", trace: {} })],
    ["JSON without a trace", JSON.stringify({ outcome: "dropped", verdicts: [] })],
    ["a JSON array", "[]"],
  ])("states that the report could not be read for %s", async (_label, content) => {
    const path = join(dir, "bad-report.json");
    await writeFile(path, content, "utf8");

    const { result, stdout, stderr } = await haunt(argvFor(path, "broken", "1"));
    const lines = nonBlankLines(await readFile(summaryPath, "utf8"));

    expect(result).toEqual({ exitCode: 0 });
    expect(stdout).toBe("");
    expect(stderr).toEqual([]);
    expect(lines.slice(0, 3)).toEqual(headerLines("broken", "unreadable report", "1"));
    // One status line and no receipt.
    expect(lines).toHaveLength(4);
    expect(lines[3]).toMatch(/could not be read/);
  });
});

describe("where the output goes", () => {
  it("writes to stdout and creates no file when GITHUB_STEP_SUMMARY is unset", async () => {
    const { path, report } = await copyRun(FIXED);

    const { result, stdout, stderr } = await haunt(argvFor(path, "fixed", "0"), { env: {} });

    expect(result).toEqual({ exitCode: 0 });
    expect(stderr).toEqual([]);
    expect(nonBlankLines(stdout)).toEqual([...headerLines("fixed", report.outcome, "0"), "No proven hauntings."]);
    await expect(stat(summaryPath)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("appends to the file named by GITHUB_STEP_SUMMARY and leaves stdout empty", async () => {
    const broken = await copyRun(BROKEN);
    const fixed = await copyRun(FIXED);
    await writeFile(summaryPath, "earlier step output\n", "utf8");

    const first = await haunt(argvFor(broken.path, "broken", "3"));
    const second = await haunt(argvFor(fixed.path, "fixed", "0"));
    const output = await readFile(summaryPath, "utf8");

    expect(first.stdout).toBe("");
    expect(second.stdout).toBe("");
    expect(output.startsWith("earlier step output\n")).toBe(true);
    const brokenAt = output.indexOf("Mode: broken");
    const fixedAt = output.indexOf("Mode: fixed");
    expect(brokenAt).toBeGreaterThan(0);
    expect(fixedAt).toBeGreaterThan(brokenAt);
  });

  it("reports whether the text was written", async () => {
    const written = [];
    const complaints = [];
    const stdout = (text) => written.push(text);
    const stderr = (line) => complaints.push(line);

    expect(await writeStepSummary({ GITHUB_STEP_SUMMARY: summaryPath }, "one\n", stdout, stderr)).toBe(true);
    expect(await writeStepSummary({}, "two\n", stdout, stderr)).toBe(true);
    expect(await writeStepSummary({ GITHUB_STEP_SUMMARY: dir }, "three\n", stdout, stderr)).toBe(false);

    expect(await readFile(summaryPath, "utf8")).toBe("one\n");
    expect(written).toEqual(["two\n"]);
    expect(complaints).toHaveLength(1);
  });
});

describe("argument parsing", () => {
  it("reads --report, --mode and --exit-code from a fully specified argv", () => {
    expect(parseArgs(["--report", "out/report-broken-1.json", "--mode", "broken", "--exit-code", "3"])).toEqual({
      reportPath: "out/report-broken-1.json",
      mode: "broken",
      exitCode: "3",
    });
  });
});

describe("a receipt that cannot be formatted", () => {
  it("replaces only that haunting's receipt with an unavailable line", async () => {
    const { path, report } = await copyRun(BROKEN);
    const hauntings = hauntingsOf(report);
    expect(hauntings.length).toBeGreaterThan(2);
    const failing = 2; // 1-based position among the haunting verdicts
    const secret = "FORMATTER-INTERNALS-DO-NOT-PRINT";

    const calls = [];
    const formatReceipt = (haunting, trace) => {
      calls.push({ haunting, trace });
      if (calls.length === failing) throw new Error(secret);
      return formatBugReceiptMarkdown(haunting, trace);
    };
    const { result, stdout, stderr } = await haunt(argvFor(path, "broken", "3"), { formatReceipt });
    const output = await readFile(summaryPath, "utf8");

    expect(result).toEqual({ exitCode: 0 });
    expect(stdout).toBe("");
    expect(stderr).toEqual([]);
    // The formatter got every haunting, in order, with the report's trace.
    expect(calls.map((call) => call.haunting)).toEqual(hauntings);
    for (const call of calls) expect(call.trace).toEqual(report.trace);
    // The other receipts are all still there, in order; the failed one is the only other line.
    const receipts = receiptsOf(report).filter((_receipt, index) => index + 1 !== failing);
    expect(nonBlankLines(stripReceipts(output, receipts))).toEqual([
      ...headerLines("broken", report.outcome, "3"),
      `Bug receipt unavailable for haunting ${failing}`,
    ]);
    expect(output).not.toContain(secret);
  });
});

describe("a step summary that cannot be written", () => {
  it("sends one short line to stderr, with no report content, and still exits 0", async () => {
    const { path, report } = await copyRun(BROKEN);
    const pin = report.trace.goal.facts.pin;

    // A directory cannot be appended to.
    const { result, stdout, stderr } = await haunt(argvFor(path, "broken", "3"), { env: { GITHUB_STEP_SUMMARY: dir } });

    expect(result).toEqual({ exitCode: 0 });
    expect(stdout).toBe("");
    expect(stderr).toHaveLength(1);
    const [line] = stderr;
    expect(line.trim()).not.toBe("");
    expect(line).not.toMatch(/[\r\n]/);
    for (const leak of [report.outcome, pin, report.trace.phoneNumber, path, dir, "Mode:", "Exit code:"]) {
      expect(line).not.toContain(leak);
    }
  });
});
