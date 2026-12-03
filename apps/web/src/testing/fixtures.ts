// Fixture generator for the two bundled sample runs. Test-only: never imported by
// runtime source. It composes the same pipeline as apps/cli/src/cli.ts, but in
// process: an engine-backed Gateway instead of HTTP, and a scripted LlmClient
// instead of a real model. Synthetic data only, no network, no process.env, no
// sleeping and no timers.

import { draftReport, personaPhoneConfig, runVisit } from "@ghost-callers/callers";
import type { LlmClient, LlmRequest, Persona } from "@ghost-callers/callers";
import { loadPersonas } from "@ghost-callers/callers/personas";
import { collectEvidence } from "@ghost-callers/evidence";
import type { LedgerSnapshot } from "@ghost-callers/evidence";
import { applyGuard } from "@ghost-callers/guard";
import { DEFAULT_BANK_CONFIG, handleUssdStep, seedLedger } from "@ghost-callers/haunted-bank/engine";
import type { BankMode, LedgerState } from "@ghost-callers/haunted-bank/engine";
import type { Gateway } from "@ghost-callers/phone";
import { formatReply, ok } from "@ghost-callers/protocol";
import { buildReport } from "@ghost-callers/report";
import type { RunReport, RunTarget } from "@ghost-callers/report";

export interface FixtureSpec {
  /** File name under src/runs/fixtures, e.g. "broken-mama-ngozi.json". */
  readonly file: string;
  readonly personaId: string;
  readonly mode: BankMode;
  readonly seed: number;
}

/**
 * Seed 4 is the lowest seed from 1 to 50 that keeps Mama Ngozi's 2G line up for every step of
 * both runs. Seed 2 (used by the CLI test, which skips the balance check) drops the broken run
 * at the PIN step, because the balance check shifts the network draws.
 */
export const FIXTURE_SPECS: readonly FixtureSpec[] = [
  { file: "broken-mama-ngozi.json", personaId: "mama-ngozi", mode: "broken", seed: 4 },
  { file: "fixed-mama-ngozi.json", personaId: "mama-ngozi", mode: "fixed", seed: 4 },
];

const SERVICE_CODE = "*919#";
/** A placeholder: the runs were made in process, with no socket. */
const PLACEHOLDER_URL = "http://localhost:8787/ussd";
const CLOCK_START_MS = 1_000_000;
const REPORT_TURN = "Write your report now.";

/** A Gateway that calls the bank's pure state machine. The clock only moves by serverDelayMs. */
function createEngineGateway(mode: BankMode, initial: LedgerState): { gateway: Gateway; ledger: () => LedgerState } {
  let clock = CLOCK_START_MS;
  let ledger = initial;
  const gateway: Gateway = {
    send: async (request) => {
      const result = handleUssdStep({
        mode,
        config: DEFAULT_BANK_CONFIG,
        phoneNumber: request.phoneNumber,
        sessionId: request.sessionId,
        text: request.text,
        nowMs: clock,
        ledger,
      });
      ledger = result.ledger;
      clock += result.serverDelayMs;
      return ok({
        httpReply: { status: 200, contentType: "text/plain", body: formatReply(result.reply) },
        serverMs: result.serverDelayMs,
      });
    },
  };
  return { gateway, ledger: () => ledger };
}

interface Move {
  readonly thought: string;
  readonly input: string;
}

/** Complaint wording per evidence kind, in Mama Ngozi's register. No wording contains the PIN or an evidence id. */
const COMPLAINT_TEXT: Readonly<Record<string, string>> = {
  over_length: "The balance screen too long, I no fit read am finish.",
  deep_menu: "Too many screens before I fit send the money.",
  no_way_back: "I no see where to press to go back.",
  slow_reply: "The bank take long before e reply me.",
  session_timeout: "The line close before I finish.",
  input_kills_session: "I type one thing and the line just close.",
  unclear_confirmation: "I no see who I dey send the money to before I put my PIN.",
  pin_exposed: "The screen show my PIN after I send the money.",
  double_charge: "Them take my money two times.",
  goal_not_completed: "I no finish the thing I came to do.",
};

const GENERIC_COMPLAINT = "Something for this menu no sit well with me.";

