import type { Persona, VisitTrace } from "@ghost-callers/callers";
import type { StepRecord } from "@ghost-callers/phone";
import { EVIDENCE_KINDS, isEvidenceKind } from "./kinds.js";
import type { EvidenceKind } from "./kinds.js";
import {
  holdsStandaloneDigitRun,
  isAcceptedInput,
  pathDepths,
  pinMask,
  screenLabel,
  wireAmount,
} from "./measure.js";
import type { EvidenceItem, LedgerDebit, LedgerSnapshot } from "./types.js";

interface Finding {
  readonly anchor: number;
  readonly kindIndex: number;
  readonly order: number;
  readonly item: EvidenceItem;
}

const INCONCLUSIVE_OUTCOMES: readonly string[] = ["decision_failed", "llm_error", "phone_rejected"];
const PIN_WORD = /\bPIN\b/i;

function seconds(ms: number): string {
  return (ms / 1000).toFixed(1);
}

function nonEmpty(value: string | undefined): string | undefined {
  return value === undefined || value === "" ? undefined : value;
}

function isGoalMatch(record: StepRecord, successText: string): boolean {
  return (
    (record.status === "open" || record.status === "ended") &&
    record.screenText.toLowerCase().includes(successText.toLowerCase())
  );
}

function amountShown(text: string, amount: string): boolean {
  return holdsStandaloneDigitRun(text.replace(/(?<=\d),(?=\d)/g, ""), amount);
}

function recipientShown(text: string, name: string | undefined, account: string | undefined): boolean {
  if (name !== undefined && text.toLowerCase().includes(name.toLowerCase())) return true;
  return account !== undefined && holdsStandaloneDigitRun(text, account);
}

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

