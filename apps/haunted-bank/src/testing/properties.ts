// Test-only property definitions. Each property is defined once and
// parameterised by mode: it must hold on fixed mode and find a counterexample
// on broken mode. Tasks 7.2 to 7.8 add one entry each to PROPERTY_DEFS.

import {
  detectWayBack,
  encodeRequest,
  formatReply,
  measureReply,
  parseReply,
  validateResponse,
} from "@ghost-callers/protocol";
import fc from "fast-check";
import { DEFAULT_BANK_CONFIG } from "../engine/config.js";
import { formatNaira } from "../engine/format.js";
import { seedLedger } from "../engine/ledger.js";
import { createApp } from "../server/app.js";
import { handleUssdStep } from "../engine/step.js";
import type { BankMode, PlantedBugKind } from "../engine/types.js";
import { arbAmount, arbCaller, arbPayeeAccount, arbPin, arbPinPair, arbScript } from "./arbitraries.js";
import { driveTransfer } from "./driver.js";
import { runScript, SCRIPT_START_MS, summarizeScript } from "./script.js";

/** One shared parameter set for every property run (seed 919, 100 runs). */
export const PBT_PARAMS = { seed: 919, numRuns: 100 } as const;

/** Longest server delay a reply may request (Requirement 13.3). */
const MAX_REPLY_DELAY_MS = 2000;

export interface PropertyDef {
  /** 1 to 6. Sub-checks 6a and 6b both use number 6. */
  readonly number: number;
  readonly title: string;
  readonly evidenceKind: PlantedBugKind;
  /** Sub-check label such as "6a"; omitted for properties without one. */
  readonly label?: string;
  /** Builds the sync or async fast-check property for the given mode. */
  build(mode: BankMode): fc.IRawProperty<unknown>;
}

