import { dial, redial, sendInput } from "@ghost-callers/phone";
import type { Gateway, PhoneConfig, SessionErrorCode, StepRecord } from "@ghost-callers/phone";
import { err, errorValue, ok } from "@ghost-callers/protocol";
import type { ErrorValue, Result } from "@ghost-callers/protocol";
import { firstCodePoints } from "./json-extract.js";
import type { Repair } from "./json-extract.js";
import type { LlmClient } from "./llm.js";
import { normalizeAction } from "./normalize.js";
import type { NormalizeErrorCode, NormalizedAction } from "./normalize.js";
import { buildDecisionMessages, buildRepairMessage } from "./prompts.js";
import type { ChatMessage } from "./llm.js";
import type { Goal, Persona } from "./schema.js";

export interface VisitOptions {
  /** Phone steps including dial and redials. Integer 1 to 60. */
  readonly maxSteps: number;
  /** Integer 0 to 3. */
  readonly maxDecisionRetries: number;
  /** Integer 0 to 20. */
  readonly historyTurns: number;
  /** 0 to 2. */
  readonly temperature: number;
  /** Integer 16 to 2048. */
  readonly maxTokens: number;
  /** Integer 1 to 64. */
  readonly maxInputLength: number;
  /** Integer 20 to 500. */
  readonly maxThoughtLength: number;
  /** Overrides persona.goal. */
  readonly goal?: Goal;
}

export const DEFAULT_VISIT_OPTIONS: VisitOptions = {
  maxSteps: 20,
  maxDecisionRetries: 1,
  historyTurns: 6,
  temperature: 0.2,
  maxTokens: 200,
  maxInputLength: 20,
  maxThoughtLength: 200,
};

type NumericOption = Exclude<keyof VisitOptions, "goal">;

const OPTION_RANGES: readonly {
  readonly name: NumericOption;
  readonly min: number;
  readonly max: number;
  readonly integer: boolean;
}[] = [
  { name: "maxSteps", min: 1, max: 60, integer: true },
  { name: "maxDecisionRetries", min: 0, max: 3, integer: true },
  { name: "historyTurns", min: 0, max: 20, integer: true },
  { name: "temperature", min: 0, max: 2, integer: false },
  { name: "maxTokens", min: 16, max: 2048, integer: true },
  { name: "maxInputLength", min: 1, max: 64, integer: true },
  { name: "maxThoughtLength", min: 20, max: 500, integer: true },
];

/** Merges overrides over the defaults. Returns `invalid_visit_options` with `field` = the option name. */
export function resolveVisitOptions(
  overrides: Partial<VisitOptions> = {},
): Result<VisitOptions, ErrorValue<"invalid_visit_options">> {
  const merged: { -readonly [K in NumericOption]: number } = {
    maxSteps: DEFAULT_VISIT_OPTIONS.maxSteps,
    maxDecisionRetries: DEFAULT_VISIT_OPTIONS.maxDecisionRetries,
    historyTurns: DEFAULT_VISIT_OPTIONS.historyTurns,
    temperature: DEFAULT_VISIT_OPTIONS.temperature,
    maxTokens: DEFAULT_VISIT_OPTIONS.maxTokens,
    maxInputLength: DEFAULT_VISIT_OPTIONS.maxInputLength,
    maxThoughtLength: DEFAULT_VISIT_OPTIONS.maxThoughtLength,
  };
  for (const { name, min, max, integer } of OPTION_RANGES) {
    const value: unknown = overrides[name];
    if (value === undefined) continue;
    if (
      typeof value !== "number" ||
      !Number.isFinite(value) ||
      (integer && !Number.isInteger(value)) ||
      value < min ||
      value > max
    ) {
      return err(
        errorValue(
          "invalid_visit_options",
          `The option ${name} must be ${integer ? "an integer" : "a number"} from ${min} to ${max}.`,
          { field: name },
        ),
      );
    }
    merged[name] = value;
  }
  return ok(overrides.goal !== undefined ? { ...merged, goal: overrides.goal } : { ...merged });
}

export type CallerStepAction =
  | { readonly kind: "dial" }
  | { readonly kind: "redial" }
  | { readonly kind: "input"; readonly input: string };

export interface DecisionMeta {
  /** 1 + retries used. */
  readonly llmCalls: number;
  readonly repairs: readonly Repair[];
}

export interface TraceStep {
  readonly action: CallerStepAction;
  /** null on dial; voice.onRedial on redial. */
  readonly thought: string | null;
  /** null on dial and redial. */
  readonly decision: DecisionMeta | null;
  /** Unchanged from @ghost-callers/phone. */
  readonly record: StepRecord;
}

export interface DecisionFailure {
  readonly afterStepIndex: number;
  readonly error: ErrorValue<NormalizeErrorCode>;
  /** The model's raw text, first 500 code points, for eval drift statistics. */
  readonly rawExcerpt: string;
}

export type VisitOutcome =
  | "goal_reached"
  | "hung_up"
  | "ended"
  | "dropped"
  | "expired"
  | "failed"
  | "budget_exhausted"
  | "decision_failed"
  | "llm_error"
  | "phone_rejected";

