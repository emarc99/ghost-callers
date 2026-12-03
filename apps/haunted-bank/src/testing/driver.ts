// Test-only transfer driver. Reads `screenId`, not screen text, so the same
// driver works on both modes.

import { handleUssdStep } from "../engine/step.js";
import type { BankConfig, BankMode, LedgerState, ScreenId, StepInput, StepResult } from "../engine/types.js";
import type { TransferPlan } from "./arbitraries.js";

export const MAX_DRIVE_STEPS = 12;

export interface TraceStep {
  /** Inputs entered so far, including the one for this step. */
  readonly inputs: readonly string[];
  readonly input: StepInput;
  readonly result: StepResult;
}

export interface DriveOptions {
  readonly caller: string;
  readonly sessionId: string;
  readonly nowMs: number;
  readonly ledger: LedgerState;
}

export interface DriveResult {
  readonly trace: readonly TraceStep[];
  readonly ledger: LedgerState;
}

/** The key to press on a screen to move a transfer forward, or undefined. */
export function nextInput(screenId: ScreenId, plan: TransferPlan): string | undefined {
  switch (screenId) {
    case "main":
      return "2";
    case "select_bank":
    case "select_branch":
    case "account_type":
      return "1";
    case "recipient":
      return plan.recipient;
    case "amount":
      return String(plan.amount);
    case "confirm":
      return "1";
    case "pin":
      return plan.pin;
    default:
      return undefined;
  }
}

export function driveTransfer(
  mode: BankMode,
  config: BankConfig,
  plan: TransferPlan,
  options: DriveOptions,
): DriveResult {
  const trace: TraceStep[] = [];
  const inputs: string[] = [];
  let ledger = options.ledger;
  let screenId: ScreenId | undefined;

  for (let step = 0; step < MAX_DRIVE_STEPS; step += 1) {
    if (step > 0) {
      if (screenId === undefined) break;
      const key = nextInput(screenId, plan);
      if (key === undefined) break;
      inputs.push(key);
    }
    const input: StepInput = {
      mode,
      config,
      phoneNumber: options.caller,
      sessionId: options.sessionId,
      text: inputs.join("*"),
      nowMs: options.nowMs,
      ledger,
    };
    const result = handleUssdStep(input);
    trace.push({ inputs: [...inputs], input, result });
    ledger = result.ledger;
    if (result.reply.kind === "END") break;
    screenId = result.screenId;
  }
  return { trace, ledger };
}
