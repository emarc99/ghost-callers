#!/usr/bin/env node
// Renders one Ghost Callers run report (the CLI's `--out` file) as Markdown for the GitHub step summary.
// Zero LLM calls, zero network, no clock, no .env.
//
//   node scripts/haunt-summary.mjs --report <file.json> --mode <broken|fixed> --exit-code <n>
//
// With GITHUB_STEP_SUMMARY set the Markdown is appended to that file, otherwise it goes to stdout.
// It reads only `outcome`, `verdicts` and `trace` from the report. Each proven haunting becomes one bug
// receipt from `formatBugReceiptMarkdown`, the one place that masks the PIN. Nothing else from the
// report is printed, and no error message ever carries report content.
//
// Exit code: always 0. A summary problem must never hide the real exit-code verdict of the haunt step.

import { appendFile, readFile } from "node:fs/promises";
import { formatBugReceiptMarkdown } from "@ghost-callers/report";
import { isMain } from "../eval/util.mjs";

const UNKNOWN = "unknown";
const NO_REPORT_LINE = "Ghost Callers wrote no report for this attempt.";
const UNREADABLE_LINE = "The report could not be read.";
const NO_HAUNTINGS_LINE = "No proven hauntings.";
const WRITE_FAILED_LINE = "haunt-summary: could not write the step summary.";
const FAILED_LINE = "haunt-summary: could not produce the step summary.";

const isRecord = (value) => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Lenient argument parser. Understands `--report`, `--mode` and `--exit-code` followed by a value.
 * Unknown tokens are ignored. A flag with no value (last token, or followed by another `--flag`) stays
 * undefined and does not swallow the next flag. A repeated flag keeps its last value. Never throws.
 * @param {readonly string[]} argv
 * @returns {{ reportPath: string | undefined, mode: string | undefined, exitCode: string | undefined }}
 */
export function parseArgs(argv) {
  const args = { reportPath: undefined, mode: undefined, exitCode: undefined };
  const keys = { "--report": "reportPath", "--mode": "mode", "--exit-code": "exitCode" };
  const tokens = Array.isArray(argv) ? argv : [];
  for (let i = 0; i < tokens.length; i += 1) {
    const key = typeof tokens[i] === "string" ? keys[tokens[i]] : undefined;
    if (key === undefined) continue;
    const value = tokens[i + 1];
    if (typeof value !== "string" || value.startsWith("--")) continue;
    args[key] = value;
    i += 1;
  }
  return args;
}

/** `broken` or `fixed` as given, anything else `unknown`. */
export function normalizeMode(raw) {
  return raw === "broken" || raw === "fixed" ? raw : UNKNOWN;
}

/** A non-negative integer as digits, anything else `unknown`. */
export function normalizeExitCode(raw) {
  if (typeof raw === "string" && /^[0-9]+$/.test(raw)) return raw;
  if (typeof raw === "number" && Number.isSafeInteger(raw) && raw >= 0) return String(raw);
  return UNKNOWN;
}

/**
 * Reads and loosely checks one run report. Never throws.
 *   no_report   the path is missing or names no file
 *   unreadable  the file cannot be read, is not JSON, or lacks a string `outcome`, an array `verdicts`
 *               or an object `trace`
 *   ok          the parsed report
 * @param {string | undefined} path
 * @returns {Promise<{ status: "no_report" } | { status: "unreadable" } | { status: "ok", report: any }>}
 */
export async function readRunReport(path) {
  if (typeof path !== "string" || path === "") return { status: "no_report" };
  let text;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    const code = isRecord(error) ? error.code : undefined;
    return { status: code === "ENOENT" || code === "ENOTDIR" ? "no_report" : "unreadable" };
  }
  let report;
  try {
    report = JSON.parse(text);
  } catch {
    return { status: "unreadable" };
  }
  const ok =
    isRecord(report) && typeof report.outcome === "string" && Array.isArray(report.verdicts) && isRecord(report.trace);
  return ok ? { status: "ok", report } : { status: "unreadable" };
}

