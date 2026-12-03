#!/usr/bin/env node
// Live eval: sends each shipped caller to the Haunted Bank in broken and fixed mode and commits
// every raw RunReport as eval/runs/<mode>-<caller>-seed<seed>.json.
//
//   pnpm build && pnpm eval:run [--seeds 2] [--callers mama-ngozi,musa,chidi] [--modes broken,fixed]
//                               [--skip-existing]
//
// It calls a real LLM (GHOST_LLM_* from the repo-root .env) and takes minutes: the broken bank
// really waits SLOW_DELAY_MS = 11000 at the PIN step, so slow_reply is measured, not simulated.
// 3 callers x 2 modes x 2 seeds = 12 runs by default. `--runs` is an alias of `--seeds`.
//
// Live API bursts: the LLM client is wrapped so calls start at least 600 ms apart, and a call that
// fails with llm_http_error, llm_timeout or llm_unreachable is retried up to 4 times after 2 s, 5 s,
// 12 s and 25 s. `--skip-existing` skips any run whose valid file is already in the output folder, so
// a burst that killed a few runs can be finished without paying for the rest again. A file left by a
// run that ended inconclusive (llm_error and the like) is not valid, so that run is done again.
//
// The bank runs in this process on an ephemeral 127.0.0.1 port, production: false, and both
// ledgers are reset through POST /__test/reset before every run. Seeds come from seeds.mjs.
// Reports never hold a key: the LLM config is read, used and dropped, and every file is scanned
// before it is written.
//
// Exit codes: 0 all runs finished, 1 a run failed or was inconclusive, 2 bad usage or config.

import { existsSync, readFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseEnv } from "node:util";
import { serve } from "@hono/node-server";
import { draftReport, personaPhoneConfig, runVisit } from "@ghost-callers/callers";
import { loadPersonas } from "@ghost-callers/callers/personas";
import { createOpenAiCompatibleClient, llmConfigFromEnv } from "@ghost-callers/callers/openai";
import { collectEvidence } from "@ghost-callers/evidence";
import { applyGuard } from "@ghost-callers/guard";
import { createApp, resolveBankConfig } from "@ghost-callers/haunted-bank";
import { createGatewayAdapter } from "@ghost-callers/phone/gateway";
import { buildReport } from "@ghost-callers/report";
import { DEFAULT_RUNS_DIR, REPO_ROOT, isMain } from "./util.mjs";
import { SERVICE_CODE, selectSeeds } from "./seeds.mjs";

export const EVAL_CALLERS = ["mama-ngozi", "musa", "chidi"];
export const EVAL_MODES = ["broken", "fixed"];
export const DEFAULT_SEEDS_PER_CALLER = 2;
export const MAX_SEEDS_PER_CALLER = 10;
/** The broken bank's PIN delay. Above the 10 s reply deadline, so it is measured as slow_reply. */
export const SLOW_DELAY_MS = 11000;
/** Longer than the 10 s reply deadline so a late reply is measured, not failed (as in the CLI). */
export const GATEWAY_TIMEOUT_MS = 30000;
/** The report never names the ephemeral port. */
export const REPORT_URL = "http://127.0.0.1/ussd";
/** Musa's double-charge path needs two full attempts (16 requests); the default budget of 20 leaves little slack. */
export const EVAL_VISIT_OPTIONS = Object.freeze({ maxSteps: 30 });

const INCONCLUSIVE = ["decision_failed", "llm_error", "phone_rejected"];
const SYNTHETIC_MSISDN = /^\+23480000000(0[1-9]|[1-9][0-9])$/;
const MSISDN_SHAPE = /\+234\d{10}(?!\d)/g;
const KEY_SHAPES = [/AIza[0-9A-Za-z_-]{20,}/, /sk-[0-9A-Za-z_-]{20,}/, /gsk_[0-9A-Za-z_-]{20,}/];

/** The file a run is committed to. */
export const runFileName = (mode, caller, seed) => `${mode}-${caller}-seed${seed}.json`;

