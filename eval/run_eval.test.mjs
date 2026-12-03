// Offline tests for eval/run_eval.mjs. The bank is the real Hono server on a real 127.0.0.1 port; only
// the LLM is scripted, so there is no outside network and no key. The bank's 11 s PIN delay is waited
// out on a virtual clock, except in the one test that waits it out for real.

import { execFile } from "node:child_process";
import { copyFile, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { llmConfigFromEnv } from "@ghost-callers/callers/openai";
import { loadPersonas } from "@ghost-callers/callers/personas";
import { applyGuard } from "@ghost-callers/guard";
import { collectEvidence } from "@ghost-callers/evidence";
import {
  EVAL_CALLERS,
  LLM_PACE_MS,
  LLM_RETRY_DELAYS_MS,
  REPORT_URL,
  RunFailure,
  SLOW_DELAY_MS,
  assertSafeToCommit,
  findReusableRun,
  loadEnv,
  parseArgs,
  runEval,
  runFileName,
  withRetryAndPacing,
} from "./run_eval.mjs";
import { runScore } from "./score.mjs";
import { selectSeeds } from "./seeds.mjs";
import { createScriptedLlm } from "./testing/scripted-llm.mjs";

let personasById;
let outDirs = [];

/** For tests that build the LLM from env: no pacing and no retries, so nothing waits. */
const NO_PACING = Object.freeze({ paceMs: 0, retryDelaysMs: [] });

const execFileAsync = promisify(execFile);
/** Built at run time so no key-shaped literal sits in this file. */
const makeKey = () => ["sk", "x".repeat(32)].join("-");

beforeAll(async () => {
  const loaded = await loadPersonas();
  if (!loaded.ok) throw new Error("personas did not load");
  personasById = Object.fromEntries(loaded.value.map((p) => [p.id, p]));
});

afterAll(async () => {
  await Promise.all(outDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

async function tempDir() {
  const dir = await mkdtemp(join(tmpdir(), "gc-run-"));
  outDirs.push(dir);
  return dir;
}

/** A clock that only moves when the bank "sleeps", so the 11 s delay costs no real time. */
function virtualTime() {
  const state = { offsetMs: 0 };
  return {
    now: () => performance.now() + state.offsetMs,
    sleep: async (ms) => {
      state.offsetMs += ms;
    },
  };
}

/** Runs the eval offline. Returns the result plus every run file, parsed, keyed by file name. */
async function evalOffline(options = {}) {
  const outDir = options.outDir ?? (await tempDir());
  const lines = [];
  const result = await runEval({
    llm: createScriptedLlm(personasById),
    outDir,
    log: (line) => lines.push(line),
    ...virtualTime(),
    ...options,
  });
  const files = {};
  for (const name of (await readdir(outDir)).sort()) files[name] = JSON.parse(await readFile(join(outDir, name), "utf8"));
  return { ...result, outDir, files, lines };
}

const kindsOf = (report) => report.evidence.map((item) => item.kind);
const provenKinds = (report) => report.verdicts.flatMap((v) => (v.verdict === "haunting" ? v.evidence.map((e) => e.kind) : []));

describe("the full default eval (3 callers x 2 modes x 2 seeds)", () => {
  let run;
  beforeAll(async () => {
    run = await evalOffline();
  });

  it("writes exactly 12 runs named <mode>-<caller>-seed<seed>.json and exits 0", () => {
    expect(run.exitCode).toBe(0);
    expect(run.failures).toEqual([]);
    expect(run.runs).toHaveLength(12);
    const names = Object.keys(run.files);
    expect(names).toHaveLength(12);
    for (const name of names) expect(name).toMatch(/^(broken|fixed)-(mama-ngozi|musa|chidi)-seed\d+\.json$/);
    for (const caller of EVAL_CALLERS) {
      for (const mode of ["broken", "fixed"]) {
        expect(names.filter((n) => n.startsWith(`${mode}-${caller}-seed`))).toHaveLength(2);
      }
    }
  });

  it("stamps target.mode and the placeholder URL on every report, never the real port", () => {
    for (const [name, report] of Object.entries(run.files)) {
      expect(report.target.mode, name).toBe(name.startsWith("broken") ? "broken" : "fixed");
      expect(report.target.url, name).toBe(REPORT_URL);
      expect(report.target.url).toBe("http://127.0.0.1/ussd");
      expect(report.target.serviceCode).toBe("*919#");
      expect(JSON.stringify(report), name).not.toMatch(/127\.0\.0\.1:\d+/);
    }
  });

  it("writes full RunReports that survive a JSON round trip and end with a newline", async () => {
    for (const name of Object.keys(run.files)) {
      const text = await readFile(join(run.outDir, name), "utf8");
      expect(text.endsWith("}\n"), name).toBe(true);
      expect(`${JSON.stringify(JSON.parse(text), null, 2)}\n`, name).toBe(text);
      const report = run.files[name];
      for (const key of ["persona", "phoneConfig", "target", "trace", "ledgerDebits", "evidence", "draft", "verdicts", "ending"]) {
        expect(Object.hasOwn(report, key), `${name}.${key}`).toBe(true);
      }
      expect(report.schemaVersion).toBe(1);
    }
  });

  it("re-scoring each run offline reproduces its verdicts exactly", async () => {
    const result = await runScore({ runsDir: run.outDir, write: false, log: () => {}, logError: () => {} });
    expect(result.problems).toEqual([]);
    expect(result.exitCode).toBe(0);
    expect(result.summary.runs.total).toBe(12);
  });

  it("lets every caller rest in peace on the fixed bank", () => {
    for (const [name, report] of Object.entries(run.files)) {
      if (report.target.mode !== "fixed") continue;
      expect(report.hauntings, name).toBe(0);
      expect(report.goalReached, name).toBe(true);
      expect(report.ending.kind, name).toBe("exorcised");
      expect(report.ledgerDebits, name).toHaveLength(1);
    }
  });

  it("demotes every fixed-bank complaint, so the guard removes all false alarms", () => {
    for (const [name, report] of Object.entries(run.files)) {
      if (report.target.mode !== "fixed") continue;
      expect(report.draft.complaints.length, `${name} raw complaints`).toBeGreaterThan(0);
      expect(report.verdicts.every((v) => v.verdict === "whisper"), name).toBe(true);
    }
  });

  it("exercises all four whisper rules across the broken runs", () => {
    const rules = new Set();
    for (const report of Object.values(run.files)) {
      for (const v of report.verdicts) if (v.verdict === "whisper") rules.add(v.rule);
    }
    expect([...rules].sort()).toEqual([1, 2, 3, 4]);
  });

  it("measures the slow PIN reply live: 11 s on the wire, flagged late", () => {
    const report = run.files[run.runs.find((r) => r.mode === "broken" && r.caller === "mama-ngozi" && r.slot === "clean").file];
    const pin = report.trace.steps.find((s) => s.action.input === "1234");
    expect(pin.record.serverMs).toBeGreaterThanOrEqual(SLOW_DELAY_MS);
    expect(pin.record.replyLate).toBe(true);
    expect(kindsOf(report)).toContain("slow_reply");
  });

  it("is deterministic: a second run produces identical files", async () => {
    const again = await evalOffline();
    for (const name of Object.keys(run.files)) {
      // Server time is real elapsed time plus the virtual delay, so it jitters by a few ms. Compare
      // everything a seed decides: inputs, screens, statuses, drops and the verdicts built from them.
      const shape = (report) => ({
        steps: report.trace.steps.map((s) => [s.action, s.record.status, s.record.dropped, s.record.screenText, s.record.sessionId]),
        outcome: report.outcome,
        kinds: report.evidence.map((e) => e.kind),
        verdicts: report.verdicts.map((v) => [v.verdict, v.rule]),
        debits: report.ledgerDebits.map((d) => [d.id, d.sessionId, d.amountNaira]),
      });
      expect(shape(again.files[name]), name).toEqual(shape(run.files[name]));
    }
  });

  describe("Musa: a dropped PIN becomes a real double charge", () => {
    let report;
    beforeAll(() => {
      const entry = run.runs.find((r) => r.mode === "broken" && r.caller === "musa" && r.slot === "double-charge");
      report = run.files[entry.file];
    });

    it("drops the line on step 7 (his broken PIN, not step 9) and nowhere else", () => {
      const dropped = report.trace.steps.filter((s) => s.record.dropped).map((s) => s.record.stepIndex);
      expect(dropped).toEqual([7]);
      expect(report.trace.steps[7].action).toEqual({ kind: "input", input: "1234" });
    });

    it("redials once, in a new session, and the redial does not drop", () => {
      expect(report.trace.redials).toBe(1);
      const redialStep = report.trace.steps.find((s) => s.action.kind === "redial");
      expect(redialStep.record.sessionId).not.toBe(report.trace.steps[0].record.sessionId);
      expect(report.trace.steps.slice(redialStep.record.stepIndex).some((s) => s.record.dropped)).toBe(false);
      expect(report.goalReached).toBe(true);
    });

    it("holds two debits from the test ledger, one per session", () => {
      expect(report.ledgerDebits.map((d) => d.id)).toEqual(["D1", "D2"]);
      expect(new Set(report.ledgerDebits.map((d) => d.sessionId)).size).toBe(2);
      expect(report.ledgerDebits.every((d) => d.amountNaira === 5000 && d.recipientAccount === "0000000001")).toBe(true);
    });

    it("proves double_charge as a haunting, citing the ledger debits", () => {
      const haunting = report.verdicts.find((v) => v.verdict === "haunting" && v.evidence.some((e) => e.kind === "double_charge"));
      expect(haunting).toBeDefined();
      const proof = haunting.evidence.find((e) => e.kind === "double_charge");
      expect(proof.debits.map((d) => d.id)).toEqual(["D1", "D2"]);
      expect(report.ending.kind).toBe("tombstone");
    });

    it("is the only run with a double debit; the same caller on the fixed bank has one debit", () => {
      for (const [name, other] of Object.entries(run.files)) {
        const doubled = provenKinds(other).includes("double_charge");
        expect(doubled, name).toBe(name === runFileName("broken", "musa", report.trace.seed));
      }
      expect(run.files[runFileName("fixed", "musa", report.trace.seed)].ledgerDebits).toHaveLength(1);
    });
  });

  describe("Mama Ngozi", () => {
    it("on a clean line hits every bug her lens covers on the broken bank", () => {
      const entry = run.runs.find((r) => r.mode === "broken" && r.caller === "mama-ngozi" && r.slot === "clean");
      const proven = new Set(provenKinds(run.files[entry.file]));
      for (const kind of ["over_length", "no_way_back", "deep_menu", "unclear_confirmation", "slow_reply", "pin_exposed"]) {
        expect(proven.has(kind), kind).toBe(true);
      }
    });

    it("on the dropping seed loses the line at her PIN (step 9) after the bank has already debited her", () => {
      const entry = run.runs.find((r) => r.mode === "broken" && r.caller === "mama-ngozi" && r.slot === "drop-at-pin");
      const report = run.files[entry.file];
      expect(report.outcome).toBe("dropped");
      expect(report.trace.steps.filter((s) => s.record.dropped).map((s) => s.record.stepIndex)).toEqual([9]);
      // The reply was lost, the money was not: one debit exists for a transfer she never saw finish.
      expect(report.ledgerDebits).toHaveLength(1);
      expect(report.goalReached).toBe(false);
      expect(provenKinds(report)).toContain("goal_not_completed");
      expect(report.ending.kind).toBe("tombstone");
    });

    it("does not redial (her persona never does), so she is never charged twice", () => {
      for (const [name, report] of Object.entries(run.files)) {
        if (report.persona.id === "mama-ngozi") expect(report.trace.redials, name).toBe(0);
      }
    });
  });

  describe("Chidi", () => {
    it("runs in large-text mode and proves unclear_confirmation and pin_exposed", () => {
      for (const [name, report] of Object.entries(run.files)) {
        if (report.persona.id !== "chidi") continue;
        expect(report.phoneConfig.human.largeTextMode, name).toMatchObject({ charsPerLine: 12, linesPerPage: 4 });
        if (report.target.mode === "broken") {
          const proven = new Set(provenKinds(report));
          expect(proven.has("unclear_confirmation"), name).toBe(true);
          expect(proven.has("pin_exposed"), name).toBe(true);
        }
      }
    });

    it("is not shown a slow reply, because slow_reply is outside his lens", () => {
      for (const [name, report] of Object.entries(run.files)) {
        if (report.persona.id !== "chidi" || report.target.mode !== "broken") continue;
        // The bank was just as slow for him; the simulator simply does not measure it for this caller.
        const pin = report.trace.steps.find((s) => s.action.input === "1234");
        expect(pin.record.replyLate, name).toBe(true);
        expect(kindsOf(report), name).not.toContain("slow_reply");
      }
    });

    it("spends more simulated time reading than a caller without large-text mode on the same path", () => {
      const read = (file) => run.files[file].trace.steps.reduce((sum, s) => sum + s.record.simulatedReadTypeMs, 0);
      const chidi = run.runs.find((r) => r.mode === "fixed" && r.caller === "chidi").file;
      const musa = run.runs.find((r) => r.mode === "fixed" && r.caller === "musa" && r.slot === "clean").file;
      expect(read(chidi)).toBeGreaterThan(read(musa));
    });
  });

  it("proves only measured kinds: every haunting cites evidence the simulator made", () => {
    for (const [name, report] of Object.entries(run.files)) {
      const ids = new Set(report.evidence.map((e) => e.id));
      for (const v of report.verdicts) {
        if (v.verdict !== "haunting") continue;
        expect(v.evidence.length, name).toBeGreaterThan(0);
        for (const item of v.evidence) expect(ids.has(item.id), `${name} ${item.id}`).toBe(true);
      }
    }
  });
});

describe("every run starts from a clean ledger", () => {
  it("POSTs /__test/reset before every run, and the ledger ids restart at D1 each time", async () => {
    const events = [];
    const spyFetch = async (url, init) => {
      const text = String(url);
      if (text.includes("/__test/reset")) events.push("reset");
      else if (text.includes("/ussd")) events.push("ussd");
      return globalThis.fetch(url, init);
    };
    const run = await evalOffline({ fetch: spyFetch });
    expect(run.exitCode).toBe(0);
    expect(events.filter((e) => e === "reset")).toHaveLength(12);
    // Each reset is followed by USSD traffic before the next reset: one reset per run, never two in a row.
    expect(events[0]).toBe("reset");
    for (let i = 1; i < events.length; i += 1) expect(events[i] === "reset" && events[i - 1] === "reset").toBe(false);
    // A run that inherited the previous run's ledger would start at D2 or later.
    for (const [name, report] of Object.entries(run.files)) {
      expect(report.ledgerDebits[0].id, name).toBe("D1");
    }
  });

  it("stops the whole eval when a reset fails, instead of mixing ledgers", async () => {
    const failingReset = async (url, init) =>
      String(url).includes("/__test/reset") ? new Response("no", { status: 500 }) : globalThis.fetch(url, init);
    const run = await evalOffline({ fetch: failingReset });
    expect(run.exitCode).toBe(1);
    expect(run.failures).toEqual([{ file: "broken-mama-ngozi-seed4.json", code: "reset_failed" }]);
    expect(Object.keys(run.files)).toEqual([]);
  });

  it("stops when a reset claims success but a ledger still holds debits", async () => {
    // The bank is real, so fake the confirmation read: a ledger that never empties.
    const stale = async (url, init) => {
      if (String(url).includes("/__test/ledger")) {
        return Response.json({ debits: [{ id: "D1", phoneNumber: "+2348000000001", recipientAccount: "0000000001", amountNaira: 5000, sessionId: "x" }] });
      }
      return globalThis.fetch(url, init);
    };
    const run = await evalOffline({ fetch: stale });
    expect(run.failures[0]?.code).toBe("reset_incomplete");
  });
});

describe("the bank's real 11 s PIN delay", () => {
  it("is the default, matching SLOW_DELAY_MS = 11000", () => {
    expect(SLOW_DELAY_MS).toBe(11000);
  });

  it("is waited out for real: the gateway measures about 11 s of wall-clock time", async () => {
    const outDir = await tempDir();
    const started = Date.now();
    // Mama Ngozi's lens includes slow_reply; Chidi's does not.
    const result = await runEval({
      llm: createScriptedLlm(personasById),
      outDir,
      callers: ["mama-ngozi"],
      modes: ["broken"],
      seedsPerCaller: 1,
      log: () => {},
      // No sleep and no clock override: the real server really waits.
    });
    const wallMs = Date.now() - started;
    const report = JSON.parse(await readFile(join(outDir, runFileName("broken", "mama-ngozi", result.runs[0].seed)), "utf8"));
    const pin = report.trace.steps.find((s) => s.action.input === "1234");
    expect(pin.record.serverMs).toBeGreaterThanOrEqual(SLOW_DELAY_MS);
    expect(pin.record.serverMs).toBeLessThan(SLOW_DELAY_MS + 2000);
    expect(wallMs).toBeGreaterThanOrEqual(SLOW_DELAY_MS);
    expect(kindsOf(report)).toContain("slow_reply");
    expect(pin.record.replyLate).toBe(true);
  }, 40000);
});

describe("options", () => {
  it("--seeds 1 runs 6 runs; fewer callers and one mode narrow the plan", async () => {
    const one = await evalOffline({ seedsPerCaller: 1 });
    expect(Object.keys(one.files)).toHaveLength(6);
    const narrow = await evalOffline({ callers: ["musa"], modes: ["fixed"], seedsPerCaller: 2 });
    expect(Object.keys(narrow.files).sort()).toEqual([runFileName("fixed", "musa", 18), runFileName("fixed", "musa", 9)].sort());
  });

  it("an unknown caller exits 2 before any run", async () => {
    const run = await evalOffline({ callers: ["tolu"] });
    expect(run.exitCode).toBe(2);
    expect(run.error).toContain("Unknown caller: tolu");
    expect(Object.keys(run.files)).toEqual([]);
  });
});

describe("LLM config and secrets", () => {
  const keyLike = () => ["sk", "x".repeat(32)].join("-");

  it("exits 2 naming the missing variable when GHOST_LLM_* is not set", async () => {
    const outDir = await tempDir();
    const result = await runEval({ env: {}, outDir, log: () => {} });
    expect(result.exitCode).toBe(2);
    expect(result.error).toContain("GHOST_LLM_BASE_URL");
    expect(await readdir(outDir)).toEqual([]);
  });

  it("builds the LLM from env, sends the key as a bearer token, and never writes it to a run file", async () => {
    const apiKey = keyLike();
    const scripted = createScriptedLlm(personasById);
    const seen = { auth: new Set(), calls: 0 };
    const routedFetch = async (url, init) => {
      if (!String(url).startsWith("http://llm.invalid/")) return globalThis.fetch(url, init);
      seen.calls += 1;
      seen.auth.add(init.headers["Authorization"]);
      const answer = await scripted.complete({ messages: JSON.parse(init.body).messages });
      return { status: 200, json: async () => ({ choices: [{ message: { content: answer.value.text } }] }) };
    };
    const outDir = await tempDir();
    const result = await runEval({
      env: { GHOST_LLM_BASE_URL: "http://llm.invalid/v1", GHOST_LLM_MODEL: "test-model", GHOST_LLM_API_KEY: apiKey },
      fetch: routedFetch,
      outDir,
      callers: ["chidi"],
      seedsPerCaller: 1,
      log: () => {},
      retry: NO_PACING,
      ...virtualTime(),
    });
    expect(result.exitCode).toBe(0);
    expect(seen.calls).toBeGreaterThan(0);
    expect([...seen.auth]).toEqual([`Bearer ${apiKey}`]);
    for (const name of await readdir(outDir)) {
      const text = await readFile(join(outDir, name), "utf8");
      expect(text, name).not.toContain(apiKey);
      expect(text, name).not.toContain("llm.invalid");
      expect(text, name).not.toContain("test-model");
    }
  });

  it("refuses to write a report that holds the key, a key-shaped string, or a stray phone number", async () => {
    const apiKey = keyLike();
    expect(() => assertSafeToCommit(`{"note":"${apiKey}"}`, apiKey)).toThrow(RunFailure);
    expect(() => assertSafeToCommit(`{"note":"${apiKey}"}`, undefined)).toThrow(RunFailure);
    const foreign = ["+234", "803", "1234567"].join("");
    expect(() => assertSafeToCommit(`{"phone":"${foreign}"}`, undefined)).toThrow(/unsafe_report_msisdn/);
    const edge = ["+234", "8000", "000100"].join(""); // one past +2348000000099
    expect(() => assertSafeToCommit(`{"phone":"${edge}"}`, undefined)).toThrow(RunFailure);
    expect(() => assertSafeToCommit('{"phone":"+2348000000001","other":"+2348000000099"}', apiKey)).not.toThrow();
    // The thrown message is a fixed code. It never repeats the value it found.
    try {
      assertSafeToCommit(`{"phone":"${foreign}"}`, undefined);
    } catch (error) {
      expect(String(error.message)).not.toContain(foreign);
    }
  });

  it("reports a key that leaks into a report as a failed run and does not write that file", async () => {
    const apiKey = keyLike();
    const scripted = createScriptedLlm(personasById);
    const leaky = {
      complete: async (request) => {
        const answer = await scripted.complete(request);
        const text = String(answer.value.text);
        // Hide the leak in the report answer only, as a model might echo its prompt.
        return text.includes("complaints") ? { ok: true, value: { text: text.replace("The menu gave me trouble.", apiKey) } } : answer;
      },
    };
    const outDir = await tempDir();
    const env = { GHOST_LLM_BASE_URL: "http://llm.invalid/v1", GHOST_LLM_MODEL: "m", GHOST_LLM_API_KEY: apiKey };
    const routedFetch = async (url, init) => {
      if (!String(url).startsWith("http://llm.invalid/")) return globalThis.fetch(url, init);
      const answer = await leaky.complete({ messages: JSON.parse(init.body).messages });
      return { status: 200, json: async () => ({ choices: [{ message: { content: answer.value.text } }] }) };
    };
    const result = await runEval({ env, fetch: routedFetch, outDir, callers: ["chidi"], modes: ["broken"], seedsPerCaller: 1, log: () => {}, retry: NO_PACING, ...virtualTime() });
    expect(result.exitCode).toBe(1);
    expect(result.failures[0].code).toBe("unsafe_report_key");
    expect(await readdir(outDir)).toEqual([]);
  });
});

describe("loadEnv (the repo-root .env)", () => {
  it("reads GHOST_LLM_* from a .env file, ignoring comments, and the real environment wins", async () => {
    const root = await tempDir();
    const token = ["k", "1"].join("");
    await writeFile(
      join(root, ".env"),
      ["# GHOST_LLM_MODEL=commented-out", "GHOST_LLM_BASE_URL=http://file.invalid/v1", "GHOST_LLM_MODEL=file-model", `GHOST_LLM_API_KEY=${token}`, ""].join("\n"),
      "utf8",
    );
    const env = loadEnv(root, { GHOST_LLM_MODEL: "process-model" });
    expect(env["GHOST_LLM_BASE_URL"]).toBe("http://file.invalid/v1");
    expect(env["GHOST_LLM_API_KEY"]).toBe(token);
    expect(env["GHOST_LLM_MODEL"]).toBe("process-model");
    // The same record turns into a valid LLM config, which is what runEval does with it.
    const config = llmConfigFromEnv(env);
    expect(config.ok).toBe(true);
    expect(config.value.baseUrl).toBe("http://file.invalid/v1");
  });

  it("falls back to the process environment when there is no .env file", async () => {
    const root = await tempDir();
    expect(loadEnv(root, { GHOST_LLM_MODEL: "only-process" })["GHOST_LLM_MODEL"]).toBe("only-process");
    expect(loadEnv(root, {})["GHOST_LLM_BASE_URL"]).toBeUndefined();
  });

  it("defaults to the repo root, where the real .env lives", () => {
    // Names only, never values: a boolean per variable.
    const env = loadEnv();
    expect(typeof env["PATH"] === "string" || typeof env["Path"] === "string").toBe(true);
  });
});

describe("parseArgs", () => {
  it("reads --seeds, --runs, --callers, --modes and --out", () => {
    expect(parseArgs(["--seeds", "3"]).options.seedsPerCaller).toBe(3);
    expect(parseArgs(["--runs", "4"]).options.seedsPerCaller).toBe(4);
    expect(parseArgs(["--callers", "musa,chidi", "--modes", "fixed", "--out", "x"]).options).toEqual({
      callers: ["musa", "chidi"],
      modes: ["fixed"],
      outDir: "x",
    });
    expect(parseArgs([]).options).toEqual({});
    expect(parseArgs(["--help"]).help).toBe(true);
  });

  it("rejects bad values with a message instead of guessing", () => {
    for (const argv of [["--seeds", "0"], ["--seeds", "11"], ["--seeds", "two"], ["--seeds"], ["--callers", "tolu"], ["--modes", "haunted"], ["--out"], ["--nope"]]) {
      expect(parseArgs(argv).error, argv.join(" ")).toBeTypeOf("string");
    }
    expect(parseArgs(["--seeds", "2", "--runs", "3"]).error).toContain("disagree");
  });
});

// ---- LLM pacing and retries ----

/** A clock that only sleep() moves, plus a record of every wait. Inner calls take no time unless told to. */
function fakeTime() {
  const time = { ms: 0, sleeps: [] };
  return {
    time,
    now: () => time.ms,
    sleep: async (ms) => {
      time.sleeps.push(ms);
      time.ms += ms;
    },
  };
}

const failure = (code) => ({ ok: false, error: { code, message: "fixed text" } });
const success = { ok: true, value: { text: "{}" } };

/** An LlmClient that plays `script` back one result per call, repeating the last one. */
function playback(script, { clock, takesMs = 0 } = {}) {
  const inner = { calls: [], starts: [] };
  inner.complete = async (request) => {
    inner.calls.push(request);
    inner.starts.push(clock?.now());
    if (clock !== undefined) clock.time.ms += takesMs;
    return script[Math.min(inner.calls.length - 1, script.length - 1)];
  };
  return inner;
}

const RETRYABLE = ["llm_http_error", "llm_timeout", "llm_unreachable"];

describe("withRetryAndPacing", () => {
  it("defaults to 600 ms between calls and 4 retries after 2 s, 5 s, 12 s and 25 s", () => {
    expect(LLM_PACE_MS).toBe(600);
    expect([...LLM_RETRY_DELAYS_MS]).toEqual([2000, 5000, 12000, 25000]);
    expect(Object.isFrozen(LLM_RETRY_DELAYS_MS)).toBe(true);
  });

  it("returns a success unchanged, sends the request as given, and waits for nothing on the first call", async () => {
    const clock = fakeTime();
    const inner = playback([success]);
    const request = { messages: [{ role: "user", content: "hi" }], temperature: 0.2, maxTokens: 10 };
    const result = await withRetryAndPacing(inner, { sleep: clock.sleep, now: clock.now }).complete(request);
    expect(result).toBe(success);
    expect(inner.calls).toEqual([request]);
    expect(inner.calls[0]).toBe(request);
    expect(clock.time.sleeps).toEqual([]);
  });

  it("starts calls at least 600 ms apart", async () => {
    const clock = fakeTime();
    const inner = playback([success], { clock });
    const llm = withRetryAndPacing(inner, { sleep: clock.sleep, now: clock.now });
    for (let i = 0; i < 4; i += 1) await llm.complete({ messages: [], temperature: 0, maxTokens: 1 });
    expect(inner.starts).toEqual([0, 600, 1200, 1800]);
    expect(clock.time.sleeps).toEqual([600, 600, 600]);
  });

  it("adds no wait when the previous call was already slow", async () => {
    const clock = fakeTime();
    const inner = playback([success], { clock, takesMs: 1000 });
    const llm = withRetryAndPacing(inner, { sleep: clock.sleep, now: clock.now });
    for (let i = 0; i < 3; i += 1) await llm.complete({ messages: [], temperature: 0, maxTokens: 1 });
    expect(clock.time.sleeps).toEqual([]);
    expect(inner.starts).toEqual([0, 1000, 2000]);
  });

  it("spaces overlapping calls too, by starting them one at a time", async () => {
    const starts = [];
    const inner = {
      complete: async () => {
        starts.push(performance.now());
        return success;
      },
    };
    const llm = withRetryAndPacing(inner, { paceMs: 50 });
    await Promise.all([1, 2, 3].map(() => llm.complete({ messages: [], temperature: 0, maxTokens: 1 })));
    starts.sort((a, b) => a - b);
    // Real timers can fire a millisecond or two early, so allow a little slack under 50 ms.
    expect(starts[1] - starts[0]).toBeGreaterThanOrEqual(45);
    expect(starts[2] - starts[1]).toBeGreaterThanOrEqual(45);
  });

  it.each(RETRYABLE)("retries %s up to 4 times after 2 s, 5 s, 12 s and 25 s, then returns that failure", async (code) => {
    const clock = fakeTime();
    const last = failure(code);
    const inner = playback([last]);
    const result = await withRetryAndPacing(inner, { paceMs: 0, sleep: clock.sleep, now: clock.now }).complete({ messages: [], temperature: 0, maxTokens: 1 });
    expect(inner.calls).toHaveLength(5);
    expect(clock.time.sleeps).toEqual([2000, 5000, 12000, 25000]);
    expect(result).toBe(last);
  });

  it("stops retrying as soon as a call succeeds", async () => {
    const clock = fakeTime();
    const inner = playback([failure("llm_http_error"), failure("llm_timeout"), success]);
    const result = await withRetryAndPacing(inner, { paceMs: 0, sleep: clock.sleep, now: clock.now }).complete({ messages: [], temperature: 0, maxTokens: 1 });
    expect(result).toBe(success);
    expect(inner.calls).toHaveLength(3);
    expect(clock.time.sleeps).toEqual([2000, 5000]);
  });

  it("does not retry an error that is not a busy or unreachable endpoint", async () => {
    const clock = fakeTime();
    const bad = failure("llm_bad_response");
    const inner = playback([bad]);
    const result = await withRetryAndPacing(inner, { paceMs: 0, sleep: clock.sleep, now: clock.now }).complete({ messages: [], temperature: 0, maxTokens: 1 });
    expect(result).toBe(bad);
    expect(inner.calls).toHaveLength(1);
    expect(clock.time.sleeps).toEqual([]);
  });

  it("with retryDelaysMs [] makes one attempt and logs nothing", async () => {
    const lines = [];
    const inner = playback([failure("llm_http_error")]);
    const result = await withRetryAndPacing(inner, { paceMs: 0, retryDelaysMs: [], log: (l) => lines.push(l) }).complete({ messages: [], temperature: 0, maxTokens: 1 });
    expect(result.ok).toBe(false);
    expect(inner.calls).toHaveLength(1);
    expect(lines).toEqual([]);
  });

  it("counts a retry as a call for pacing", async () => {
    const clock = fakeTime();
    const inner = playback([failure("llm_http_error"), success], { clock });
    await withRetryAndPacing(inner, { paceMs: 600, retryDelaysMs: [100], sleep: clock.sleep, now: clock.now }).complete({ messages: [], temperature: 0, maxTokens: 1 });
    // The retry waits its 100 ms, then waits the remaining 500 ms so the calls start 600 ms apart.
    expect(clock.time.sleeps).toEqual([100, 500]);
    expect(inner.starts).toEqual([0, 600]);
  });

  it("logs only the error code, the attempt and the wait, never an error message, field or key", async () => {
    const key = makeKey();
    const lines = [];
    const leaky = { ok: false, error: { code: "llm_http_error", message: `secret ${key}`, field: key } };
    await withRetryAndPacing(playback([leaky]), { paceMs: 0, sleep: async () => {}, log: (l) => lines.push(l) }).complete({ messages: [], temperature: 0, maxTokens: 1 });
    expect(lines).toEqual([
      "  LLM call failed (llm_http_error). Retry 1/4 in 2s.",
      "  LLM call failed (llm_http_error). Retry 2/4 in 5s.",
      "  LLM call failed (llm_http_error). Retry 3/4 in 12s.",
      "  LLM call failed (llm_http_error). Retry 4/4 in 25s.",
      "  LLM call failed (llm_http_error) after 4 retries.",
    ]);
    expect(lines.join("\n")).not.toContain(key);
    expect(lines.join("\n")).not.toContain("secret");
  });

  it("rejects settings that would misbehave", () => {
    const inner = playback([success]);
    for (const paceMs of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => withRetryAndPacing(inner, { paceMs })).toThrow(RangeError);
    }
    for (const retryDelaysMs of [[-1], [Number.NaN], "2000", [2000, "5000"]]) {
      expect(() => withRetryAndPacing(inner, { retryDelaysMs })).toThrow(RangeError);
    }
  });

  it("waits with real timers by default", async () => {
    const inner = playback([failure("llm_timeout"), success]);
    const started = performance.now();
    await withRetryAndPacing(inner, { paceMs: 40, retryDelaysMs: [30] }).complete({ messages: [], temperature: 0, maxTokens: 1 });
    // Retry after 30 ms, then pace up to 40 ms between the two call starts.
    expect(performance.now() - started).toBeGreaterThanOrEqual(35);
    expect(inner.calls).toHaveLength(2);
  });
});

describe("retries through the real OpenAI-compatible client", () => {
  const FIXED_CHIDI = () => runFileName("fixed", "chidi", selectSeeds(personasById["chidi"], 1)[0].seed);
  const FAST_RETRY = { paceMs: 0, retryDelaysMs: [1, 1, 1, 1], sleep: async () => {} };

  /**
   * One chidi run on the fixed bank with an LLM built from env. `handler(n)` sees the n-th LLM request:
   * return undefined for a normal answer, a response-like to override it, or throw / hang to fail it.
   */
  async function viaClient(handler, { retry = FAST_RETRY, env = {} } = {}) {
    const key = makeKey();
    const scripted = createScriptedLlm(personasById);
    const seen = { llmCalls: 0 };
    const routedFetch = async (url, init) => {
      if (!String(url).startsWith("http://llm.invalid/")) return globalThis.fetch(url, init);
      seen.llmCalls += 1;
      const override = await handler(seen.llmCalls, key);
      if (override !== undefined) return override;
      const answer = await scripted.complete({ messages: JSON.parse(init.body).messages });
      return { status: 200, json: async () => ({ choices: [{ message: { content: answer.value.text } }] }) };
    };
    const outDir = await tempDir();
    const lines = [];
    const result = await runEval({
      env: { GHOST_LLM_BASE_URL: "http://llm.invalid/v1", GHOST_LLM_MODEL: "m", GHOST_LLM_API_KEY: key, ...env },
      fetch: routedFetch,
      outDir,
      callers: ["chidi"],
      modes: ["fixed"],
      seedsPerCaller: 1,
      log: (line) => lines.push(line),
      retry,
      ...virtualTime(),
    });
    const files = {};
    for (const name of await readdir(outDir)) files[name] = await readFile(join(outDir, name), "utf8");
    return { result, lines, files, key, seen };
  }

  const baseline = async () => (await viaClient(() => undefined)).seen.llmCalls;

  const cases = [
    ["llm_http_error", () => ({ status: 503, json: async () => ({}) }), {}],
    ["llm_unreachable", (key) => { throw new Error(`connect failed for ${key}`); }, {}],
    ["llm_timeout", () => new Promise(() => {}), { GHOST_LLM_TIMEOUT_MS: "50" }],
  ];

  it.each(cases)("a burst of %s on the first two calls is retried and the run finishes", async (code, fail, env) => {
    const normalCalls = await baseline();
    const run = await viaClient((n, key) => (n <= 2 ? fail(key) : undefined), { env });
    expect(run.result.exitCode).toBe(0);
    expect(run.seen.llmCalls).toBe(normalCalls + 2);
    const retryLines = run.lines.filter((l) => l.includes("LLM call failed"));
    expect(retryLines).toHaveLength(2);
    expect(retryLines[0]).toMatch(new RegExp(`\\(${code}\\)\\. Retry 1/4 in`));
    expect(retryLines[1]).toMatch(new RegExp(`\\(${code}\\)\\. Retry 2/4 in`));
    // The run is the same run it would have been: the caller finished the transfer.
    expect(JSON.parse(run.files[FIXED_CHIDI()]).goalReached).toBe(true);
    // Nothing the endpoint or the client said, and no key, reaches the logs or the files.
    const everything = [...run.lines, ...Object.values(run.files)].join("\n");
    expect(everything).not.toContain(run.key);
    expect(everything).not.toContain("llm.invalid");
    expect(everything).not.toContain("connect failed");
  });

  it("gives up after 4 retries: 5 attempts per call, the failure is recorded, nothing is written", async () => {
    const run = await viaClient(() => ({ status: 503, json: async () => ({}) }));
    // The decision call and the report call each make 5 attempts.
    expect(run.seen.llmCalls).toBe(10);
    expect(run.lines.filter((l) => l.includes("after 4 retries."))).toHaveLength(2);
    expect(run.result.exitCode).toBe(1);
    expect(run.result.failures).toEqual([{ file: FIXED_CHIDI(), code: "llm_http_error" }]);
    expect(run.files).toEqual({});
    expect(run.lines.join("\n")).not.toContain(run.key);
  });

  it("does not retry a malformed answer", async () => {
    const run = await viaClient((n) => (n === 1 ? { status: 200, json: async () => ({ nope: true }) } : undefined));
    expect(run.lines.filter((l) => l.includes("LLM call failed"))).toEqual([]);
  });

  it("paces the LLM built from env: every call after the first waits for its 600 ms slot", async () => {
    const clock = fakeTime();
    const run = await viaClient(() => undefined, { retry: { paceMs: 600, retryDelaysMs: [], sleep: clock.sleep, now: clock.now } });
    expect(run.result.exitCode).toBe(0);
    expect(clock.time.sleeps).toHaveLength(run.seen.llmCalls - 1);
    expect(new Set(clock.time.sleeps)).toEqual(new Set([600]));
  });

  it("uses an injected llm exactly as given, with no pacing and no retries", async () => {
    let calls = 0;
    const alwaysBusy = {
      complete: async () => {
        calls += 1;
        return failure("llm_http_error");
      },
    };
    const clock = fakeTime();
    const outDir = await tempDir();
    const result = await runEval({
      llm: alwaysBusy,
      outDir,
      callers: ["chidi"],
      modes: ["fixed"],
      seedsPerCaller: 1,
      log: () => {},
      retry: { paceMs: 600, sleep: clock.sleep, now: clock.now },
      ...virtualTime(),
    });
    expect(result.exitCode).toBe(1);
    // One decision call and one report call, each tried once.
    expect(calls).toBe(2);
    expect(clock.time.sleeps).toEqual([]);
  });
});

// ---- --skip-existing ----

describe("--skip-existing", () => {
  /** An LLM that counts how many times it is asked. */
  function countingLlm() {
    const inner = createScriptedLlm(personasById);
    const state = { calls: 0 };
    return { state, complete: (request) => (state.calls += 1, inner.complete(request)) };
  }

  const readAll = async (dir) => {
    const out = {};
    for (const name of await readdir(dir)) out[name] = await readFile(join(dir, name), "utf8");
    return out;
  };

  let first;
  let before;
  beforeAll(async () => {
    first = await evalOffline();
    before = await readAll(first.outDir);
  });

  /** A copy of the 12 files in a fresh folder, so each test can damage its own. */
  async function copyOfFirst() {
    const dir = await tempDir();
    for (const [name, text] of Object.entries(before)) await writeFile(join(dir, name), text, "utf8");
    return dir;
  }

  it("skips all 12 valid files: no LLM call, no ledger reset, no file touched", async () => {
    const dir = await copyOfFirst();
    const llm = countingLlm();
    const events = [];
    const spyFetch = async (url, init) => {
      if (String(url).includes("/__test/reset")) events.push("reset");
      return globalThis.fetch(url, init);
    };
    const run = await evalOffline({ outDir: dir, skipExisting: true, llm, fetch: spyFetch });
    expect(run.exitCode).toBe(0);
    expect(run.runs).toEqual([]);
    expect(run.failures).toEqual([]);
    expect(run.skipped.map((s) => s.file).sort()).toEqual(Object.keys(before).sort());
    expect(llm.state.calls).toBe(0);
    expect(events).toEqual([]);
    expect(await readAll(dir)).toEqual(before);
    expect(run.lines.filter((l) => l.includes("skipped, valid file already written"))).toHaveLength(12);
  });

  it("runs only what is missing and leaves the rest byte for byte alone", async () => {
    const dir = await copyOfFirst();
    const gone = ["broken-musa-seed18.json", "fixed-chidi-seed2.json"];
    for (const name of gone) await rm(join(dir, name));
    const llm = countingLlm();
    const run = await evalOffline({ outDir: dir, skipExisting: true, llm });
    expect(run.exitCode).toBe(0);
    expect(run.runs.map((r) => r.file).sort()).toEqual(gone);
    expect(run.skipped).toHaveLength(10);
    expect(llm.state.calls).toBeGreaterThan(0);
    const after = await readAll(dir);
    for (const name of Object.keys(before)) {
      if (!gone.includes(name)) expect(after[name], name).toBe(before[name]);
    }
    // The re-run files are real runs: the folder still re-scores cleanly.
    const scored = await runScore({ runsDir: dir, write: false, log: () => {}, logError: () => {} });
    expect(scored.problems).toEqual([]);
    expect(scored.summary.runs.total).toBe(12);
  });

  it("without the flag, existing files are run again, as before", async () => {
    const dir = await copyOfFirst();
    const llm = countingLlm();
    const run = await evalOffline({ outDir: dir, llm });
    expect(run.runs).toHaveLength(12);
    expect(run.skipped).toEqual([]);
    expect(llm.state.calls).toBeGreaterThan(0);
  });

  it("re-runs a file that cannot be trusted, and only that file", async () => {
    const dir = await copyOfFirst();
    const target = "broken-chidi-seed2.json";
    await writeFile(join(dir, target), before[target].slice(0, 200), "utf8"); // cut off mid-write
    const run = await evalOffline({ outDir: dir, skipExisting: true, llm: countingLlm() });
    expect(run.runs.map((r) => r.file)).toEqual([target]);
    expect(run.skipped).toHaveLength(11);
    expect(JSON.parse((await readAll(dir))[target]).outcome).toBe("goal_reached");
  });

  it("redoes a run that an API burst left inconclusive", async () => {
    // Decisions fail, the report call works: the file is written with outcome llm_error.
    const good = createScriptedLlm(personasById);
    const burst = {
      complete: (request) =>
        request.messages.at(-1)?.content === "Write your report now." ? good.complete(request) : Promise.resolve(failure("llm_http_error")),
    };
    const dir = await tempDir();
    const one = { outDir: dir, callers: ["chidi"], modes: ["fixed"], seedsPerCaller: 1 };
    const hit = await evalOffline({ ...one, llm: burst });
    const file = Object.keys(hit.files)[0];
    expect(hit.files[file].outcome).toBe("llm_error");
    expect(hit.exitCode).toBe(1);

    const retry = await evalOffline({ ...one, skipExisting: true });
    expect(retry.skipped).toEqual([]);
    expect(retry.runs.map((r) => r.file)).toEqual([file]);
    expect(retry.files[file].outcome).toBe("goal_reached");
    expect(retry.exitCode).toBe(0);
  });

  describe("findReusableRun treats a file as valid only when it is a finished run of that mode, caller and seed", () => {
    const expected = { mode: "broken", caller: "chidi", seed: 2 };
    const FILE = "broken-chidi-seed2.json";
    const valid = () => JSON.parse(before[FILE]);

    async function check(report, apiKey) {
      const dir = await tempDir();
      await writeFile(join(dir, FILE), typeof report === "string" ? report : JSON.stringify(report), "utf8");
      return findReusableRun(dir, FILE, expected, apiKey);
    }

    it("accepts the run the harness wrote, and returns it", async () => {
      expect(await check(before[FILE])).toEqual(valid());
    });

    it("rejects a missing file", async () => {
      expect(await findReusableRun(await tempDir(), FILE, expected, undefined)).toBeNull();
    });

    const damaged = {
      "text that is not JSON": () => "not json at all",
      "a JSON array": () => [],
      "a cut-off file": () => before[FILE].slice(0, 300),
      "another schemaVersion": (r) => ({ ...r, schemaVersion: 2 }),
      "another mode": (r) => ({ ...r, target: { ...r.target, mode: "fixed" } }),
      "another caller": (r) => ({ ...r, persona: { ...r.persona, id: "musa" } }),
      "another seed": (r) => ({ ...r, trace: { ...r.trace, seed: 3 } }),
      "no steps": (r) => ({ ...r, trace: { ...r.trace, steps: [] } }),
      "no evidence list": (r) => ({ ...r, evidence: null }),
      "no verdicts": (r) => ({ ...r, verdicts: undefined }),
      "no complaints": (r) => ({ ...r, draft: { ...r.draft, complaints: null } }),
      "an unmeasured ledger": (r) => ({ ...r, ledgerDebits: null }),
      "outcome llm_error": (r) => ({ ...r, outcome: "llm_error" }),
      "outcome decision_failed": (r) => ({ ...r, outcome: "decision_failed" }),
      "outcome phone_rejected": (r) => ({ ...r, outcome: "phone_rejected" }),
      "no outcome": (r) => ({ ...r, outcome: undefined }),
      "a key-shaped string": (r) => ({ ...r, note: makeKey() }),
      "a phone number outside the synthetic range": (r) => ({ ...r, note: ["+234", "803", "1234567"].join("") }),
    };
    for (const [what, damage] of Object.entries(damaged)) {
      it(`rejects ${what}`, async () => {
        expect(await check(damage(valid()))).toBeNull();
      });
    }

    it("rejects a file that holds the configured API key", async () => {
      // Any string present in the file stands in for the key.
      expect(await check(before[FILE], "ADA OKAFOR")).toBeNull();
      expect(await check(before[FILE], "not in the file")).not.toBeNull();
    });
  });

  describe("on the real command line", () => {
    const script = fileURLToPath(new URL("./run_eval.mjs", import.meta.url));
    const fakeLlmEnv = { ...process.env, GHOST_LLM_BASE_URL: "http://127.0.0.1:9/v1", GHOST_LLM_MODEL: "m", GHOST_LLM_API_KEY: makeKey() };

    it("lists the flag in --help", async () => {
      const { stdout } = await execFileAsync(process.execPath, [script, "--help"]);
      expect(stdout).toContain("--skip-existing");
    });

    it("skips a valid file without calling the LLM, and says so", async () => {
      const dir = await tempDir();
      const name = runFileName("fixed", "chidi", selectSeeds(personasById["chidi"], 1)[0].seed);
      await writeFile(join(dir, name), before[name], "utf8");
      // The LLM endpoint is a closed port: any call to it would fail the run.
      const { stdout } = await execFileAsync(
        process.execPath,
        [script, "--skip-existing", "--out", dir, "--callers", "chidi", "--modes", "fixed", "--seeds", "1"],
        { env: fakeLlmEnv },
      );
      expect(stdout).toContain("skipped, valid file already written");
      expect(stdout).toContain("0 run(s) written, 1 skipped (valid file already there)");
      expect(await readFile(join(dir, name), "utf8")).toBe(before[name]);
    }, 30000);
  });
});

describe("parseArgs --skip-existing", () => {
  it("is a flag with no value, in any position", () => {
    expect(parseArgs(["--skip-existing"]).options).toEqual({ skipExisting: true });
    expect(parseArgs(["--seeds", "1", "--skip-existing", "--callers", "musa"]).options).toEqual({
      skipExisting: true,
      seedsPerCaller: 1,
      callers: ["musa"],
    });
    expect(parseArgs(["--callers", "musa", "--skip-existing"]).options).toEqual({ callers: ["musa"], skipExisting: true });
  });

  it("is off unless asked for", () => {
    expect(Object.hasOwn(parseArgs(["--seeds", "1"]).options, "skipExisting")).toBe(false);
  });

  it("does not swallow the next argument, so a stray value is an error", () => {
    expect(parseArgs(["--skip-existing", "true"]).error).toBe("Unknown argument: true");
    expect(parseArgs(["--skip-existing", "--seeds"]).error).toContain("--seeds needs");
  });
});

describe("the guard decides, not the harness", () => {
  it("run_eval.mjs never computes a verdict itself", async () => {
    const source = await readFile(new URL("./run_eval.mjs", import.meta.url), "utf8");
    expect(source).toContain("applyGuard(");
    expect(source).not.toMatch(/verdict:\s*["']haunting["']/);
    expect(source).not.toMatch(/evidence\.(push|splice)|evidence\s*=\s*\[/);
  });

  it("a stored run is the pipeline's own output: re-collecting evidence from its trace gives the same list", async () => {
    const run = await evalOffline({ callers: ["musa"], modes: ["broken"], seedsPerCaller: 1 });
    const report = Object.values(run.files)[0];
    const again = collectEvidence(report.trace, report.persona, { debits: report.ledgerDebits });
    expect(JSON.parse(JSON.stringify(again))).toEqual(report.evidence);
    expect(JSON.parse(JSON.stringify(applyGuard(report.draft.complaints, again)))).toEqual(report.verdicts);
  });
});
