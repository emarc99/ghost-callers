#!/usr/bin/env node
// Offline scorer. Zero LLM calls, zero network, no clock, no .env.
//
//   pnpm build && pnpm eval:score [--runs-dir eval/runs] [--out eval/summary.json]
//
// For every committed run it re-measures the trace (collectEvidence) and re-judges the model's raw
// complaints (applyGuard) from the data stored in the run file alone, and checks the result equals
// what the file recorded. Then it compares two readings of the same runs:
//   Model alone   every raw complaint taken at face value, by the kind the model claimed
//   With guard    only the complaints the guard proved (haunting verdicts)
//
// Exit codes: 0 scored and reproduced, 1 a run did not reproduce or could not be read, 2 no runs.
// With a mismatch it prints the table, names the runs, and does NOT write the summary.

import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { collectEvidence } from "@ghost-callers/evidence";
import { applyGuard } from "@ghost-callers/guard";
import { PLANTED_BUGS } from "@ghost-callers/haunted-bank/engine";
import { DEFAULT_RUNS_DIR, DEFAULT_SUMMARY_PATH, isMain } from "./util.mjs";

export const SUMMARY_VERSION = 1;

/** The guard's rows 1 to 4, in the words a reader of the table needs. */
export const RULE_MEANINGS = {
  1: "cites no measurement",
  2: "cites an id that was never measured",
  3: "is about something the simulator can't measure",
  4: "cites measured ids, but none of the kind it claims",
};
const RULES = [1, 2, 3, 4];
const MODES = ["broken", "fixed"];

/** Planted kinds, in the bank's own order. Read from the engine, never typed here. */
export const PLANTED_KINDS = PLANTED_BUGS.map((bug) => bug.kind);

/**
 * The kind a complaint claims, spelled the way a reader would. Deliberately NOT the guard's own
 * function: the "model alone" baseline must not borrow the guard's judgment, only its spelling rules.
 */
export function claimedKind(kind) {
  if (typeof kind !== "string") return null;
  const normalized = kind.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  return normalized === "" ? null : normalized;
}

const asJson = (value) => JSON.parse(JSON.stringify(value));
const byCodeUnit = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const inPlantedOrder = (kinds) => PLANTED_KINDS.filter((kind) => kinds.has(kind));
const isRecord = (value) => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Re-runs the measurement and the guard on one run file's stored data.
 * Returns the re-scored evidence and verdicts plus the names of any parts that differ from the file.
 * @param {import("@ghost-callers/report").RunReport} report
 */
export function rescore(report) {
  const snapshot = report.ledgerDebits === null ? undefined : { debits: report.ledgerDebits };
  const evidence = asJson(collectEvidence(report.trace, report.persona, snapshot));
  const verdicts = asJson(applyGuard(report.draft.complaints, evidence));
  const differs = [];
  if (!isDeepStrictEqual(evidence, report.evidence)) differs.push("evidence");
  if (!isDeepStrictEqual(verdicts, report.verdicts)) differs.push("verdicts");
  const hauntings = verdicts.filter((v) => v.verdict === "haunting").length;
  if (hauntings !== report.hauntings) differs.push("hauntings");
  if (verdicts.length - hauntings !== report.whispers) differs.push("whispers");
  return { evidence, verdicts, differs };
}

/** One run's numbers, computed from the re-scored verdicts and the raw complaints. */
function scoreOne(file, report, scored) {
  const claimed = new Set();
  for (const complaint of report.draft.complaints) {
    const kind = claimedKind(complaint.kind);
    if (kind !== null) claimed.add(kind);
  }
  const proven = new Set();
  const whispersByRule = { 1: 0, 2: 0, 3: 0, 4: 0 };
  for (const verdict of scored.verdicts) {
    if (verdict.verdict === "haunting") {
      const kind = verdict.evidence[0]?.kind;
      if (kind !== undefined) proven.add(kind);
    } else if (verdict.rule in whispersByRule) {
      whispersByRule[verdict.rule] += 1;
    }
  }
  return {
    file,
    mode: report.target.mode,
    caller: report.persona.id,
    seed: report.trace.seed,
    outcome: report.outcome,
    goalReached: report.goalReached,
    redials: report.trace.redials,
    rawComplaints: report.draft.complaints.length,
    claimedKinds: claimed,
    measuredKinds: new Set(scored.evidence.map((item) => item.kind)),
    provenKinds: proven,
    hauntings: scored.verdicts.filter((v) => v.verdict === "haunting").length,
    whispers: scored.verdicts.filter((v) => v.verdict === "whisper").length,
    whispersByRule,
    lens: report.persona.lens.evidenceKinds,
  };
}