function compute(
  trace: VisitTrace,
  persona: Persona,
  ledgerSnapshot: LedgerSnapshot | undefined,
): readonly EvidenceItem[] {
  const lens = new Set<EvidenceKind>();
  for (const kind of persona.lens.evidenceKinds) {
    if (isEvidenceKind(kind)) lens.add(kind);
  }
  const steps = trace.steps;
  const last = steps[steps.length - 1];
  if (last === undefined || lens.size === 0) return [];

  const goal = trace.goal;
  const pin = nonEmpty(goal.facts["pin"]);
  const label = (text: string): string => screenLabel(text, pin);
  const findings: Finding[] = [];
  let order = 0;
  const add = (kind: EvidenceKind, anchor: number, item: EvidenceItem): void => {
    if (!lens.has(kind)) return;
    findings.push({
      anchor,
      kindIndex: EVIDENCE_KINDS.indexOf(kind),
      order: order++,
      item: { ...item, summary: pinMask(item.summary, pin) } as EvidenceItem,
    });
  };

  const overSeen = new Set<string>();
  const backSeen = new Set<string>();
  const pinSeen = new Set<string>();
  let pinTyped = false;

  steps.forEach((step, index) => {
    const r = step.record;
    const prev = steps[index - 1]?.record;
    const base = { id: "", stepIndex: r.stepIndex, sessionId: r.sessionId };
    const isInput = step.action.kind === "input";

    if (r.screen.overLimit && !overSeen.has(r.screenText)) {
      overSeen.add(r.screenText);
      const unit = r.screen.encoding === "gsm7" ? "septets" : "UCS-2 units";
      add("over_length", r.stepIndex, {
        ...base,
        kind: "over_length",
        length: r.screen.length,
        limit: r.screen.limit,
        encoding: r.screen.encoding,
        summary: `step ${r.stepIndex} screen '${label(r.screenText)}' is ${r.screen.length} ${unit}, limit ${r.screen.limit}`,
      });
    }
    if (r.replyKind === "CON" && !r.wayBack.offersWayBack && !backSeen.has(r.screenText)) {
      backSeen.add(r.screenText);
      add("no_way_back", r.stepIndex, {
        ...base,
        kind: "no_way_back",
        summary: `step ${r.stepIndex} screen '${label(r.screenText)}' offers no 0 or 00`,
      });
    }
    if (r.replyLate) {
      add("slow_reply", r.stepIndex, {
        ...base,
        kind: "slow_reply",
        serverMs: r.serverMs,
        summary: `step ${r.stepIndex} reply '${label(r.screenText)}' took ${seconds(r.serverMs)} s`,
      });
    }
    if (r.status === "expired") {
      const shown = r.screenText === "" ? (prev?.screenText ?? "") : r.screenText;
      add("session_timeout", r.stepIndex, {
        ...base,
        kind: "session_timeout",
        elapsedSessionMs: r.elapsedSessionMs,
        summary: `session expired at ${seconds(r.elapsedSessionMs)} s on '${label(shown)}'`,
      });
    }
    if (
      isInput &&
      r.replyKind === "END" &&
      prev !== undefined &&
      prev.sessionId === r.sessionId &&
      !isGoalMatch(r, goal.successText) &&
      !isAcceptedInput(prev.screenText, r.input)
    ) {
      add("input_kills_session", r.stepIndex, {
        ...base,
        kind: "input_kills_session",
        previousStepIndex: prev.stepIndex,
        summary: `step ${r.stepIndex} input ended the session at '${label(prev.screenText)}'`,
      });
    }
    if (pin !== undefined) {
      if (isInput && r.input === pin) pinTyped = true;
      if (pinTyped && !pinSeen.has(r.screenText) && holdsStandaloneDigitRun(r.screenText, pin)) {
        pinSeen.add(r.screenText);
        add("pin_exposed", r.stepIndex, {
          ...base,
          kind: "pin_exposed",
          summary: `step ${r.stepIndex} screen '${label(r.screenText)}' shows the PIN`,
        });
      }
    }
  });

  // Per session.
  const sessions = new Map<string, StepRecord[]>();
  for (const step of steps) {
    const list = sessions.get(step.record.sessionId);
    if (list === undefined) sessions.set(step.record.sessionId, [step.record]);
    else list.push(step.record);
  }
  const amount = nonEmpty(goal.facts["amount"]);
  const name = nonEmpty(goal.facts["recipientName"]);
  const account = nonEmpty(goal.facts["recipientAccount"]);
  const tolerance = persona.lens.menuDepthTolerance;

  for (const [sessionId, records] of sessions) {
    const cons = records.filter((r) => r.replyKind === "CON");
    const depths = pathDepths(records);
    let highest = 0;
    let first: StepRecord | undefined;
    depths.forEach((depth, i) => {
      highest = Math.max(highest, depth);
      const rec = cons[i];
      if (first === undefined && depth > tolerance && rec !== undefined) first = rec;
    });
    if (first !== undefined) {
      add("deep_menu", first.stepIndex, {
        id: "",
        kind: "deep_menu",
        stepIndex: first.stepIndex,
        sessionId,
        depth: highest,
        tolerance,
        summary: `reached ${highest} screens below the first menu, tolerance ${tolerance}`,
      });
    }

    if (amount !== undefined && (name !== undefined || account !== undefined)) {
      let sawAmount = false;
      let sawRecipient = false;
      for (const r of records) {
        sawAmount ||= amountShown(r.screenText, amount);
        sawRecipient ||= recipientShown(r.screenText, name, account);
        if (r.replyKind === "CON" && PIN_WORD.test(r.screenText)) {
          if (!sawAmount || !sawRecipient) {
            const missing = !sawAmount && !sawRecipient ? "the amount and the recipient" : !sawAmount ? "the amount" : "the recipient";
            add("unclear_confirmation", r.stepIndex, {
              id: "",
              kind: "unclear_confirmation",
              stepIndex: r.stepIndex,
              sessionId,
              amountShown: sawAmount,
              recipientShown: sawRecipient,
              summary: `step ${r.stepIndex} asks for the PIN before showing ${missing}`,
            });
          }
          break;
        }
      }
    }
  }

  // Per visit.
  if (ledgerSnapshot !== undefined) {
    const groups = new Map<string, LedgerDebit[]>();
    for (const d of ledgerSnapshot.debits) {
      if (d.phoneNumber !== trace.phoneNumber || !sessions.has(d.sessionId)) continue;
      const key = JSON.stringify([d.recipientAccount, d.amountNaira]);
      const copy: LedgerDebit = {
        id: d.id,
        phoneNumber: d.phoneNumber,
        recipientAccount: d.recipientAccount,
        amountNaira: d.amountNaira,
        sessionId: d.sessionId,
      };
      const list = groups.get(key);
      if (list === undefined) groups.set(key, [copy]);
      else list.push(copy);
    }
    for (const debits of groups.values()) {
      const first = debits[0];
      if (first === undefined || debits.length < 2) continue;
      add("double_charge", last.record.stepIndex, {
        id: "",
        kind: "double_charge",
        stepIndex: last.record.stepIndex,
        sessionId: last.record.sessionId,
        debits,
        summary: `${debits.length} debits of ${wireAmount(first.amountNaira)} to ${first.recipientAccount} in one visit (${debits.map((d) => d.id).join(", ")})`,
      });
    }
  }

  if (trace.outcome !== "goal_reached" && !INCONCLUSIVE_OUTCOMES.includes(trace.outcome)) {
    add("goal_not_completed", last.record.stepIndex, {
      id: "",
      kind: "goal_not_completed",
      stepIndex: last.record.stepIndex,
      sessionId: last.record.sessionId,
      outcome: trace.outcome,
      summary: `never saw '${goal.successText}'; the visit ended as ${trace.outcome} at step ${last.record.stepIndex}`,
    });
  }

  findings.sort((a, b) => a.anchor - b.anchor || a.kindIndex - b.kindIndex || a.order - b.order);
  return findings.map((f, i) => ({ ...f.item, id: `E${i + 1}` }) as EvidenceItem);
}

/**
 * Measures a finished visit and returns numbered, deep-frozen evidence.
 * Pure and total: never throws; an empty trace gives an empty frozen list.
 */
export function collectEvidence(
  trace: VisitTrace,
  persona: Persona,
  ledgerSnapshot?: LedgerSnapshot,
): readonly EvidenceItem[] {
  let items: readonly EvidenceItem[];
  try {
    items = compute(trace, persona, ledgerSnapshot);
  } catch {
    items = [];
  }
  return deepFreeze([...items]);
}