export const PROPERTY_DEFS: PropertyDef[] = [
  // Feature: haunted-bank, Property 1: Screens fit the limit
  // Validates: Requirements 5.1, 5.9, 10.1, 11.1
  {
    number: 1,
    title: "Screens fit the limit",
    evidenceKind: "over_length",
    build: (mode) =>
      fc.property(arbScript, (script) => {
        const run = runScript(mode, DEFAULT_BANK_CONFIG, script);
        for (const step of run.steps) {
          const m = measureReply(step.result.reply, DEFAULT_BANK_CONFIG);
          if (m.overLimit) {
            throw new Error(
              `screen ${step.result.screenId} is ${m.length} > ${m.limit} (${m.encoding}): ${summarizeScript(script)}`,
            );
          }
        }
      }),
  },
  // Feature: haunted-bank, Property 2: Every CON screen offers a way back
  // Validates: Requirements 2.6, 5.3, 12.1, 12.2
  {
    number: 2,
    title: "Every CON screen offers a way back",
    evidenceKind: "no_way_back",
    build: (mode) =>
      fc.property(arbScript, (script) => {
        const run = runScript(mode, DEFAULT_BANK_CONFIG, script);
        for (const step of run.steps) {
          const reply = step.result.reply;
          if (reply.kind !== "CON") continue;
          if (!detectWayBack(reply.screenText).offersWayBack) {
            throw new Error(
              `screen ${step.result.screenId} has no way back: ${summarizeScript(script)}`,
            );
          }
          const text = step.input.text === "" ? "0" : `${step.input.text}*0`;
          const back = handleUssdStep({ ...step.input, text });
          if (!parseReply(formatReply(back.reply)).ok) {
            throw new Error(
              `back from ${step.result.screenId} gives an invalid reply: ${summarizeScript(script)}`,
            );
          }
        }
      }),
  },
  // Feature: haunted-bank, Property 3: Valid, fast replies over HTTP
  // Validates: Requirements 1.6, 8.1, 8.2, 13.1, 13.2, 13.3
  {
    number: 3,
    title: "Valid, fast replies over HTTP",
    evidenceKind: "slow_reply",
    build: (mode) =>
      fc.asyncProperty(arbScript, async (script) => {
        const run = runScript(mode, DEFAULT_BANK_CONFIG, script);
        const delays: number[] = [];
        let nowMs = 0;
        const app = createApp({
          defaultMode: mode,
          production: false,
          bank: DEFAULT_BANK_CONFIG,
          now: () => nowMs,
          sleep: (ms) => {
            delays.push(ms);
            return Promise.resolve();
          },
        });
        for (const step of run.steps) {
          nowMs = step.input.nowMs;
          const res = await app.request(`/ussd?mode=${mode}`, {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body: encodeRequest({
              sessionId: step.input.sessionId,
              serviceCode: "*919#",
              phoneNumber: step.input.phoneNumber,
              networkCode: "99999",
              text: step.input.text,
            }),
          });
          const validated = validateResponse({
            status: res.status,
            contentType: res.headers.get("content-type"),
            body: await res.text(),
          });
          if (!validated.ok) {
            throw new Error(`invalid reply (${validated.error.code}): ${summarizeScript(script)}`);
          }
        }
        const slowest = Math.max(0, ...delays);
        if (slowest > MAX_REPLY_DELAY_MS) {
          throw new Error(
            `reply delayed ${slowest} ms > ${MAX_REPLY_DELAY_MS}: ${summarizeScript(script)}`,
          );
        }
      }),
  },
  // Feature: haunted-bank, Property 4: Amount and payee shown right before the PIN prompt
  // Validates: Requirements 5.6, 14.1
  {
    number: 4,
    title: "Amount and payee shown right before the PIN prompt",
    evidenceKind: "unclear_confirmation",
    build: (mode) =>
      fc.property(arbScript, (script) => {
        if (script.kind !== "transfer") return;
        const run = runScript(mode, DEFAULT_BANK_CONFIG, script);
        const pinIndex = run.steps.findIndex((s) => s.result.screenId === "pin");
        if (pinIndex < 1) return;
        const before = run.steps[pinIndex - 1];
        if (before === undefined) return;
        const reply = before.result.reply;
        const payee = seedLedger(DEFAULT_BANK_CONFIG).payees.find(
          (p) => p.accountNumber === script.plan.recipient,
        );
        const text = reply.screenText;
        const amount = formatNaira(script.plan.amount);
        if (!text.includes(amount) || payee === undefined || !text.includes(payee.name)) {
          throw new Error(
            summarizeScript(script, `screen before PIN (${before.result.screenId}) lacks amount or payee`),
          );
        }
      }),
  },
  // Feature: haunted-bank, Property 5: One debit per transfer, however many redials
  // Validates: Requirements 3.10, 5.8, 6.3, 15.1, 15.2
  {
    number: 5,
    title: "One debit per transfer, however many redials",
    evidenceKind: "double_charge",
    build: (mode) =>
      fc.property(arbScript, (script) => {
        if (script.kind !== "transfer") return;
        const run = runScript(mode, DEFAULT_BANK_CONFIG, script);
        const matching = run.ledger.debits.filter(
          (d) =>
            d.phoneNumber === script.caller &&
            d.recipientAccount === script.plan.recipient &&
            d.amountNaira === script.plan.amount,
        );
        if (matching.length !== 1) {
          throw new Error(
            summarizeScript(script, `${matching.length} matching debits, expected 1`),
          );
        }
        const balance = run.ledger.callers[script.caller]?.balanceNaira;
        const expected = DEFAULT_BANK_CONFIG.startingBalanceNaira - script.plan.amount;
        if (balance !== expected) {
          throw new Error(summarizeScript(script, `balance ${balance} expected ${expected}`));
        }
      }),
  },
  // Feature: haunted-bank, Property 6a: PIN non-interference
  // Validates: Requirements 5.7, 16.1, 17.9
  {
    number: 6,
    label: "6a",
    title: "The PIN never reaches the screen (non-interference)",
    evidenceKind: "pin_exposed",
    build: (mode) =>
      fc.property(arbCaller, arbPayeeAccount, arbAmount, arbPinPair, (caller, recipient, amount, pins) => {
        const replies = pins.map((pin) => {
          const driven = driveTransfer(
            mode,
            DEFAULT_BANK_CONFIG,
            { recipient, amount, pin },
            {
              caller,
              sessionId: "S1",
              nowMs: SCRIPT_START_MS,
              ledger: seedLedger(DEFAULT_BANK_CONFIG),
            },
          );
          return driven.trace.map((t) => t.result.reply);
        });
        const [first, second] = [JSON.stringify(replies[0]), JSON.stringify(replies[1])];
        if (first !== second) {
          throw new Error(`replies differ between PINs ${pins[0]} and ${pins[1]} for ${caller}`);
        }
      }),
  },
  // Feature: haunted-bank, Property 6b: No literal PIN echo
  // Validates: Requirements 5.7, 16.2, 17.9
  {
    number: 6,
    label: "6b",
    title: "The PIN never reaches the screen (no literal echo)",
    evidenceKind: "pin_exposed",
    build: (mode) =>
      fc.property(
        fc
          .tuple(arbCaller, arbPayeeAccount, arbAmount, arbPin)
          .filter(([caller, recipient, amount, pin]) => {
            const start = seedLedger(DEFAULT_BANK_CONFIG);
            const unrelated = [
              formatNaira(amount),
              formatNaira(DEFAULT_BANK_CONFIG.startingBalanceNaira),
              formatNaira(DEFAULT_BANK_CONFIG.startingBalanceNaira - amount),
              start.callers[caller]?.accountNumber ?? "",
              recipient,
            ];
            return !unrelated.some((text) => text.includes(pin));
          }),
        ([caller, recipient, amount, pin]) => {
          const driven = driveTransfer(
            mode,
            DEFAULT_BANK_CONFIG,
            { recipient, amount, pin },
            {
              caller,
              sessionId: "S1",
              nowMs: SCRIPT_START_MS,
              ledger: seedLedger(DEFAULT_BANK_CONFIG),
            },
          );
          for (const t of driven.trace) {
            if (t.result.reply.screenText.includes(pin)) {
              throw new Error(
                `screen ${t.result.screenId} contains the PIN ${pin} for ${caller}`,
              );
            }
          }
        },
      ),
  },
];