/** Minimum gap between the starts of two LLM calls. */
export const LLM_PACE_MS = 600;
/** Waits before retry 1 to 4 of a failed LLM call. The number of entries is the number of retries. */
export const LLM_RETRY_DELAYS_MS = Object.freeze([2000, 5000, 12000, 25000]);
/** The only LLM errors worth retrying: the endpoint was busy, slow or unreachable, not wrong. */
const RETRYABLE_LLM_ERRORS = Object.freeze(["llm_http_error", "llm_timeout", "llm_unreachable"]);

const realSleep = (ms) =>
  new Promise((resolveSleep) => {
    setTimeout(resolveSleep, ms);
  });

/**
 * Wraps an LlmClient with pacing and retries, for bursts against a rate-limited API.
 *
 * Pacing: every call, retries included, starts at least `paceMs` after the previous one actually
 * started. Calls that overlap queue up and start one at a time, so a stalled timer cannot make two
 * of them start together.
 * Retries: a failure whose code is llm_http_error, llm_timeout or llm_unreachable is tried again after
 * each wait in `retryDelaysMs`. After the last wait the final failure comes back unchanged. Any other
 * failure comes back at once. The request is sent as given each time.
 * Logging: only the error code (one of the three fixed names), the attempt count and the wait. Never an
 * error message, URL, header or key.
 *
 * @param {import("@ghost-callers/callers").LlmClient} llm
 * @param {object} [options]
 * @param {number} [options.paceMs]  Default LLM_PACE_MS. 0 turns pacing off.
 * @param {readonly number[]} [options.retryDelaysMs]  Default LLM_RETRY_DELAYS_MS. [] turns retries off.
 * @param {(ms: number) => Promise<void>} [options.sleep]
 * @param {() => number} [options.now]  Milliseconds, any origin. Used only for pacing.
 * @param {(line: string) => void} [options.log]
 * @returns {import("@ghost-callers/callers").LlmClient}
 */
export function withRetryAndPacing(llm, options = {}) {
  const paceMs = options.paceMs ?? LLM_PACE_MS;
  const retryDelaysMs = options.retryDelaysMs ?? LLM_RETRY_DELAYS_MS;
  const sleep = options.sleep ?? realSleep;
  const now = options.now ?? (() => performance.now());
  const log = options.log ?? (() => {});
  if (!Number.isFinite(paceMs) || paceMs < 0) {
    throw new RangeError("paceMs must be a number of milliseconds, 0 or more.");
  }
  if (!Array.isArray(retryDelaysMs) || !retryDelaysMs.every((ms) => Number.isFinite(ms) && ms >= 0)) {
    throw new RangeError("retryDelaysMs must be a list of milliseconds, each 0 or more.");
  }

  // Each call takes its turn after the one before it, and measures its wait from the moment that one
  // really started, so the gap holds even when a timer fires late.
  let queue = Promise.resolve();
  let lastStartedAt = Number.NEGATIVE_INFINITY;
  const pace = () => {
    const turn = queue.then(async () => {
      const waitMs = lastStartedAt + paceMs - now();
      if (waitMs > 0) await sleep(waitMs);
      lastStartedAt = now();
    });
    queue = turn.catch(() => {});
    return turn;
  };

  return {
    async complete(request) {
      for (let attempt = 0; ; attempt += 1) {
        await pace();
        const result = await llm.complete(request);
        if (result.ok) return result;
        const code = result.error?.code;
        if (!RETRYABLE_LLM_ERRORS.includes(code)) return result;
        if (attempt >= retryDelaysMs.length) {
          if (retryDelaysMs.length > 0) log(`  LLM call failed (${code}) after ${retryDelaysMs.length} retries.`);
          return result;
        }
        const delayMs = retryDelaysMs[attempt];
        log(`  LLM call failed (${code}). Retry ${attempt + 1}/${retryDelaysMs.length} in ${delayMs / 1000}s.`);
        await sleep(delayMs);
      }
    },
  };
}

