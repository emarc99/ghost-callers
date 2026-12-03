// Shared fast-check generators for the timing layer. Test-only: never exported
// from index.ts and never imported by runtime source.

import fc from "fast-check";
import type { HttpReply } from "@ghost-callers/protocol";
import type { PhoneConfig } from "../config.js";
import type { HumanProfile, LargeTextMode } from "../human.js";
import type { NetworkProfile } from "../network.js";
import type { ScriptStep, StubResponse } from "./stub-gateway.js";

/** A Seed: an integer from 0 to 4294967295, with both ends over-represented. */
export const arbSeed: fc.Arbitrary<number> = fc.oneof(
  fc.integer({ min: 0, max: 4294967295 }),
  fc.constantFrom(0, 1, 4294967295),
);

/** A Draw: a number in [0, 1). */
export const arbDraw: fc.Arbitrary<number> = fc.oneof(
  fc.double({ min: 0, max: 1, maxExcluded: true, noNaN: true, noDefaultInfinity: true }),
  fc.constantFrom(0, 0.5, 1 - Number.EPSILON / 2),
);

const arbDropProbability: fc.Arbitrary<number> = fc.oneof(
  fc.constantFrom(0, 1),
  fc.double({ min: 0, max: 1, noNaN: true, noDefaultInfinity: true }),
);

/** A NetworkProfile that passes `resolveNetworkProfile`; dropProbability 0 and 1 both occur. */
export const arbValidNetworkProfile: fc.Arbitrary<NetworkProfile> = fc.record({
  name: fc.string({ minLength: 1, maxLength: 12 }),
  networkCode: fc.string({ minLength: 1, maxLength: 12 }),
  latencyMs: fc.integer({ min: 0, max: 10000 }),
  jitterMs: fc.integer({ min: 0, max: 5000 }),
  dropProbability: arbDropProbability,
});

const arbLargeTextMode: fc.Arbitrary<LargeTextMode> = fc.record({
  charsPerLine: fc.integer({ min: 1, max: 40 }),
  linesPerPage: fc.integer({ min: 1, max: 10 }),
  scrollSeconds: fc.double({ min: 0, max: 10, noNaN: true, noDefaultInfinity: true }),
});

const arbBaseHuman = fc.record({
  readingWpm: fc.double({ min: 1, max: 600, noNaN: true, noDefaultInfinity: true }),
  keypressSeconds: fc.double({ min: 0, max: 5, noNaN: true, noDefaultInfinity: true }),
});

/** A HumanProfile that passes `resolveHumanProfile`, with and without largeTextMode. */
export const arbValidHumanProfile: fc.Arbitrary<HumanProfile> = fc.oneof(
  arbBaseHuman,
  fc.tuple(arbBaseHuman, arbLargeTextMode).map(
    ([base, largeTextMode]): HumanProfile => ({ ...base, largeTextMode }),
  ),
);

