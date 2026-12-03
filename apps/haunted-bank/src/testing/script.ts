// Test-only script runner and counterexample summariser.

import { seedLedger } from "../engine/ledger.js";
import { handleUssdStep } from "../engine/step.js";
import type { BankConfig, BankMode, LedgerState, StepInput, StepResult } from "../engine/types.js";
import type { Script } from "./arbitraries.js";
import { driveTransfer } from "./driver.js";

export interface ScriptStep {
  readonly input: StepInput;
  readonly result: StepResult;
}

export interface ScriptRun {
  readonly steps: readonly ScriptStep[];
  readonly ledger: LedgerState;
}

export const SCRIPT_START_MS = 1_700_000_000_000;
export const MAX_SUMMARY_CHARS = 200;

/**
 * Runs a script against the engine from `seedLedger(config)`. Every repeat of
 * a transfer is a new session with a new `sessionId` and empty `text`.
 */
export function runScript(mode: BankMode, config: BankConfig, script: Script): ScriptRun {
  let ledger = seedLedger(config);
  const steps: ScriptStep[] = [];

  if (script.kind === "walk" || script.kind === "raw") {
    const inputs = script.kind === "walk" ? script.inputs : undefined;
    const texts =
      inputs === undefined
        ? [script.kind === "raw" ? script.text : ""]
        : ["", ...inputs.map((_, i) => inputs.slice(0, i + 1).join("*"))];
    for (const text of texts) {
      const input: StepInput = {
        mode,
        config,
        phoneNumber: script.caller,
        sessionId: "S1",
        text,
        nowMs: SCRIPT_START_MS,
        ledger,
      };
      const result = handleUssdStep(input);
      steps.push({ input, result });
      ledger = result.ledger;
    }
    return { steps, ledger };
  }

  let nowMs = SCRIPT_START_MS;
  for (let i = 0; i <= script.repeats; i += 1) {
    if (i > 0) nowMs += script.gapsMs[i - 1] ?? 0;
    const driven = driveTransfer(mode, config, script.plan, {
      caller: script.caller,
      sessionId: `S${i + 1}`,
      nowMs,
      ledger,
    });
    for (const t of driven.trace) steps.push({ input: t.input, result: t.result });
    ledger = driven.ledger;
  }
  return { steps, ledger };
}

/** One-line description of a script for the matrix artifact, at most 200 chars. */
export function summarizeScript(script: Script, note?: string): string {
  let base: string;
  if (script.kind === "walk") {
    base = `walk ${script.caller} ${JSON.stringify(script.inputs)}`;
  } else if (script.kind === "raw") {
    base = `raw ${script.caller} ${JSON.stringify(script.text)}`;
  } else {
    base =
      `transfer ${script.caller} to ${script.plan.recipient} NGN ${script.plan.amount}` +
      ` pin ${script.plan.pin} repeats ${script.repeats}`;
  }
  const full = note === undefined ? base : `${base}: ${note}`;
  return full.length <= MAX_SUMMARY_CHARS ? full : `${full.slice(0, MAX_SUMMARY_CHARS - 3)}...`;
}