const union = (sets) => new Set(sets.flatMap((set) => [...set]));

/**
 * Builds the summary from already-scored runs.
 * `reproduced` counts runs whose re-scored evidence and verdicts equal their files.
 * @param {{ file: string, report: object, scored: ReturnType<typeof rescore> }[]} entries
 */
export function summarize(entries) {
  const rows = entries.map(({ file, report, scored }) => scoreOne(file, report, scored));
  const byMode = (mode) => rows.filter((row) => row.mode === mode);
  const broken = byMode("broken");
  const fixed = byMode("fixed");
  const planted = new Set(PLANTED_KINDS);

  const claimedPlanted = inPlantedOrder(new Set([...union(broken.map((r) => r.claimedKinds))].filter((k) => planted.has(k))));
  const provenPlanted = inPlantedOrder(new Set([...union(broken.map((r) => r.provenKinds))].filter((k) => planted.has(k))));
  const measuredPlanted = inPlantedOrder(new Set([...union(broken.map((r) => r.measuredKinds))].filter((k) => planted.has(k))));
  const otherProven = [...union(broken.map((r) => r.provenKinds))].filter((k) => !planted.has(k)).sort(byCodeUnit);
  const lensKinds = union(rows.map((r) => new Set(r.lens)));
  const outsideEveryLens = PLANTED_KINDS.filter((kind) => !lensKinds.has(kind));
  const fixedProvenKinds = [...union(fixed.map((r) => r.provenKinds))].sort(byCodeUnit);

  const byRule = {};
  for (const rule of RULES) {
    const brokenCount = broken.reduce((sum, r) => sum + r.whispersByRule[rule], 0);
    const fixedCount = fixed.reduce((sum, r) => sum + r.whispersByRule[rule], 0);
    byRule[rule] = { reason: RULE_MEANINGS[rule], broken: brokenCount, fixed: fixedCount, total: brokenCount + fixedCount };
  }

  return {
    summaryVersion: SUMMARY_VERSION,
    runs: { total: rows.length, broken: broken.length, fixed: fixed.length },
    plantedBugs: { total: PLANTED_KINDS.length, kinds: PLANTED_KINDS },
    broken: {
      modelAlone: { found: claimedPlanted.length, kinds: claimedPlanted },
      withGuard: { found: provenPlanted.length, kinds: provenPlanted },
      measuredBySimulator: { found: measuredPlanted.length, kinds: measuredPlanted },
      outsideEveryCallersLens: outsideEveryLens,
      otherProvenKinds: otherProven,
      hauntings: broken.reduce((sum, r) => sum + r.hauntings, 0),
      doubleDebitRuns: broken.filter((r) => r.provenKinds.has("double_charge")).length,
      transfersCompleted: broken.filter((r) => r.goalReached).length,
    },
    fixed: {
      modelAlone: { falseAlarms: fixed.reduce((sum, r) => sum + r.rawComplaints, 0) },
      withGuard: { falseAlarms: fixed.reduce((sum, r) => sum + r.hauntings, 0), kinds: fixedProvenKinds },
      transfersCompleted: fixed.filter((r) => r.goalReached).length,
    },
    whispers: {
      total: rows.reduce((sum, r) => sum + r.whispers, 0),
      byRule,
    },
    perRun: rows.map((row) => ({
      file: row.file,
      mode: row.mode,
      caller: row.caller,
      seed: row.seed,
      outcome: row.outcome,
      goalReached: row.goalReached,
      redials: row.redials,
      rawComplaints: row.rawComplaints,
      hauntings: row.hauntings,
      whispers: row.whispers,
      provenKinds: inPlantedOrder(row.provenKinds).concat([...row.provenKinds].filter((k) => !planted.has(k)).sort(byCodeUnit)),
    })),
  };
}

const list = (kinds) => (kinds.length === 0 ? "none" : kinds.map((kind) => `\`${kind}\``).join(", "));

