import type { VisitTrace } from "@ghost-callers/callers";
import type { EvidenceItem } from "@ghost-callers/evidence";
import type { Complaint, Haunting } from "@ghost-callers/guard";

type Step = VisitTrace["steps"][number];

export interface StepSpec {
  readonly sessionId: string;
  readonly input: string;
  readonly screenText: string;
  readonly elapsedSessionMs?: number;
  readonly kind?: "dial" | "redial" | "input";
}

/** Builds one trace step. Only the fields the receipt reads are meaningful. */
export function makeStep(index: number, spec: StepSpec): Step {
  const kind = spec.kind ?? (index === 0 ? "dial" : "input");
  const record = {
    stepIndex: index,
    sessionId: spec.sessionId,
    input: spec.input,
    screenText: spec.screenText,
    elapsedSessionMs: spec.elapsedSessionMs ?? 0,
    status: "open",
  };
  return {
    action: kind === "input" ? { kind, input: spec.input } : { kind },
    thought: null,
    decision: null,
    record,
  } as unknown as Step;
}

export function makeTrace(steps: readonly Step[], pin: string | undefined = "1234"): VisitTrace {
  return {
    personaId: "mama-ngozi",
    goal: {
      id: "send-5000",
      instruction: "Send NGN 5,000 to ADA OKAFOR.",
      facts: pin === undefined ? { account: "0000000001" } : { account: "0000000001", pin },
      successText: "Sent NGN 5,000",
    },
    seed: 42,
    serviceCode: "*919#",
    phoneNumber: "+23480000000" + "01",
    steps,
    outcome: "ended",
    goalReached: false,
    redials: 0,
    llmCalls: 0,
    finalThought: null,
    decisionFailures: [],
  } as VisitTrace;
}

export function makeHaunting(evidence: readonly EvidenceItem[], text: string): Haunting {
  const complaint: Complaint = { id: "C1", text, kind: evidence[0]?.kind ?? null, cites: evidence.map((e) => e.id) };
  return { complaint, verdict: "haunting", rule: 5, evidence };
}