const isRecord = (value) => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * The report in `dir/file` when it is a finished run of exactly this mode, caller and seed, else null.
 * "Valid" means: it parses, it is a schemaVersion 1 run report whose target mode, persona id and trace
 * seed match `expected`, it has steps, evidence, verdicts and a measured ledger, its outcome is
 * conclusive, and it passes the same secret and phone-number scan as a fresh write. A run that ended as
 * llm_error, decision_failed or phone_rejected is not valid: it is what an API burst leaves behind.
 * It does not re-score the file. `pnpm eval:score` does that.
 */
export async function findReusableRun(dir, file, expected, apiKey) {
  let text;
  try {
    text = await readFile(join(dir, file), "utf8");
  } catch {
    return null;
  }
  let report;
  try {
    report = JSON.parse(text);
  } catch {
    return null;
  }
  const valid =
    isRecord(report) &&
    report.schemaVersion === 1 &&
    report.target?.mode === expected.mode &&
    report.persona?.id === expected.caller &&
    report.trace?.seed === expected.seed &&
    Array.isArray(report.trace?.steps) &&
    report.trace.steps.length > 0 &&
    Array.isArray(report.evidence) &&
    Array.isArray(report.verdicts) &&
    Array.isArray(report.draft?.complaints) &&
    Array.isArray(report.ledgerDebits) &&
    typeof report.outcome === "string" &&
    !INCONCLUSIVE.includes(report.outcome);
  if (!valid) return null;
  try {
    assertSafeToCommit(text, apiKey);
  } catch {
    return null;
  }
  return report;
}

const isLedgerDebit = (value) =>
  typeof value === "object" &&
  value !== null &&
  typeof value.id === "string" &&
  typeof value.phoneNumber === "string" &&
  typeof value.recipientAccount === "string" &&
  typeof value.amountNaira === "number" &&
  typeof value.sessionId === "string";

/**
 * Throws, without echoing the match, when `text` holds the LLM key, a key-shaped string, or a
 * phone number outside +2348000000001 to +2348000000099. Runs are public, so this is checked
 * before every write.
 */
export function assertSafeToCommit(text, apiKey) {
  if (apiKey !== undefined && apiKey !== "" && text.includes(apiKey)) throw new RunFailure("unsafe_report_key");
  if (KEY_SHAPES.some((shape) => shape.test(text))) throw new RunFailure("unsafe_report_key");
  for (const found of text.match(MSISDN_SHAPE) ?? []) {
    if (!SYNTHETIC_MSISDN.test(found)) throw new RunFailure("unsafe_report_msisdn");
  }
}

/** A fixed-text failure for one run. Never carries a URL, key, response body or matched value. */
export class RunFailure extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

async function readLedger(fetchFn, base, mode) {
  let response;
  try {
    response = await fetchFn(`${base}/__test/ledger?mode=${mode}`, { method: "GET" });
  } catch {
    throw new RunFailure("ledger_unreachable");
  }
  if (response.status < 200 || response.status > 299) throw new RunFailure("ledger_unreadable");
  let body;
  try {
    body = await response.json();
  } catch {
    throw new RunFailure("ledger_unreadable");
  }
  const debits = body?.debits;
  if (!Array.isArray(debits) || !debits.every(isLedgerDebit)) throw new RunFailure("ledger_unreadable");
  return debits;
}

async function resetLedgers(fetchFn, base) {
  let response;
  try {
    response = await fetchFn(`${base}/__test/reset`, { method: "POST" });
  } catch {
    throw new RunFailure("reset_unreachable");
  }
  if (response.status !== 200) throw new RunFailure("reset_failed");
  // The route answers with the same two ledgers it just emptied; confirm instead of trusting the status.
  for (const mode of EVAL_MODES) {
    if ((await readLedger(fetchFn, base, mode)).length !== 0) throw new RunFailure("reset_incomplete");
  }
}