/** The Markdown report. `reproduced` and `problems` come from the run loop, not from the summary. */
export function renderMarkdown(summary, { reproduced, problems = [], skipped = [] }) {
  const { broken, fixed, whispers, runs } = summary;
  const out = [];
  out.push("# Ghost Callers eval");
  out.push("");
  out.push(
    `Re-scored ${runs.total} run(s) offline (${runs.broken} broken, ${runs.fixed} fixed): ` +
      `${reproduced}/${runs.total} reproduced the committed verdicts exactly.`,
  );
  out.push("");
  out.push("| | Model alone (raw complaints) | With guard (proven hauntings) |");
  out.push("|---|---|---|");
  out.push(
    `| Planted bugs found on broken (of ${summary.plantedBugs.total}) | ${broken.modelAlone.found} | ${broken.withGuard.found} |`,
  );
  out.push(`| Kinds found | ${list(broken.modelAlone.kinds)} | ${list(broken.withGuard.kinds)} |`);
  out.push(`| False alarms on fixed (${runs.fixed} run(s)) | ${fixed.modelAlone.falseAlarms} | ${fixed.withGuard.falseAlarms} |`);
  out.push(`| Whispers demoted | 0 (no guard) | ${whispers.total} |`);
  out.push("");
  out.push("Model alone counts a bug as found when any raw complaint claims its kind, proof or not.");
  out.push("False alarms are every raw complaint (model alone) or every proven haunting (with guard) on the fixed bank, which has no planted bugs.");
  out.push("");
  out.push("## Whispers demoted, by guard rule");
  out.push("");
  out.push("| Rule | The complaint... | Broken | Fixed | Total |");
  out.push("|---|---|---|---|---|");
  for (const rule of RULES) {
    const row = whispers.byRule[rule];
    out.push(`| ${rule} | ${row.reason} | ${row.broken} | ${row.fixed} | ${row.total} |`);
  }
  out.push("");
  out.push("## Planted bugs");
  out.push("");
  out.push("| Bug (evidence kind) | Measured by the simulator | Model alone claimed | Guard proved |");
  out.push("|---|---|---|---|");
  for (const kind of summary.plantedBugs.kinds) {
    const mark = (set) => (set.includes(kind) ? "yes" : "no");
    out.push(
      `| \`${kind}\` | ${mark(broken.measuredBySimulator.kinds)} | ${mark(broken.modelAlone.kinds)} | ${mark(broken.withGuard.kinds)} |`,
    );
  }
  out.push("");
  if (broken.outsideEveryCallersLens.length > 0) {
    out.push(
      `No caller's lens includes ${list(broken.outsideEveryCallersLens)}, so the simulator never measures ${broken.outsideEveryCallersLens.length === 1 ? "it" : "them"} for these callers and the guard cannot prove ${broken.outsideEveryCallersLens.length === 1 ? "it" : "them"}.`,
    );
  }
  if (broken.otherProvenKinds.length > 0) {
    out.push(`Also proven on the broken bank, not planted bugs: ${list(broken.otherProvenKinds)}.`);
  }
  if (fixed.withGuard.kinds.length > 0) {
    out.push(`Proven on the fixed bank (each backed by a measurement, so check them): ${list(fixed.withGuard.kinds)}.`);
  }
  out.push(
    `Broken bank: ${runs.broken} run(s), ${broken.hauntings} proven haunting(s), ${broken.doubleDebitRuns} double-debit run(s), ` +
      `${broken.transfersCompleted}/${runs.broken} transfers completed. Fixed bank: ${fixed.transfersCompleted}/${runs.fixed} transfers completed.`,
  );
  out.push("");
  out.push("## Runs");
  out.push("");
  out.push("| Run | Outcome | Raw complaints | Hauntings | Whispers | Proven kinds |");
  out.push("|---|---|---|---|---|---|");
  for (const run of summary.perRun) {
    out.push(
      `| ${run.file} | ${run.outcome} | ${run.rawComplaints} | ${run.hauntings} | ${run.whispers} | ${run.provenKinds.length === 0 ? "none" : run.provenKinds.join(", ")} |`,
    );
  }
  if (skipped.length > 0) {
    out.push("");
    out.push(`Skipped (not run reports): ${skipped.join(", ")}.`);
  }
  if (problems.length > 0) {
    out.push("");
    out.push("## Problems");
    out.push("");
    for (const problem of problems) out.push(`- ${problem}`);
  }
  return `${out.join("\n")}\n`;
}

/**
 * Reads and parses every *.json in a folder, in file-name order. Never throws.
 * A file that isn't run-shaped (no schemaVersion and trace, like a summary) is skipped and named,
 * the same way apps/web skips it. Unreadable JSON, or a run-shaped file that can't be scored, is a problem.
 */
