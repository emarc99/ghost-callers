// Test-only fast-check arbitraries for the haunted-bank property suite.
// Never exported from index.ts and never imported by src/engine or src/server.

import fc from "fast-check";

export interface TransferPlan {
  readonly recipient: string; // payee account number
  readonly amount: number; // whole naira
  readonly pin: string; // 4 digits
}

export type Script =
  | { readonly kind: "walk"; readonly caller: string; readonly inputs: readonly string[] }
  | { readonly kind: "raw"; readonly caller: string; readonly text: string }
  | {
      readonly kind: "transfer";
      readonly caller: string;
      readonly plan: TransferPlan;
      /** Extra repeats of the same transfer, each in a new session. */
      readonly repeats: number;
      /** Gap in ms before each repeat; length equals `repeats`. */
      readonly gapsMs: readonly number[];
    };

/** Largest gap per repeat; 3 repeats stay below the default 600000 ms window. */
export const MAX_GAP_MS = 100_000;

const PAYEE_ACCOUNTS = ["0000000001", "0000000002", "0000000003"] as const;

export const arbPayeeAccount: fc.Arbitrary<string> = fc.constantFrom(...PAYEE_ACCOUNTS);

export const arbAmount: fc.Arbitrary<number> = fc.integer({ min: 1, max: 25000 });

export const arbPin: fc.Arbitrary<string> = fc
  .array(fc.integer({ min: 0, max: 9 }), { minLength: 4, maxLength: 4 })
  .map((digits) => digits.join(""));

export const arbPinPair: fc.Arbitrary<readonly [string, string]> = fc
  .tuple(arbPin, arbPin)
  .filter(([a, b]) => a !== b);

/** A synthetic MSISDN from +2348000000001 to +2348000000099. */
export const arbCaller: fc.Arbitrary<string> = fc
  .integer({ min: 1, max: 99 })
  .map((n) => `+23480000000${String(n).padStart(2, "0")}`);

export const arbPlan: fc.Arbitrary<TransferPlan> = fc.record({
  recipient: arbPayeeAccount,
  amount: arbAmount,
  pin: arbPin,
});

/** One input a caller might press or type. Never empty, never contains `*`. */
export const arbWalkInput: fc.Arbitrary<string> = fc.oneof(
  fc.constantFrom("0", "1", "2", "3", "00", "9"),
  arbPayeeAccount,
  arbAmount.map(String),
  arbPin,
  fc.constantFrom("abc", "5k", "-1", "1.5", " "),
  fc.string({ minLength: 1, maxLength: 200 }).filter((s) => !s.includes("*")),
);

/** Raw `text` including empty strings, extra `*` and arbitrary characters. */
export const arbRawText: fc.Arbitrary<string> = fc.oneof(
  fc.constant(""),
  fc.string({ maxLength: 100 }),
  fc.constantFrom("*", "**", "1*", "*1", "1**2"),
);

export const arbScript: fc.Arbitrary<Script> = fc.oneof(
  fc.record({
    kind: fc.constant("walk" as const),
    caller: arbCaller,
    inputs: fc.array(arbWalkInput, { maxLength: 12 }),
  }),
  fc.record({
    kind: fc.constant("raw" as const),
    caller: arbCaller,
    text: arbRawText,
  }),
  fc
    .record({
      caller: arbCaller,
      plan: arbPlan,
      repeats: fc.integer({ min: 0, max: 3 }),
    })
    .chain((base) =>
      fc
        .array(fc.integer({ min: 0, max: MAX_GAP_MS }), {
          minLength: base.repeats,
          maxLength: base.repeats,
        })
        .map(
          (gapsMs): Script => ({ kind: "transfer", ...base, gapsMs }),
        ),
    ),
);
