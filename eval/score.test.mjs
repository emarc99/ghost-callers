// Offline tests for eval/score.mjs. No network, no LLM, no clock.
//
// Fixture data: the two sample runs in apps/web/src/runs/fixtures. They are real pipeline output and
// a drift check keeps them current, so they are a trustworthy source of truth. They are copied into
// a temp folder per test. Nothing run-shaped may be committed under eval/ except real runs, because
// apps/web loads every run-shaped JSON file it finds there.

import { copyFile, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { looksLikeRun } from "../apps/web/src/runs/validate.ts";
import { PLANTED_KINDS, claimedKind, rescore, runScore } from "./score.mjs";

const FIXTURES = fileURLToPath(new URL("../apps/web/src/runs/fixtures/", import.meta.url));
const FIXTURE_FILES = ["broken-mama-ngozi.json", "fixed-mama-ngozi.json"];

let dir;
let summaryPath;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "gc-score-"));
  summaryPath = join(dir, "out", "summary.json");
  for (const file of FIXTURE_FILES) await copyFile(join(FIXTURES, file), join(dir, file));
});

afterEach(async () => {
  vi.restoreAllMocks();
  await rm(dir, { recursive: true, force: true });
});

/** Scores `dir`, collecting what would have been printed. */
async function score(extra = {}) {
  const out = [];
  const errors = [];
  const result = await runScore({
    runsDir: dir,
    summaryPath,
    log: (text) => out.push(text),
    logError: (text) => errors.push(text),
    ...extra,
  });
  return { ...result, out: out.join(""), errors: errors.join("\n") };
}

const readJson = async (path) => JSON.parse(await readFile(path, "utf8"));

describe("scoring the committed sample runs", () => {
  it("reproduces both runs and writes the summary", async () => {
    const result = await score();
    expect(result.exitCode).toBe(0);
    expect(result.problems).toEqual([]);
    expect(result.out).toContain("2/2 reproduced the committed verdicts exactly");
    expect((await readJson(summaryPath)).runs).toEqual({ total: 2, broken: 1, fixed: 1 });
  });

  it("counts planted bugs found, model alone against with the guard", async () => {
    const { summary } = await score();
    // The broken sample run claims six planted kinds and proves the same six.
    const six = ["over_length", "deep_menu", "no_way_back", "slow_reply", "unclear_confirmation", "pin_exposed"];
    expect(summary.broken.modelAlone).toEqual({ found: 6, kinds: six });
    expect(summary.broken.withGuard).toEqual({ found: 6, kinds: six });
    expect(summary.plantedBugs.total).toBe(8);
    // Mama Ngozi's lens has neither of these two, so they are never measured for her.
    expect(summary.broken.outsideEveryCallersLens).toEqual(["input_kills_session", "double_charge"]);
  });

  it("shows the guard removing every false alarm on the fixed bank", async () => {
    const { summary } = await score();
    // The fixed sample run holds one raw complaint (it names no kind and cites nothing).
    expect(summary.fixed.modelAlone.falseAlarms).toBe(1);
    expect(summary.fixed.withGuard.falseAlarms).toBe(0);
    expect(summary.fixed.withGuard.kinds).toEqual([]);
    expect(summary.fixed.transfersCompleted).toBe(1);
  });

  it("groups whispers by guard rule", async () => {
    const { summary } = await score();
    // Broken run: one whisper naming no kind (rule 1) and one citing E99, never measured (rule 2).
    // Fixed run: one rule 1 whisper.
    expect(summary.whispers.total).toBe(3);
    expect(summary.whispers.byRule[1]).toMatchObject({ broken: 1, fixed: 1, total: 2 });
    expect(summary.whispers.byRule[2]).toMatchObject({ broken: 1, fixed: 0, total: 1 });
    expect(summary.whispers.byRule[3]).toMatchObject({ total: 0 });
    expect(summary.whispers.byRule[4]).toMatchObject({ total: 0 });
  });

  it("prints a Markdown table with both columns", async () => {
    const { out } = await score();
    expect(out).toContain("| | Model alone (raw complaints) | With guard (proven hauntings) |");
    expect(out).toContain("| Planted bugs found on broken (of 8) | 6 | 6 |");
    expect(out).toContain("| False alarms on fixed (1 run(s)) | 1 | 0 |");
    expect(out).toContain("## Whispers demoted, by guard rule");
    expect(out).toContain("| 1 | cites no measurement | 1 | 1 | 2 |");
    expect(out).toContain("| 2 | cites an id that was never measured | 1 | 0 | 1 |");
  });

  it("is deterministic: scoring twice gives a byte-identical summary and report", async () => {
    const first = await score();
    const firstBytes = await readFile(summaryPath, "utf8");
    const second = await score();
    expect(await readFile(summaryPath, "utf8")).toBe(firstBytes);
    expect(second.out).toBe(first.out);
  });
});

