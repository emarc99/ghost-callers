import type { Persona, VisitOutcome, VisitTrace } from "@ghost-callers/callers";
import { pinMask, screenLabel } from "@ghost-callers/evidence";
import type { EvidenceKind } from "@ghost-callers/evidence";
import type { Verdict } from "@ghost-callers/guard";
import type { Ending } from "./types.js";

/** Outcomes that mean the caller engine, not the service, stopped the visit. */
const INCONCLUSIVE_OUTCOMES: readonly VisitOutcome[] = ["decision_failed", "llm_error", "phone_rejected"];

/** The six outcomes that have a cause phrase (Requirement 12.7). */
type SixOutcomes = Extract<
  VisitOutcome,
  "expired" | "dropped" | "ended" | "hung_up" | "budget_exhausted" | "failed"
>;

/** Cause phrases for a visit that did not reach its goal. Each says what the service did. */
export const OUTCOME_PHRASES = {
  expired: "timed out",
  dropped: "lost the line",
  ended: "reached a dead end",
  hung_up: "gave up",
  budget_exhausted: "got lost in the menus",
  failed: "met a broken service",
} as const satisfies Record<SixOutcomes, string>;

type PhraseOutcome = keyof typeof OUTCOME_PHRASES;

/** Cause phrases for the kind a haunting proves. Keyed by every Evidence_Kind. */
export const KIND_PHRASES = {
  over_length: "was buried in text",
  slow_reply: "was left waiting",
  session_timeout: "timed out",
  deep_menu: "got lost in the menus",
  no_way_back: "found no way back",
  input_kills_session: "was cut off by one keypress",
  unclear_confirmation: "was asked to confirm blind",
  pin_exposed: "had a PIN shown in the clear",
  double_charge: "was charged twice",
  goal_not_completed: "never finished",
} as const satisfies Record<EvidenceKind, string>;

const NAIRA_FORMAT = new Intl.NumberFormat("en-NG", {
  style: "currency",
  currency: "NGN",
  maximumFractionDigits: 0,
});

/**
 * `₦5,000`: naira sign, comma thousands, no space, no kobo. The Intl output is
 * normalized so ICU variants (an `NGN` code, a no-break or narrow no-break space)
 * all give the same string.
 */
export function nairaAmount(naira: number): string {
  const formatted = NAIRA_FORMAT.format(naira).replace(/[\s\u00A0\u202F]/g, "");
  return formatted.startsWith("NGN") ? `₦${formatted.slice(3)}` : formatted;
}

export function isInconclusiveOutcome(outcome: VisitOutcome): boolean {
  return INCONCLUSIVE_OUTCOMES.includes(outcome);
}

function isPhraseOutcome(outcome: string): outcome is PhraseOutcome {
  return Object.hasOwn(OUTCOME_PHRASES, outcome);
}

function lastNonEmptyScreen(trace: VisitTrace): string | null {
  for (let i = trace.steps.length - 1; i >= 0; i--) {
    const text = trace.steps[i]?.record.screenText;
    if (text !== undefined && text.trim() !== "") return text;
  }
  return null;
}

function epitaph(persona: Persona, trace: VisitTrace, verdicts: readonly Verdict[]): string {
  const pin = trace.goal.facts["pin"];
  const amountFact = trace.goal.facts["amount"];
  const amount = amountFact !== undefined && /^\d+$/.test(amountFact) ? nairaAmount(Number(amountFact)) : null;

  const reached = trace.goalReached;
  const goalClause =
    amount !== null
      ? `${reached ? "sent" : "tried to send"} ${amount}`
      : reached
        ? "reached the goal"
        : "tried to reach the goal";

  let cause: string | null = null;
  if (!reached && isPhraseOutcome(trace.outcome)) {
    const screen = lastNonEmptyScreen(trace);
    const label = screen === null ? "(blank)" : screenLabel(screen, pin);
    cause = `${OUTCOME_PHRASES[trace.outcome]} at '${label}'`;
  }
  if (cause === null) {
    const first = verdicts.find((v) => v.verdict === "haunting");
    const kind = first?.verdict === "haunting" ? first.evidence[0]?.kind : undefined;
    cause = kind !== undefined ? KIND_PHRASES[kind] : KIND_PHRASES.goal_not_completed;
  }

  return pinMask(`Here lies ${persona.name}, who ${goalClause} but ${cause}.`, pin);
}

/** The run's closing result (Requirement 12). Pure. */
export function buildEnding(persona: Persona, trace: VisitTrace, verdicts: readonly Verdict[]): Ending {
  if (verdicts.some((v) => v.verdict === "haunting")) {
    return { kind: "tombstone", epitaph: epitaph(persona, trace, verdicts) };
  }
  if (isInconclusiveOutcome(trace.outcome)) {
    return { kind: "inconclusive", line: "This run was inconclusive. No verdict." };
  }
  const transferCleared = trace.goalReached && trace.goal.facts["amount"] !== undefined;
  return {
    kind: "exorcised",
    stamp: "LINE EXORCISED · 0 HAUNTINGS",
    restLine: transferCleared
      ? "Transfer cleared. This caller rests in peace."
      : "This caller rests in peace.",
  };
}