async function startBank({ slowDelayMs, sleep }) {
  const bank = resolveBankConfig({ slowDelayMs });
  if (!bank.ok) throw new Error("The bank config is invalid.");
  const app = createApp({
    defaultMode: "broken",
    production: false,
    bank: bank.value,
    ...(sleep !== undefined ? { sleep } : {}),
  });
  return await new Promise((resolveStart, rejectStart) => {
    const server = serve({ fetch: app.fetch, port: 0, hostname: "127.0.0.1" }, (info) => {
      resolveStart({
        base: `http://127.0.0.1:${info.port}`,
        close: () =>
          new Promise((done) => {
            server.close(() => done());
            server.closeAllConnections?.();
          }),
      });
    });
    server.once("error", rejectStart);
  });
}

/** One visit: reset, read the ledger, visit, read the ledger, measure, draft, judge, report. */
async function runOne({ persona, seed, mode, llm, base, fetchFn, now }) {
  await resetLedgers(fetchFn, base);
  const before = await readLedger(fetchFn, base, mode);

  const phoneConfig = personaPhoneConfig(persona, { seed, serviceCode: SERVICE_CODE });
  const gateway = createGatewayAdapter({
    url: `${base}/ussd?mode=${mode}`,
    fetch: fetchFn,
    now,
    timeoutMs: GATEWAY_TIMEOUT_MS,
  });
  if (!gateway.ok) throw new RunFailure(gateway.error.code);

  const visit = await runVisit(persona, phoneConfig, gateway.value, llm, EVAL_VISIT_OPTIONS);
  if (!visit.ok) throw new RunFailure(visit.error.code);
  const trace = visit.value;

  const after = await readLedger(fetchFn, base, mode);
  const known = new Set(before.map((d) => d.id));
  const snapshot = { debits: after.filter((d) => !known.has(d.id)) };

  const evidence = collectEvidence(trace, persona, snapshot);
  const draft = await draftReport(persona, trace, evidence, llm);
  if (!draft.ok) throw new RunFailure(draft.error.code);
  const verdicts = applyGuard(draft.value.complaints, evidence);
  return buildReport({
    persona,
    phoneConfig,
    target: { serviceCode: SERVICE_CODE, url: REPORT_URL, mode },
    trace,
    ledgerSnapshot: snapshot,
    evidence,
    draft: draft.value,
    verdicts,
  });
}

/** What a seed slot promised, checked against what the visit actually did. Empty when it held. */
function slotNotes({ slot, mode, report }) {
  if (slot !== "double-charge" || mode !== "broken") return [];
  const proven = report.verdicts.some(
    (v) => v.verdict === "haunting" && v.evidence.some((e) => e.kind === "double_charge"),
  );
  return proven
    ? []
    : ["this seed was chosen for a double charge, but the visit did not prove one (the caller left the expected path)"];
}

/**
 * Runs the eval and writes one JSON file per run.
 * @param {object} [options]
 * @param {Record<string, string | undefined>} [options.env]  Overrides process env and .env.
 * @param {import("@ghost-callers/callers").LlmClient} [options.llm]  Replaces the real LLM (tests only). Used as given: no pacing, no retries.
 * @param {{ paceMs?: number, retryDelaysMs?: readonly number[], sleep?: (ms: number) => Promise<void>, now?: () => number }} [options.retry]
 *   Pacing and retry settings for the LLM built from env. Tests pass { paceMs: 0, retryDelaysMs: [] }.
 * @param {boolean} [options.skipExisting]  Skip a run whose valid file is already in `outDir`.
 * @param {typeof fetch} [options.fetch]
 * @param {() => number} [options.now]  Clock the gateway measures server time with.
 * @param {(ms: number) => Promise<void>} [options.sleep]  How the bank waits out its slow delay.
 * @param {number} [options.slowDelayMs]
 * @param {string} [options.outDir]
 * @param {number} [options.seedsPerCaller]
 * @param {readonly string[]} [options.callers]
 * @param {readonly string[]} [options.modes]
 * @param {(line: string) => void} [options.log]
 */