describe("summary.json", () => {
  it("is ignored by the web run loader", async () => {
    await score();
    const summary = await readJson(summaryPath);
    expect(looksLikeRun(summary)).toBe(false);
    expect(Object.hasOwn(summary, "schemaVersion")).toBe(false);
    expect(Object.hasOwn(summary, "trace")).toBe(false);
  });

  it("holds no timestamp, path, URL or key", async () => {
    await score();
    const text = await readFile(summaryPath, "utf8");
    expect(text).not.toMatch(/https?:\/\//);
    expect(text).not.toMatch(/\d{4}-\d{2}-\d{2}T/);
    expect(text).not.toContain(tmpdir());
  });

  it("lists every planted kind from the bank, not from a copy", () => {
    expect(PLANTED_KINDS).toHaveLength(8);
    expect(new Set(PLANTED_KINDS).size).toBe(8);
  });
});

describe("offline reproducibility check", () => {
  /** Edits one run file in place. */
  async function tamper(file, edit) {
    const path = join(dir, file);
    const run = await readJson(path);
    edit(run);
    await writeFile(path, JSON.stringify(run, null, 2), "utf8");
  }

  async function expectNotReproduced(file) {
    const result = await score();
    expect(result.exitCode).toBe(1);
    expect(result.problems.join("\n")).toContain(file);
    expect(result.out).toContain("Problems");
    // A summary that cannot be trusted is not written.
    await expect(readFile(summaryPath, "utf8")).rejects.toThrow();
  }

  it("flags a verdict that no longer matches its complaint", async () => {
    // Re-point a complaint at another evidence id without updating the stored verdict.
    await tamper("broken-mama-ngozi.json", (run) => {
      run.draft.complaints[0].cites = ["E2"];
    });
    await expectNotReproduced("broken-mama-ngozi.json");
  });

  it("flags evidence that the trace no longer produces", async () => {
    // Shorten the long balance screen so over_length is no longer measured.
    await tamper("broken-mama-ngozi.json", (run) => {
      const long = run.trace.steps.find((s) => s.record.screen?.overLimit);
      long.record.screen.overLimit = false;
      long.record.screenText = "Balance: NGN 50,000\n0. Back";
    });
    await expectNotReproduced("broken-mama-ngozi.json");
  });

  it("flags a stored count that disagrees with the verdicts", async () => {
    await tamper("fixed-mama-ngozi.json", (run) => {
      run.hauntings = 1;
    });
    await expectNotReproduced("fixed-mama-ngozi.json");
  });

  it("feeds the stored ledger into the re-score, so an invented double debit is caught", async () => {
    // Mama Ngozi's lens has no double_charge, so a ledger edit alone changes nothing for her.
    // With the kind in her lens, a second identical debit must produce new evidence, which the
    // stored evidence list does not hold.
    await tamper("broken-mama-ngozi.json", (run) => {
      run.persona.lens.evidenceKinds.push("double_charge");
      run.ledgerDebits = [...run.ledgerDebits, { ...run.ledgerDebits[0], id: "D2" }];
    });
    await expectNotReproduced("broken-mama-ngozi.json");
    const run = await readJson(join(dir, "broken-mama-ngozi.json"));
    expect(rescore(run).evidence.some((item) => item.kind === "double_charge")).toBe(true);
  });

  it("ignores a ledger edit for a caller whose lens does not measure double_charge", async () => {
    await tamper("broken-mama-ngozi.json", (run) => {
      run.ledgerDebits = [...run.ledgerDebits, { ...run.ledgerDebits[0], id: "D2" }];
    });
    expect((await score()).exitCode).toBe(0);
  });

  it("rescore() names the parts that differ and none when they match", async () => {
    const run = await readJson(join(dir, "broken-mama-ngozi.json"));
    expect(rescore(run).differs).toEqual([]);
    run.draft.complaints[0].cites = ["E2"];
    expect(rescore(run).differs).toContain("verdicts");
  });

  it("reports an unreadable file and a run-shaped but unusable one without crashing", async () => {
    await writeFile(join(dir, "broken.json"), "{ not json", "utf8");
    await writeFile(join(dir, "other.json"), JSON.stringify({ schemaVersion: 1, trace: {} }), "utf8");
    const result = await score();
    expect(result.exitCode).toBe(1);
    expect(result.problems.some((p) => p.startsWith("broken.json:"))).toBe(true);
    expect(result.problems.some((p) => p.startsWith("other.json:"))).toBe(true);
  });
});

describe("files in the runs folder that are not runs", () => {
  it("skips a previous summary.json instead of treating it as a corrupt run", async () => {
    // Regression: the scorer once rejected its own summary when both lived in one folder.
    await score({ summaryPath: join(dir, "summary.json") });
    const again = await score({ summaryPath: join(dir, "summary.json") });
    expect(again.exitCode).toBe(0);
    expect(again.problems).toEqual([]);
    expect(again.skipped).toEqual(["summary.json"]);
    expect(again.out).toContain("Skipped (not run reports): summary.json.");
    expect(again.summary.runs.total).toBe(2);
  });

  it("skips any JSON that lacks schemaVersion or trace, the same test apps/web applies", async () => {
    const samples = { "a.json": {}, "b.json": [], "c.json": { schemaVersion: 1 }, "d.json": { trace: {} }, "e.json": "text", "f.json": null };
    for (const [name, value] of Object.entries(samples)) await writeFile(join(dir, name), JSON.stringify(value), "utf8");
    const result = await score();
    expect(result.exitCode).toBe(0);
    expect(result.skipped).toEqual(Object.keys(samples));
    for (const value of Object.values(samples)) expect(looksLikeRun(value)).toBe(false);
  });

  it("exits 2 when the folder holds only non-run files", async () => {
    for (const file of FIXTURE_FILES) await rm(join(dir, file));
    await writeFile(join(dir, "summary.json"), JSON.stringify({ summaryVersion: 1 }), "utf8");
    const result = await score();
    expect(result.exitCode).toBe(2);
    expect(result.errors).toContain("pnpm eval:run");
  });
});

describe("empty and missing folders", () => {
  it("exits 2 with a hint when there are no runs", async () => {
    for (const file of await readdir(dir)) await rm(join(dir, file), { force: true });
    const result = await score();
    expect(result.exitCode).toBe(2);
    expect(result.errors).toContain("pnpm eval:run");
  });

  it("exits 2 when the folder does not exist", async () => {
    const result = await score({ runsDir: join(dir, "nope") });
    expect(result.exitCode).toBe(2);
  });
});

describe("zero LLM calls, zero network", () => {
  it("scores without touching fetch or a socket", async () => {
    const fetchSpy = vi.fn(() => {
      throw new Error("network used");
    });
    vi.stubGlobal("fetch", fetchSpy);
    const result = await score();
    vi.unstubAllGlobals();
    expect(result.exitCode).toBe(0);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("does not read the environment or import anything that can reach a network", async () => {
    const source = await readFile(fileURLToPath(new URL("./score.mjs", import.meta.url)), "utf8");
    expect(source).not.toMatch(/process\.env|GHOST_LLM|\bfetch\b|node:https?|node:net|node:dns|@hono\/node-server/);
    expect(source).not.toMatch(/Date\.now|new Date|performance\.now|Math\.random/);
    // It imports the guard and the evidence collector, which is the whole point.
    expect(source).toContain('from "@ghost-callers/guard"');
    expect(source).toContain('from "@ghost-callers/evidence"');
  });
});

describe("claimedKind", () => {
  it("spells kinds the way the guard does, without judging them", () => {
    expect(claimedKind("Over-Length")).toBe("over_length");
    expect(claimedKind("  no way back ")).toBe("no_way_back");
    expect(claimedKind("confusing wording")).toBe("confusing_wording");
    expect(claimedKind("")).toBeNull();
    expect(claimedKind(null)).toBeNull();
    expect(claimedKind(42)).toBeNull();
  });
});
