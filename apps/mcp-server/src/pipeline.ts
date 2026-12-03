/**
 * The CLI's composition (ledger read, visit, ledger read, evidence, draft, guard, report),
 * repeated for the MCP server. No verdict, count or Ending is computed here; all come from
 * `buildReport`. No error message carries a callback URL or ledger URL.
 */

import { collectEvidence } from "@ghost-callers/evidence";
import type { LedgerDebit, LedgerSnapshot } from "@ghost-callers/evidence";
import { applyGuard } from "@ghost-callers/guard";
import { buildReport } from "@ghost-callers/report";
import type { RunReport, RunTarget } from "@ghost-callers/report";
import { draftReport, runVisit } from "@ghost-callers/callers";
import type { LlmClient, Persona } from "@ghost-callers/callers";
import type { Gateway, PhoneConfig } from "@ghost-callers/phone";

/** Gateway request timeout. Longer than the 10 s reply deadline so a late reply is measured, not failed. */
export const GATEWAY_TIMEOUT_MS = 30000;

export type PipelineResult =
  | { readonly ok: true; readonly report: RunReport; readonly ledgerMeasured: boolean }
  | { readonly ok: false; readonly code: string; readonly message: string };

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
export async function readLedger(
  fetchFn: typeof fetch,
  url: string,
): Promise<readonly LedgerDebit[] | null> {
  try {
    const response = await fetchFn(url, {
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
export function runTarget(url: string, serviceCode: string): RunTarget {
  const parsed = new URL(url);
  const mode = parsed.searchParams.get("mode");
  return {
    serviceCode,
    url: `${parsed.origin}${parsed.pathname}`,
    mode: mode === "broken" || mode === "fixed" ? mode : null,
  };
}

function ledgerUnreadable(): PipelineResult {
  return { ok: false, code: "ledger_unreadable", message: "The ledger could not be read." };
}

export async function runHauntPipeline(args: {
  readonly persona: Persona;
  readonly phoneConfig: PhoneConfig;
  readonly gateway: Gateway;
  readonly llm: LlmClient;
  readonly target: RunTarget;
  readonly ledgerUrl: string | null;
  readonly fetch: typeof fetch;
}): Promise<PipelineResult> {
  const { persona, phoneConfig, gateway, llm, target, ledgerUrl } = args;

  let before: readonly LedgerDebit[] | null = null;
  if (ledgerUrl !== null) {
    before = await readLedger(args.fetch, ledgerUrl);
    if (before === null) return ledgerUnreadable();
  }

  const visit = await runVisit(persona, phoneConfig, gateway, llm);
  if (!visit.ok) {
    return { ok: false, code: visit.error.code, message: `The visit failed (${visit.error.code}).` };
  }
  const trace = visit.value;

  let snapshot: LedgerSnapshot | null = null;
  if (ledgerUrl !== null && before !== null) {
    const after = await readLedger(args.fetch, ledgerUrl);
    if (after === null) return ledgerUnreadable();
    const known = new Set(before.map((d) => d.id));
    snapshot = { debits: after.filter((d) => !known.has(d.id)) };
  }

  const evidence = collectEvidence(trace, persona, snapshot ?? undefined);
  const draft = await draftReport(persona, trace, evidence, llm);
  if (!draft.ok) {
    return { ok: false, code: draft.error.code, message: `The report draft failed (${draft.error.code}).` };
  }
  const verdicts = applyGuard(draft.value.complaints, evidence);
  const report = buildReport({
    persona,
    phoneConfig,
    target,
    trace,
    ledgerSnapshot: snapshot,
    evidence,
    draft: draft.value,
    verdicts,
  });
  return { ok: true, report, ledgerMeasured: ledgerUrl !== null };
}