export async function runEval(options = {}) {
  const log = options.log ?? ((line) => console.log(line));
  const fetchFn = options.fetch ?? globalThis.fetch;
  const now = options.now ?? (() => performance.now());
  const outDir = resolve(options.outDir ?? DEFAULT_RUNS_DIR);
  const seedsPerCaller = options.seedsPerCaller ?? DEFAULT_SEEDS_PER_CALLER;
  const callerIds = options.callers ?? EVAL_CALLERS;
  const modes = options.modes ?? EVAL_MODES;
  const skipExisting = options.skipExisting === true;
  const stop = (exitCode, error) => ({ exitCode, runs: [], failures: [], skipped: [], error });

  let llm = options.llm;
  let apiKey;
  if (llm === undefined) {
    const config = llmConfigFromEnv(options.env ?? loadEnv());
    if (!config.ok) {
      const { code, message, field } = config.error;
      return stop(2, `${code}: ${message}${field ? ` (${field})` : ""}`);
    }
    apiKey = config.value.apiKey;
    llm = withRetryAndPacing(createOpenAiCompatibleClient(config.value, { fetch: fetchFn }), { log, ...options.retry });
  }

  const loaded = await loadPersonas();
  if (!loaded.ok) return stop(2, `The personas could not be loaded (${loaded.error.error.code}).`);
  const personas = [];
  for (const id of callerIds) {
    const persona = loaded.value.find((p) => p.id === id);
    if (persona === undefined) {
      return stop(2, `Unknown caller: ${id}. Shipped callers: ${EVAL_CALLERS.join(", ")}.`);
    }
    personas.push(persona);
  }

  // Seeds first: a plan that cannot be met should fail before any LLM call or sleep.
  const plan = personas.map((persona) => ({ persona, seeds: selectSeeds(persona, seedsPerCaller) }));
  log("Seed plan:");
  for (const { persona, seeds } of plan) {
    log(`  ${persona.id}: ${seeds.map((s) => `${s.seed} (${s.slot})`).join(", ")}`);
  }

  await mkdir(outDir, { recursive: true });
  const bank = await startBank({ slowDelayMs: options.slowDelayMs ?? SLOW_DELAY_MS, sleep: options.sleep });
  const runs = [];
  const failures = [];
  const skipped = [];
  try {
    all: for (const { persona, seeds } of plan) {
      for (const { seed, slot } of seeds) {
        for (const mode of modes) {
          const file = runFileName(mode, persona.id, seed);
          const label = `${mode.padEnd(6)} ${persona.id.padEnd(10)} seed ${String(seed).padEnd(5)}`;
          if (skipExisting && (await findReusableRun(outDir, file, { mode, caller: persona.id, seed }, apiKey)) !== null) {
            log(`${label} skipped, valid file already written -> ${file}`);
            skipped.push({ file, mode, caller: persona.id, seed });
            continue;
          }
          const startedAt = Date.now();
          try {
            const report = await runOne({ persona, seed, mode, llm, base: bank.base, fetchFn, now });
            const text = `${JSON.stringify(report, null, 2)}\n`;
            assertSafeToCommit(text, apiKey);
            await writeFile(join(outDir, file), text, "utf8");
            const notes = slotNotes({ slot, mode, report });
            const seconds = ((Date.now() - startedAt) / 1000).toFixed(1);
            log(
              `${label} ${report.outcome.padEnd(16)} ${report.hauntings} haunting(s), ${report.whispers} whisper(s)  [${seconds}s] -> ${file}`,
            );
            for (const note of notes) log(`  note: ${note}`);
            if (INCONCLUSIVE.includes(report.outcome)) failures.push({ file, code: report.outcome });
            runs.push({ file, mode, caller: persona.id, seed, slot, report, notes });
          } catch (error) {
            const code = error instanceof RunFailure ? error.code : "unexpected_error";
            log(`${label} FAILED: ${code}`);
            failures.push({ file, code });
            // After a failed reset the ledgers can no longer be trusted, so stop instead of mixing runs.
            if (code.startsWith("reset_")) break all;
          }
        }
      }
    }
  } finally {
    await bank.close();
  }
  return { exitCode: failures.length === 0 ? 0 : 1, runs, failures, skipped, outDir };
}