export async function readRuns(runsDir) {
  let names;
  try {
    names = (await readdir(runsDir)).filter((name) => name.endsWith(".json")).sort(byCodeUnit);
  } catch {
    return { names: [], files: [], problems: [], skipped: [] };
  }
  const files = [];
  const problems = [];
  const skipped = [];
  for (const name of names) {
    let report;
    try {
      report = JSON.parse(await readFile(join(runsDir, name), "utf8"));
    } catch {
      problems.push(`${name}: could not be read as JSON.`);
      continue;
    }
    if (!isRecord(report) || !Object.hasOwn(report, "schemaVersion") || !Object.hasOwn(report, "trace")) {
      skipped.push(name);
      continue;
    }
    const usable =
      report.schemaVersion === 1 &&
      isRecord(report.trace) &&
      isRecord(report.persona) &&
      isRecord(report.target) &&
      isRecord(report.draft) &&
      Array.isArray(report.draft.complaints) &&
      Array.isArray(report.evidence) &&
      Array.isArray(report.verdicts) &&
      MODES.includes(report.target.mode);
    if (!usable) {
      problems.push(`${name}: is not a run report with target.mode "broken" or "fixed".`);
      continue;
    }
    files.push({ file: name, report });
  }
  return { names, files, problems, skipped };
}

/**
 * Scores a folder of runs.
 * @param {object} [options]
 * @param {string} [options.runsDir]
 * @param {string} [options.summaryPath]
 * @param {boolean} [options.write]  Write the summary file. Default true.
 * @param {(text: string) => void} [options.log]
 * @param {(text: string) => void} [options.logError]
 */
export async function runScore(options = {}) {
  const runsDir = resolve(options.runsDir ?? DEFAULT_RUNS_DIR);
  const summaryPath = resolve(options.summaryPath ?? DEFAULT_SUMMARY_PATH);
  const write = options.write ?? true;
  const log = options.log ?? ((text) => process.stdout.write(text));
  const logError = options.logError ?? ((text) => process.stderr.write(`${text}\n`));

  const { names, files, problems, skipped } = await readRuns(runsDir);
  if (names.length === 0 || (files.length === 0 && problems.length === 0)) {
    logError("No runs found. Run `pnpm eval:run` first, or pass --runs-dir.");
    return { exitCode: 2, summary: null, markdown: null, problems: [], skipped };
  }

  const entries = [];
  let reproduced = 0;
  for (const { file, report } of files) {
    let scored;
    try {
      scored = rescore(report);
    } catch {
      problems.push(`${file}: could not be re-scored.`);
      continue;
    }
    if (scored.differs.length === 0) reproduced += 1;
    else problems.push(`${file}: re-scored ${scored.differs.join(" and ")} differ from the committed file.`);
    entries.push({ file, report, scored });
  }

  const summary = summarize(entries);
  const markdown = renderMarkdown(summary, { reproduced, problems, skipped });
  log(markdown);

  const clean = problems.length === 0;
  if (!clean) {
    logError(`${problems.length} problem(s). The summary was not written.`);
    return { exitCode: 1, summary, markdown, problems, skipped };
  }
  if (write) {
    await mkdir(dirname(summaryPath), { recursive: true });
    await writeFile(summaryPath, `${JSON.stringify(summary, null, 2)}\n`, "utf8");
  }
  return { exitCode: 0, summary, markdown, problems, skipped };
}

function parseArgs(argv) {
  const options = {};
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i];
    const value = argv[i + 1];
    if (flag === "--help" || flag === "-h") return { help: true };
    if ((flag === "--runs-dir" || flag === "--out") && value !== undefined && value !== "") {
      options[flag === "--runs-dir" ? "runsDir" : "summaryPath"] = value;
    } else {
      return { error: `Unknown or incomplete argument: ${flag}` };
    }
  }
  return { options };
}

const USAGE = "Usage: node eval/score.mjs [--runs-dir <dir>] [--out <summary.json>]";

if (isMain(import.meta.url)) {
  const parsed = parseArgs(process.argv.slice(2));
  if (parsed.help) {
    console.log(USAGE);
  } else if (parsed.error) {
    console.error(parsed.error);
    console.error(USAGE);
    process.exitCode = 2;
  } else {
    runScore(parsed.options).then(
      (result) => {
        process.exitCode = result.exitCode;
      },
      () => {
        console.error("Scoring failed: an unexpected error occurred.");
        process.exitCode = 1;
      },
    );
  }
}
