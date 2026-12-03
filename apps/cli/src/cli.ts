/**
 * `runCli`: the command-line pipeline. Process values (argv, env, fetch, clock,
 * persona loader, writers) all arrive through `CliDeps`, so tests inject plain objects.
 *
 * Every line written here is fixed text, an error code, a field name, a persona id
 * or a report value. Never a key, LLM base URL, model, header, callback URL or ledger URL.
 */

import { collectEvidence } from "@ghost-callers/evidence";
import type { LedgerDebit, LedgerSnapshot } from "@ghost-callers/evidence";
import { applyGuard } from "@ghost-callers/guard";
import { buildReport } from "@ghost-callers/report";
import type { RunReport, RunTarget } from "@ghost-callers/report";
import { createOpenAiCompatibleClient, llmConfigFromEnv } from "@ghost-callers/callers/openai";
import type { LlmConfig } from "@ghost-callers/callers/openai";
import type { loadPersonas } from "@ghost-callers/callers/personas";
import { draftReport, personaPhoneConfig, runVisit } from "@ghost-callers/callers";
import type { Persona } from "@ghost-callers/callers";
import { validatePhoneConfig } from "@ghost-callers/phone";
import type { Gateway, PhoneConfig } from "@ghost-callers/phone";
import { createGatewayAdapter } from "@ghost-callers/phone/gateway";
import { USAGE, USAGE_ERROR_MESSAGE, parseArgs } from "./args.js";
import type { HauntArgs } from "./args.js";

/** Gateway request timeout. Longer than the 10 s reply deadline so a late reply is measured, not failed. */
export const GATEWAY_TIMEOUT_MS = 30000;

export const EXIT_OK = 0;
export const EXIT_RUN_FAILURE = 1;
export const EXIT_USAGE = 2;
export const EXIT_HAUNTED = 3;

export interface CliDeps {
  /** Arguments after `ghost-callers`. */
  readonly argv: readonly string[];
  readonly env: Readonly<Record<string, string | undefined>>;
  /** USSD, ledger and LLM requests. */
  readonly fetch: typeof fetch;
  /** Injected clock for the gateway. */
  readonly now: () => number;
  readonly loadPersonas: typeof loadPersonas;
  readonly writeFile: (path: string, data: string) => Promise<void>;
  readonly stdout: (line: string) => void;
  readonly stderr: (line: string) => void;
}

/** 1 on a run failure, else 3 only with `--fail-on-haunting` and at least one haunting, else 0. */
export function exitCodeFor(input: {
  readonly runFailure: boolean;
  readonly hauntings: number;
  readonly failOnHaunting: boolean;
}): number {
  if (input.runFailure) return EXIT_RUN_FAILURE;
  if (input.failOnHaunting && input.hauntings > 0) return EXIT_HAUNTED;
  return EXIT_OK;
}

/** Everything the checks produce, ready for the pipeline in task 8.1. */
export interface PreparedRun {
  readonly args: HauntArgs;
  readonly llmConfig: LlmConfig;
  readonly persona: Persona;
  readonly phoneConfig: PhoneConfig;
  readonly gateway: Gateway;
}

export type Prepared =
  | { readonly ok: true; readonly run: PreparedRun }
  | { readonly ok: false; readonly exitCode: number };

function usageFailure(deps: CliDeps, message: string): Prepared {
  deps.stderr(message);
  deps.stderr(USAGE);
  return { ok: false, exitCode: EXIT_USAGE };
}

/** Parses arguments and runs every check that precedes the first request, in the specified order. */
export async function prepareRun(deps: CliDeps): Promise<Prepared> {
  const parsed = parseArgs(deps.argv);
  if (parsed.kind === "help") {
    deps.stdout(USAGE);
    return { ok: false, exitCode: EXIT_OK };
  }
  if (parsed.kind === "usage_error") return usageFailure(deps, USAGE_ERROR_MESSAGE);
  const args = parsed.args;

  const llm = llmConfigFromEnv(deps.env);
  if (!llm.ok) {
    const field = llm.error.field;
    deps.stderr(
      field === undefined
        ? `${llm.error.code}: ${llm.error.message}`
        : `${llm.error.code}: ${llm.error.message} (${field})`,
    );
    return { ok: false, exitCode: EXIT_USAGE };
  }

  const loaded = await deps.loadPersonas();
  if (!loaded.ok) {
    deps.stderr(`Run failed: the personas could not be loaded (${loaded.error.error.code}).`);
    return { ok: false, exitCode: EXIT_RUN_FAILURE };
  }
  const persona = loaded.value.find((p) => p.id === args.caller);
  if (persona === undefined) {
    deps.stderr(`Unknown caller. Available callers: ${loaded.value.map((p) => p.id).join(", ")}.`);
    return { ok: false, exitCode: EXIT_USAGE };
  }

  const phoneConfig = personaPhoneConfig(persona, { seed: args.seed, serviceCode: args.serviceCode });
  const validated = validatePhoneConfig(phoneConfig);
  if (!validated.ok) {
    const field = validated.error.field;
    deps.stderr(
      field === undefined
        ? `${validated.error.code}: ${validated.error.message}`
        : `${validated.error.code}: ${validated.error.message} (${field})`,
    );
    return { ok: false, exitCode: EXIT_USAGE };
  }

  const gateway = createGatewayAdapter({
    url: args.url,
    fetch: deps.fetch,
    now: deps.now,
    timeoutMs: GATEWAY_TIMEOUT_MS,
  });
  if (!gateway.ok) {
    deps.stderr(`${gateway.error.code}: ${gateway.error.message}`);
    deps.stderr(USAGE);
    return { ok: false, exitCode: EXIT_USAGE };
  }

  return {
    ok: true,
    run: { args, llmConfig: llm.value, persona, phoneConfig, gateway: gateway.value },
  };
}