const arbWord: fc.Arbitrary<string> = fc.oneof(
  fc.stringMatching(/^[A-Za-z0-9,.']{1,10}$/),
  // long words that exceed typical charsPerLine values
  fc.stringMatching(/^[A-Za-z]{30,80}$/),
);

const arbLine: fc.Arbitrary<string> = fc
  .array(arbWord, { maxLength: 12 })
  .map((words) => words.join(" "));

/** Screen text: empty, single or multi-line, possibly with very long words. */
export const arbScreenText: fc.Arbitrary<string> = fc.oneof(
  fc.constant(""),
  fc.array(arbLine, { minLength: 1, maxLength: 8 }).map((lines) => lines.join("\n")),
);

/** A single keypress or typed entry: non-empty and never containing `*`. */
export const arbInput: fc.Arbitrary<string> = fc.stringMatching(/^[^*]{1,12}$/);

// ---- Session-level generators (task 4.2) ----

/** A phone number in the synthetic range +2348000000001 to +2348000000099. */
export const arbSyntheticPhoneNumber: fc.Arbitrary<string> = fc
  .integer({ min: 1, max: 99 })
  .map((n) => `+23480000000${String(n).padStart(2, "0")}`);

/**
 * A valid PhoneConfig. Drops are chosen by dropProbability 0 or 1 (never or
 * always). Pre-send expiry comes from a small sessionLifetimeMs or a slow
 * HumanProfile.
 */
export const arbPhoneConfig: fc.Arbitrary<PhoneConfig> = fc
  .record({
    seed: arbSeed,
    phoneNumber: arbSyntheticPhoneNumber,
    network: fc.tuple(arbValidNetworkProfile, fc.constantFrom(0, 1)).map(
      ([profile, dropProbability]): NetworkProfile => ({ ...profile, dropProbability }),
    ),
    human: fc.oneof(
      arbValidHumanProfile,
      fc.record({
        readingWpm: fc.double({ min: 1, max: 5, noNaN: true, noDefaultInfinity: true }),
        keypressSeconds: fc.double({ min: 1, max: 5, noNaN: true, noDefaultInfinity: true }),
      }),
    ),
    sessionLifetimeMs: fc.oneof(
      fc.constant(undefined),
      fc.integer({ min: 1, max: 3000 }),
      fc.integer({ min: 1, max: 600000 }),
    ),
  })
  .map(({ seed, phoneNumber, network, human, sessionLifetimeMs }): PhoneConfig => {
    const base = { seed, phoneNumber, serviceCode: "*919#", network, human };
    return sessionLifetimeMs === undefined
      ? base
      : { ...base, protocol: { sessionLifetimeMs } };
  });

const arbScreenBody: fc.Arbitrary<string> = fc.stringMatching(/^[A-Za-z0-9 ,.'\n]{1,60}$/);

const arbTextPlain: fc.Arbitrary<HttpReply> = fc.oneof(
  arbScreenBody.map((body): HttpReply => ({ status: 200, contentType: "text/plain", body: `CON ${body}` })),
  arbScreenBody.map((body): HttpReply => ({ status: 200, contentType: "text/plain", body: `END ${body}` })),
);

/** An HttpReply the validator rejects: 5xx, wrong content type or a bad prefix. */
const arbInvalidHttpReply: fc.Arbitrary<HttpReply> = fc.constantFrom<HttpReply>(
  { status: 500, contentType: "text/plain", body: "END oops" },
  { status: 200, contentType: "application/json", body: "CON hi" },
  { status: 200, contentType: "text/plain", body: "hello" },
  { status: 200, contentType: "text/plain", body: "" },
  { status: 200, contentType: null, body: "CON hi" },
);

/** A scripted answer: CON, END, an error, an invalid reply, or a very large serverMs. */
export const arbStubResponse: fc.Arbitrary<StubResponse> = fc.oneof(
  { weight: 4, arbitrary: fc.tuple(arbTextPlain, fc.integer({ min: 0, max: 2000 })).map(
    ([httpReply, serverMs]): StubResponse => ({ httpReply, serverMs }),
  ) },
  { weight: 1, arbitrary: fc.tuple(arbTextPlain, fc.integer({ min: 10001, max: 400000 })).map(
    ([httpReply, serverMs]): StubResponse => ({ httpReply, serverMs }),
  ) },
  { weight: 1, arbitrary: fc.tuple(arbInvalidHttpReply, fc.integer({ min: 0, max: 2000 })).map(
    ([httpReply, serverMs]): StubResponse => ({ httpReply, serverMs }),
  ) },
  { weight: 1, arbitrary: fc.constantFrom<StubResponse>(
    { code: "unreachable", message: "The request could not reach the callback URL." },
    { code: "timeout", message: "The request was not answered within the configured timeout." },
  ) },
);

const arbScriptStep: fc.Arbitrary<ScriptStep> = fc.oneof(
  { weight: 5, arbitrary: arbInput.map((input): ScriptStep => ({ kind: "sendInput", input })) },
  { weight: 1, arbitrary: fc.constant<ScriptStep>({ kind: "redial" }) },
);

export interface StubbedScript {
  readonly config: PhoneConfig;
  readonly steps: readonly ScriptStep[];
  /** One scripted response per step; unused ones are never consumed. */
  readonly responses: readonly StubResponse[];
}

/** A config, a script that starts with a dial, and one stubbed response per step. */
export const arbStubbedScript: fc.Arbitrary<StubbedScript> = fc
  .tuple(arbPhoneConfig, fc.array(arbScriptStep, { maxLength: 12 }))
  .chain(([config, rest]) => {
    const steps: readonly ScriptStep[] = [{ kind: "dial" }, ...rest];
    return fc
      .array(arbStubResponse, { minLength: steps.length, maxLength: steps.length })
      .map((responses): StubbedScript => ({ config, steps, responses }));
  });