export interface VisitTrace {
  readonly personaId: string;
  readonly goal: Goal;
  readonly seed: number;
  readonly serviceCode: string;
  readonly phoneNumber: string;
  readonly steps: readonly TraceStep[];
  readonly outcome: VisitOutcome;
  readonly goalReached: boolean;
  readonly redials: number;
  readonly llmCalls: number;
  /** Set on hung_up. */
  readonly finalThought: string | null;
  readonly decisionFailures: readonly DecisionFailure[];
  /** Present only on llm_error / phone_rejected. */
  readonly error?: ErrorValue;
}

export type VisitErrorCode = "invalid_visit_options" | SessionErrorCode;

function goalMatched(record: StepRecord, goal: Goal): boolean {
  return (
    (record.status === "open" || record.status === "ended") &&
    record.screenText.toLowerCase().includes(goal.successText.toLowerCase())
  );
}

/** Runs the observe, decide, act loop and returns the trace. Errs only for invalid options or a dial config error. */
export async function runVisit(
  persona: Persona,
  phoneConfig: PhoneConfig,
  gateway: Gateway,
  llm: LlmClient,
  options: Partial<VisitOptions> = {},
): Promise<Result<VisitTrace, ErrorValue<VisitErrorCode>>> {
  const resolved = resolveVisitOptions(options);
  if (!resolved.ok) return err(resolved.error);
  const opts = resolved.value;
  const goal = opts.goal ?? persona.goal;
  const limits = { maxInputLength: opts.maxInputLength, maxThoughtLength: opts.maxThoughtLength };

  const first = await dial(phoneConfig, gateway);
  if (!first.ok) return err(first.error);
  let state = first.value.state;
  const steps: TraceStep[] = [
    { action: { kind: "dial" }, thought: null, decision: null, record: first.value.record },
  ];
  const failures: DecisionFailure[] = [];
  let redials = 0;
  let llmCalls = 0;
  let finalThought: string | null = null;
  let outcome = undefined as VisitOutcome | undefined;
  let error: ErrorValue | undefined;

  while (outcome === undefined) {
    const last = steps[steps.length - 1];
    if (last === undefined) break;

    if (goalMatched(last.record, goal)) {
      outcome = "goal_reached";
      break;
    }

    if (state.status !== "open") {
      const status = state.status;
      const wantsRedial =
        status !== "ended" &&
        persona.behaviour.redialOn.includes(status) &&
        redials < persona.behaviour.maxRedials;
      if (!wantsRedial) {
        outcome = status;
        break;
      }
      if (steps.length >= opts.maxSteps) {
        outcome = "budget_exhausted";
        break;
      }
      const next = await redial(state, gateway);
      if (!next.ok) {
        outcome = "phone_rejected";
        error = next.error;
        break;
      }
      redials += 1;
      state = next.value.state;
      steps.push({
        action: { kind: "redial" },
        thought: persona.voice.onRedial,
        decision: null,
        record: next.value.record,
      });
      continue;
    }

    if (steps.length >= opts.maxSteps) {
      outcome = "budget_exhausted";
      break;
    }

    let messages: readonly ChatMessage[] = buildDecisionMessages({
      persona,
      goal,
      history: steps,
      historyTurns: opts.historyTurns,
    });
    let decided: NormalizedAction | undefined;
    let callsThisTurn = 0;
    let llmFailed = false;
    for (let attempt = 0; attempt <= opts.maxDecisionRetries; attempt++) {
      const reply = await llm.complete({
        messages,
        temperature: opts.temperature,
        maxTokens: opts.maxTokens,
      });
      callsThisTurn += 1;
      if (!reply.ok) {
        llmFailed = true;
        error = reply.error;
        break;
      }
      const normalized = normalizeAction(reply.value.text, limits);
      if (normalized.ok) {
        decided = normalized.value;
        break;
      }
      const excerpt = firstCodePoints(reply.value.text, 500);
      failures.push({
        afterStepIndex: steps.length - 1,
        error: normalized.error,
        rawExcerpt: excerpt,
      });
      messages = [
        ...messages,
        { role: "assistant", content: excerpt },
        buildRepairMessage(normalized.error),
      ];
    }
    llmCalls += callsThisTurn;
    if (llmFailed) {
      outcome = "llm_error";
      break;
    }
    if (decided === undefined) {
      outcome = "decision_failed";
      break;
    }
    const action = decided.action;
    if (action.kind === "hang_up") {
      outcome = "hung_up";
      finalThought = action.thought;
      break;
    }

    const next = await sendInput(state, action.input, gateway);
    if (!next.ok) {
      outcome = "phone_rejected";
      error = next.error;
      break;
    }
    state = next.value.state;
    steps.push({
      action: { kind: "input", input: action.input },
      thought: action.thought,
      decision: { llmCalls: callsThisTurn, repairs: decided.repairs },
      record: next.value.record,
    });
  }

  const finalOutcome: VisitOutcome = outcome ?? "failed";
  const trace: VisitTrace = {
    personaId: persona.id,
    goal,
    seed: phoneConfig.seed,
    serviceCode: phoneConfig.serviceCode,
    phoneNumber: phoneConfig.phoneNumber,
    steps,
    outcome: finalOutcome,
    goalReached: finalOutcome === "goal_reached",
    redials,
    llmCalls,
    finalThought,
    decisionFailures: failures,
    ...(error !== undefined && (finalOutcome === "llm_error" || finalOutcome === "phone_rejected")
      ? { error }
      : {}),
  };
  return ok(trace);
}