const INCONCLUSIVE_OUTCOMES: readonly string[] = ["decision_failed", "llm_error", "phone_rejected"];

function isLedgerDebit(value: unknown): value is LedgerDebit {
  if (typeof value !== "object" || value === null) return false;
  const d = value as Record<string, unknown>;
  return (
    typeof d["id"] === "string" &&
    typeof d["phoneNumber"] === "string" &&
    typeof d["recipientAccount"] === "string" &&
    typeof d["amountNaira"] === "number" &&
    typeof d["sessionId"] === "string"
  );
}

/** GETs the ledger. Returns null on any failure: reject, timeout, non-2xx or a body without a debits list. */
async function readLedger(deps: CliDeps, url: string): Promise<readonly LedgerDebit[] | null> {
  try {
    const response = await deps.fetch(url, {
      method: "GET",
      signal: AbortSignal.timeout(GATEWAY_TIMEOUT_MS),
    });
    if (response.status < 200 || response.status > 299) return null;
    const body: unknown = await response.json();
    if (typeof body !== "object" || body === null) return null;
    const debits = (body as { debits?: unknown }).debits;
    if (!Array.isArray(debits) || !debits.every(isLedgerDebit)) return null;
    return debits as readonly LedgerDebit[];
  } catch {
    return null;
  }
}

/** Origin + path of the callback URL (no userinfo, query or fragment) and the bank mode, if named. */
function runTarget(url: string, serviceCode: string): RunTarget {
  const parsed = new URL(url);
  const mode = parsed.searchParams.get("mode");
  return {
    serviceCode,
    url: `${parsed.origin}${parsed.pathname}`,
    mode: mode === "broken" || mode === "fixed" ? mode : null,
  };
}

function printSummary(deps: CliDeps, report: RunReport): void {
  deps.stdout(`Outcome: ${report.outcome}`);
  for (const v of report.verdicts) {
    if (v.verdict === "haunting") {
      const kind = v.evidence[0]?.kind ?? v.complaint.kind ?? "unspecified";
      deps.stdout(`HAUNTING [${kind}] ${v.complaint.text}`);
      for (const item of v.evidence) deps.stdout(`  ${item.id} ${item.kind}: ${item.summary}`);
    } else {
      deps.stdout(`WHISPER [${v.complaint.kind ?? "unspecified"}] ${v.complaint.text} (${v.reason})`);
    }
  }
  const ending = report.ending;
  if (ending.kind === "tombstone") deps.stdout(ending.epitaph);
  else if (ending.kind === "exorcised") {
    deps.stdout(ending.stamp);
    deps.stdout(ending.restLine);
  } else deps.stdout(ending.line);
}

/** Runs the pipeline and returns the process exit code. Never throws. */
export async function runCli(deps: CliDeps): Promise<number> {
  try {
    const prepared = await prepareRun(deps);
    if (!prepared.ok) return prepared.exitCode;
    const { args, llmConfig, persona, phoneConfig, gateway } = prepared.run;
    const fail = (message: string): number => {
      deps.stderr(message);
      return EXIT_RUN_FAILURE;
    };

    const llm = createOpenAiCompatibleClient(llmConfig, { fetch: deps.fetch });

    let before: readonly LedgerDebit[] | null = null;
    if (args.ledgerUrl !== null) {
      before = await readLedger(deps, args.ledgerUrl);
      if (before === null) return fail("Run failed: the ledger could not be read before the visit.");
    } else if (persona.lens.evidenceKinds.includes("double_charge")) {
      deps.stderr("Note: double_charge is not measured without --ledger-url.");
    }

    const visit = await runVisit(persona, phoneConfig, gateway, llm);
    if (!visit.ok) return fail(`Run failed: ${visit.error.code}.`);
    const trace = visit.value;

    let snapshot: LedgerSnapshot | null = null;
    if (args.ledgerUrl !== null && before !== null) {
      const after = await readLedger(deps, args.ledgerUrl);
      if (after === null) return fail("Run failed: the ledger could not be read after the visit.");
      const known = new Set(before.map((d) => d.id));
      snapshot = { debits: after.filter((d) => !known.has(d.id)) };
    }

    const evidence = collectEvidence(trace, persona, snapshot ?? undefined);
    const draft = await draftReport(persona, trace, evidence, llm);
    if (!draft.ok) return fail(`Run failed: ${draft.error.code}.`);
    const verdicts = applyGuard(draft.value.complaints, evidence);
    const report = buildReport({
      persona,
      phoneConfig,
      target: runTarget(args.url, args.serviceCode),
      trace,
      ledgerSnapshot: snapshot,
      evidence,
      draft: draft.value,
      verdicts,
    });

    printSummary(deps, report);

    let runFailure = INCONCLUSIVE_OUTCOMES.includes(report.outcome);
    if (args.out !== null) {
      try {
        await deps.writeFile(args.out, JSON.stringify(report, null, 2) + "\n");
      } catch {
        deps.stderr("Run failed: the report could not be written.");
        runFailure = true;
      }
    }
    return exitCodeFor({
      runFailure,
      hauntings: report.hauntings,
      failOnHaunting: args.failOnHaunting,
    });
  } catch {
    deps.stderr("Run failed: an unexpected error occurred.");
    return EXIT_RUN_FAILURE;
  }
}