/** Scripted caller: the screen-keyword table holds Mama Ngozi's Pidgin thoughts. One instance per run. */
function createScriptedLlm(persona: Persona, mode: BankMode): LlmClient {
  const facts = persona.goal.facts;
  const pin = facts["pin"] ?? "";
  let balanceChecked = false;

  const decide = (screen: string): Move => {
    if (/4-digit PIN/.test(screen)) return { thought: "Make I put my PIN.", input: pin };
    if (/Welcome to/.test(screen)) {
      return balanceChecked
        ? { thought: "Now make I send the money.", input: "2" }
        : { thought: "Make I check my balance first.", input: "1" };
    }
    if (/recipient account/i.test(screen)) {
      return { thought: "Na Ada account number I go put.", input: facts["recipientAccount"] ?? "0000000001" };
    }
    if (/amount in/i.test(screen)) {
      return { thought: "Na ₦5,000 I wan send.", input: facts["amount"] ?? "5000" };
    }
    if (/Select bank/.test(screen)) return { thought: "Which bank be this? I go press 1.", input: "1" };
    if (/Select branch/.test(screen)) return { thought: "Branch again? I go press 1.", input: "1" };
    if (/Select account type/.test(screen)) {
      return { thought: "Na wetin be 'Account type'? I go press 1.", input: "1" };
    }
    if (/\?\n1\. Yes/.test(screen)) {
      return { thought: "E show Ada name and the amount. I go press 1.", input: "1" };
    }
    if (/GREAT NEWS/.test(screen)) {
      balanceChecked = true;
      return { thought: "E too long, I no fit read am finish. Make I go back.", input: "0" };
    }
    if (/Balance:/.test(screen)) {
      balanceChecked = true;
      return { thought: "I don see my balance. Make I go back.", input: "0" };
    }
    return { thought: "Make I go back.", input: "0" };
  };

  const report = (system: string): string => {
    const complaints: { kind: string | null; text: string; cites: string[] }[] = [
      ...[...system.matchAll(/^(E\d+) (\w+):/gm)].map((m) => ({
        kind: m[2] ?? null,
        text: COMPLAINT_TEXT[m[2] ?? ""] ?? GENERIC_COMPLAINT,
        cites: [m[1] ?? ""],
      })),
      // Rule 1 whisper: names no measurement. Present in both modes.
      { kind: null, text: "The words for this menu no clear to me.", cites: [] },
    ];
    // Rule 2 whisper: cites an id that was never measured.
    if (mode === "broken") {
      complaints.push({ kind: "no_way_back", text: "I think say I no see the way back for one screen.", cites: ["E99"] });
    }
    return JSON.stringify({
      summary: mode === "broken" ? "The menu gave me wahala." : "The menu worked well for me.",
      complaints,
    });
  };

  return {
    complete: async (request: LlmRequest) => {
      const messages = request.messages;
      const last = messages[messages.length - 1];
      if (last?.content === REPORT_TURN) return ok({ text: report(messages[0]?.content ?? "") });
      const screenMessage = [...messages].reverse().find((m) => m.content.includes("Screen:\n"));
      const screen = (screenMessage?.content ?? "").replace(/^[\s\S]*?Screen:\n/, "");
      return ok({ text: JSON.stringify(decide(screen)) });
    },
  };
}

async function generateOne(spec: FixtureSpec, persona: Persona): Promise<RunReport> {
  const phoneConfig = personaPhoneConfig(persona, { seed: spec.seed, serviceCode: SERVICE_CODE });
  const initial = seedLedger(DEFAULT_BANK_CONFIG);
  const { gateway, ledger } = createEngineGateway(spec.mode, initial);
  const llm = createScriptedLlm(persona, spec.mode);

  const visit = await runVisit(persona, phoneConfig, gateway, llm);
  if (!visit.ok) throw new Error(`Fixture visit failed: ${visit.error.code}`);
  const trace = visit.value;

  // Every debit the visit added.
  const known = new Set(initial.debits.map((d) => d.id));
  const snapshot: LedgerSnapshot = { debits: ledger().debits.filter((d) => !known.has(d.id)) };

  const evidence = collectEvidence(trace, persona, snapshot);
  const draft = await draftReport(persona, trace, evidence, llm);
  if (!draft.ok) throw new Error(`Fixture report failed: ${draft.error.code}`);
  const verdicts = applyGuard(draft.value.complaints, evidence);
  const target: RunTarget = { serviceCode: SERVICE_CODE, url: PLACEHOLDER_URL, mode: spec.mode };
  return buildReport({
    persona,
    phoneConfig,
    target,
    trace,
    ledgerSnapshot: snapshot,
    evidence,
    draft: draft.value,
    verdicts,
  });
}

/** Runs every FIXTURE_SPECS row through the real pipeline, in spec order. */
export async function generateFixtureRuns(): Promise<readonly { readonly file: string; readonly report: RunReport }[]> {
  const loaded = await loadPersonas();
  if (!loaded.ok) throw new Error("Fixture personas could not be loaded.");
  const runs: { file: string; report: RunReport }[] = [];
  for (const spec of FIXTURE_SPECS) {
    const persona = loaded.value.find((p) => p.id === spec.personaId);
    if (persona === undefined) throw new Error(`Unknown fixture persona: ${spec.personaId}`);
    runs.push({ file: spec.file, report: await generateOne(spec, persona) });
  }
  return runs;
}