/**
 * The repo-root .env overlaid by the real environment (the real environment wins, as in the CLI).
 * Returns the whole merged record; callers read only the GHOST_LLM_* names from it.
 */
export function loadEnv(root = REPO_ROOT, base = process.env) {
  const path = join(root, ".env");
  const fileVars = existsSync(path) ? parseEnv(readFileSync(path, "utf8")) : {};
  const merged = { ...base };
  for (const [name, value] of Object.entries(fileVars)) {
    if (value !== undefined && merged[name] === undefined) merged[name] = value;
  }
  return merged;
}

const USAGE = [
  "Usage: node eval/run_eval.mjs [options]",
  "  --seeds <n>      seeds per caller, 1 to 10 (default 2). --runs is an alias.",
  `  --callers <ids>  comma list from: ${EVAL_CALLERS.join(", ")} (default: all)`,
  `  --modes <modes>  comma list from: ${EVAL_MODES.join(", ")} (default: both)`,
  "  --out <dir>      where to write run files (default: eval/runs)",
  "  --skip-existing  skip a run whose valid file is already in the output folder",
].join("\n");

/** Parses argv. Returns { help }, { error } or { options }. */
export function parseArgs(argv) {
  const options = {};
  let seeds;
  const takeList = (value, allowed, name) => {
    const list = (value ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    if (list.length === 0 || !list.every((s) => allowed.includes(s))) return { error: `--${name} needs one or more of: ${allowed.join(", ")}.` };
    return { list: [...new Set(list)] };
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") return { help: true };
    if (arg === "--skip-existing") {
      options.skipExisting = true;
      continue; // a flag with no value: do not consume the next argument
    }
    const value = argv[i + 1];
    if (arg === "--seeds" || arg === "--runs") {
      const n = /^\d+$/.test(value ?? "") ? Number(value) : Number.NaN;
      if (!Number.isInteger(n) || n < 1 || n > MAX_SEEDS_PER_CALLER) {
        return { error: `${arg} needs a whole number from 1 to ${MAX_SEEDS_PER_CALLER}.` };
      }
      if (seeds !== undefined && seeds !== n) return { error: "--seeds and --runs disagree; use one of them." };
      seeds = n;
    } else if (arg === "--callers") {
      const parsed = takeList(value, EVAL_CALLERS, "callers");
      if (parsed.error) return { error: parsed.error };
      options.callers = parsed.list;
    } else if (arg === "--modes") {
      const parsed = takeList(value, EVAL_MODES, "modes");
      if (parsed.error) return { error: parsed.error };
      options.modes = parsed.list;
    } else if (arg === "--out") {
      if (value === undefined || value === "") return { error: "--out needs a directory." };
      options.outDir = value;
    } else {
      return { error: `Unknown argument: ${arg}` };
    }
    i += 1;
  }
  if (seeds !== undefined) options.seedsPerCaller = seeds;
  return { options };
}

async function main() {
  const parsed = parseArgs(process.argv.slice(2));
  if (parsed.help) {
    console.log(USAGE);
    return 0;
  }
  if (parsed.error) {
    console.error(parsed.error);
    console.error(USAGE);
    return 2;
  }
  const result = await runEval(parsed.options);
  if (result.error) {
    console.error(result.error);
    return result.exitCode;
  }
  const skippedNote = result.skipped.length > 0 ? `, ${result.skipped.length} skipped (valid file already there)` : "";
  console.log(`${result.runs.length} run(s) written${skippedNote} in ${result.outDir}. Next: pnpm eval:score`);
  if (result.failures.length > 0) {
    console.error(`${result.failures.length} run(s) failed or were inconclusive.`);
  }
  return result.exitCode;
}

if (isMain(import.meta.url)) {
  main().then(
    (code) => {
      process.exitCode = code;
    },
    () => {
      console.error("Eval failed: an unexpected error occurred.");
      process.exitCode = 1;
    },
  );
}