/**
 * Turns a read result into the step-summary Markdown. Never throws.
 * It uses only `outcome`, `verdicts` and `trace` of the report. The text always ends with a blank line,
 * so the summaries of several attempts appended to one file stay apart.
 * @param {Awaited<ReturnType<typeof readRunReport>>} read
 * @param {unknown} mode            Normalized again here, so a raw value is safe.
 * @param {unknown} exitCode        Normalized again here, so a raw value is safe.
 * @param {(haunting: any, trace: any) => string} [formatReceipt]  Replaceable so a test can force a throw.
 */
export function renderSummaryMarkdown(read, mode, exitCode, formatReceipt = formatBugReceiptMarkdown) {
  const header = (outcome) => [`Mode: ${normalizeMode(mode)}`, `Outcome: ${outcome}`, `Exit code: ${normalizeExitCode(exitCode)}`].join("\n");
  const status = isRecord(read) ? read.status : undefined;

  if (status === "no_report") return `${header("no report")}\n\n${NO_REPORT_LINE}\n\n`;
  if (status !== "ok" || !isRecord(read.report)) return `${header("unreadable report")}\n\n${UNREADABLE_LINE}\n\n`;

  const { outcome, verdicts, trace } = read.report;
  const blocks = [header(outcome)];
  const hauntings = Array.isArray(verdicts) ? verdicts.filter((v) => isRecord(v) && v.verdict === "haunting") : [];
  if (hauntings.length === 0) {
    blocks.push(NO_HAUNTINGS_LINE);
  } else {
    hauntings.forEach((haunting, index) => {
      let receipt;
      try {
        receipt = formatReceipt(haunting, trace);
      } catch {
        receipt = undefined;
      }
      blocks.push(typeof receipt === "string" ? receipt : `Bug receipt unavailable for haunting ${index + 1}`);
    });
  }
  return `${blocks.join("\n\n")}\n\n`;
}

/**
 * Appends the text to the file named by GITHUB_STEP_SUMMARY, or writes it to stdout when that is unset.
 * A failed write sends one generic line to stderr (no path, no report content). Never throws.
 * @param {Record<string, string | undefined>} env
 * @param {string} text
 * @param {(text: string) => void} writeStdout
 * @param {(line: string) => void} writeStderr  Receives one line without a trailing newline.
 * @returns {Promise<boolean>} true when the text was written
 */
export async function writeStepSummary(env, text, writeStdout, writeStderr) {
  const target = isRecord(env) ? env.GITHUB_STEP_SUMMARY : undefined;
  try {
    if (typeof target === "string" && target !== "") await appendFile(target, text, "utf8");
    else writeStdout(text);
    return true;
  } catch {
    try {
      writeStderr(WRITE_FAILED_LINE);
    } catch {
      // Nothing left to report to.
    }
    return false;
  }
}

/**
 * The whole job: parse the arguments, read the report, render, write. Catches every failure and always
 * resolves with exit code 0.
 * @param {readonly string[]} argv
 * @param {Record<string, string | undefined>} [env]
 * @param {{ stdout?: (text: string) => void, stderr?: (line: string) => void, formatReceipt?: (haunting: any, trace: any) => string }} [deps]
 * @returns {Promise<{ exitCode: 0 }>}
 */
export async function runHauntSummary(argv, env = process.env, deps = {}) {
  const stdout = deps.stdout ?? ((text) => process.stdout.write(text));
  const stderr = deps.stderr ?? ((line) => process.stderr.write(`${line}\n`));
  const formatReceipt = deps.formatReceipt ?? formatBugReceiptMarkdown;
  try {
    const args = parseArgs(argv);
    const read = await readRunReport(args.reportPath);
    const text = renderSummaryMarkdown(read, normalizeMode(args.mode), normalizeExitCode(args.exitCode), formatReceipt);
    await writeStepSummary(env, text, stdout, stderr);
  } catch {
    try {
      stderr(FAILED_LINE);
    } catch {
      // Nothing left to report to.
    }
  }
  return { exitCode: 0 };
}

if (isMain(import.meta.url)) {
  try {
    await runHauntSummary(process.argv.slice(2), process.env);
  } catch {
    // runHauntSummary never rejects; this keeps the exit code 0 even if that ever changes.
  }
  process.exitCode = 0;
}
