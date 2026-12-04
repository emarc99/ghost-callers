// Shared fast-check generators for the ci-haunting property tests (scripts/haunt-summary.properties.test.mjs).
// Test-only: scripts/haunt-summary.mjs never imports this file, and only the property tests do.
//
// Pure fast-check arbitraries and pure helpers: no network, no LLM, no filesystem, no clock, no .env.
// Every value is synthetic. Phone numbers come from the synthetic range +2348000000001 to +2348000000099,
// accounts are zero-padded dummies, and PINs are made-up 4-digit strings. Only fast-check 4 APIs are used.
// It cannot import @ghost-callers/evidence or other workspace packages (the repo root declares only
// @ghost-callers/report), so the ten evidence kinds are listed here.
//
// What the generators guarantee, so the properties can state their claims exactly:
//
// - A generated run report has the shape of the CLI's `--out` file and survives a JSON round trip. The three
//   fields the script reads (`outcome`, `verdicts`, `trace`) are always valid. The fields it must not print
//   (`persona`, `phoneConfig`, `target`, `ledgerDebits`, `evidence`, `draft`, `ending`) are present and carry
//   synthetic content, including raw complaint text that mentions the PIN.
// - Every haunting-shaped verdict is a real one for `formatBugReceiptMarkdown`: it has a complaint, a
//   non-empty evidence list anchored on an existing trace step, and `verdict: "haunting"`. Every verdict in a
//   report has its position in the verdict list as its complaint id (`C1`, `C2`, ...) and its complaint text
//   starts with `<id>: `, so a test can tell receipts and whispers apart and check their order. Evidence ids
//   (`E1`, `E2`, ...) are unique within a report.
// - Free text (screens, summaries, complaints) is built from a small vocabulary of plain words, numbers of at
//   most three digits, and PIN mentions. It never contains `#`, a backtick, `>` or a digit run longer than three,
//   other than the PIN. So `/^## /m` matches exactly one line per receipt, and the text cannot contain
//   `Bug receipt unavailable`, `No proven hauntings.` or the receipt sign-off by accident.
// - A PIN is 4 digits and its first digit is 1, 5, 6, 7 or 9. The receipt prints the phone number, the seed,
//   the persona id, the service code and the elapsed time unmasked, and masks the PIN only where it is a
//   standalone digit run. A PIN that starts with 0, 2, 3, 4 or 8 can be a substring of the synthetic phone
//   number, so it is not generated. Everything else the receipt prints is short (seeds below 1000, elapsed
//   times below 1000 s) or starts with 0 (accounts), so the PIN never shows up by accident.
// - `outcomeArb` never contains a digit, because the script prints `outcome` verbatim by design.
//   `validExitCodeArb` (0 to 255) is at most three digits for the same reason. `wideExitCodeArb` can contain a
//   PIN as a substring, so use it for the header property and not for the PIN property.
// - `malformedExitCodeArb` and `malformedModeArb` never produce a string that starts with `--`, so putting a
//   value after its flag with `buildArgv` can never turn it into the next flag.

import fc from "fast-check";

/** Run parameters for `fc.assert(fc.property(...), propertyParams)`: 100 runs is the minimum for this spec. */
export const propertyParams = { numRuns: 100 };

/** The ten evidence kinds, in the order of packages/evidence/src/kinds.ts. */
export const EVIDENCE_KINDS = [
  "over_length",
  "slow_reply",
  "session_timeout",
  "deep_menu",
  "no_way_back",
  "input_kills_session",
  "unclear_confirmation",
  "pin_exposed",
  "double_charge",
  "goal_not_completed",
];

/** Run report fields the script must never print. `plantSentinel` accepts exactly these names. */
export const UNREAD_REPORT_FIELDS = ["persona", "phoneConfig", "target", "ledgerDebits", "evidence", "draft", "ending"];

const ARRAY_REPORT_FIELDS = new Set(["ledgerDebits", "evidence"]);
const PERSONAS = {
  "mama-ngozi": { name: "Mama Ngozi", role: "Trader who runs a stall in a busy market" },
  musa: { name: "Musa", role: "Driver who redials when the line drops" },
  chidi: { name: "Chidi", role: "Partially sighted user who needs large text" },
};
const PERSONA_IDS = Object.keys(PERSONAS);
const UNMEASURABLE_KINDS = ["confusing wording", "tone", "layout taste"];
const WORDS = [
  "Welcome", "Send", "money", "Check", "balance", "Buy", "airtime", "Enter", "your", "amount", "account",
  "number", "Confirm", "Cancel", "Back", "Menu", "Thank", "you", "Reply", "with", "option", "Please", "wait",
  "Transfer", "Bank", "Exit", "message", "screen", "long", "short",
];
const DEFAULT_PIN = "1234";
const DEFAULT_ACCOUNT = "0000000001";
const DEFAULT_PHONE = "+23480000000" + "01";
const PIN_SLOT = "<<pin>>";
const ACCOUNT_SLOT = "<<account>>";

const isRecord = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
const toArbitrary = (valueOrArbitrary) => (typeof valueOrArbitrary === "string" ? fc.constant(valueOrArbitrary) : valueOrArbitrary);
const isNotJson = (text) => {
  try {
    JSON.parse(text);
    return false;
  } catch {
    return true;
  }
};

// ---------------------------------------------------------------------------
// Synthetic scalars
// ---------------------------------------------------------------------------

/** A synthetic 4-digit PIN. See the header for why the first digit is limited. */
export const pinArb = fc
  .tuple(fc.constantFrom("1", "5", "6", "7", "9"), fc.integer({ min: 0, max: 999 }))
  .map(([first, rest]) => first + String(rest).padStart(3, "0"));

/** A phone number from the synthetic range +2348000000001 to +2348000000099, in E.164 form. */
export const msisdnArb = fc.integer({ min: 1, max: 99 }).map((n) => "+23480000000" + String(n).padStart(2, "0"));

/** A single-line outcome string with no digit, like `dropped` or `goal_reached`, or a free string without digits. */
export const outcomeArb = fc.oneof(
  { weight: 3, arbitrary: fc.constantFrom("goal_reached", "dropped", "gave_up", "ran_out_of_steps", "session_timeout") },
  {
    weight: 2,
    arbitrary: fc.string({
      unit: fc.constantFrom(..."abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ _-.,:'()"),
      maxLength: 30,
    }),
  },
  { weight: 1, arbitrary: fc.constant("") },
);

/** A sentinel string for planting into fields the script must not print. */
export const sentinelArb = fc.uuid().map((uuid) => `sentinel-${uuid}`);

// ---------------------------------------------------------------------------
// Valid arguments
// ---------------------------------------------------------------------------

/** A valid `--mode` value. */
export const validModeArb = fc.constantFrom("broken", "fixed");

/** A valid `--exit-code` value as the shell passes it, a string of 1 to 3 digits (0 to 255). */
export const validExitCodeArb = fc.integer({ min: 0, max: 255 }).map(String);

/** A valid `--exit-code` value over the whole non-negative 31-bit range. It can contain a PIN as a substring. */
export const wideExitCodeArb = fc.integer({ min: 0, max: 2147483647 }).map(String);

// ---------------------------------------------------------------------------
// Malformed arguments
// ---------------------------------------------------------------------------

const MALFORMED_EXIT_CODES = [
  "", " ", "-1", "+3", "3.0", "1e3", "0x10", "abc", "NaN", "Infinity", " 3", "3 ", "3\n", "1,000", "3a", "a3",
  "\u0663", // Arabic-Indic digit three: not an ASCII digit
  "\uFF13", // fullwidth digit three: not an ASCII digit
];

/** A `--exit-code` value that is absent (`undefined`) or not a string of ASCII digits. */
export const malformedExitCodeArb = fc.oneof(
  { weight: 1, arbitrary: fc.constant(undefined) },
  { weight: 3, arbitrary: fc.constantFrom(...MALFORMED_EXIT_CODES) },
  {
    weight: 3,
    arbitrary: fc.string({ maxLength: 12 }).filter((text) => !/^[0-9]+$/.test(text) && !text.startsWith("--")),
  },
);

const MALFORMED_MODES = ["", " ", "Broken", "FIXED", " broken", "fixed ", "broken\n", "both", "unknown", "mode", "0"];

/** A `--mode` value that is absent (`undefined`) or neither `broken` nor `fixed`. */
export const malformedModeArb = fc.oneof(
  { weight: 1, arbitrary: fc.constant(undefined) },
  { weight: 3, arbitrary: fc.constantFrom(...MALFORMED_MODES) },
  {
    weight: 3,
    arbitrary: fc
      .string({ maxLength: 12 })
      .filter((text) => text !== "broken" && text !== "fixed" && !text.startsWith("--")),
  },
);

/**
 * The argv for one run of the script. A value of `undefined` leaves its flag out, so the script sees an absent
 * argument. Not a generator, but here so that every property builds the argument list the same way.
 * @param {{ reportPath?: string, mode?: string, exitCode?: string }} args
 * @returns {string[]}
 */
export function buildArgv({ reportPath, mode, exitCode }) {
  const argv = [];
  if (reportPath !== undefined) argv.push("--report", reportPath);
  if (mode !== undefined) argv.push("--mode", mode);
  if (exitCode !== undefined) argv.push("--exit-code", exitCode);
  return argv;
}

// ---------------------------------------------------------------------------
// Text templates
// ---------------------------------------------------------------------------

// Text is generated as a template with a slot where the PIN goes, and filled in when the report is assembled.
// That keeps every generator a plain `.map` (no `.chain`), so shrinking stays simple.

const wordArb = fc.constantFrom(...WORDS);
const shortNumberArb = fc.integer({ min: 0, max: 999 }).map(String);
const pinMentionArb = fc.constantFrom(PIN_SLOT, `PIN ${PIN_SLOT}`, `(${PIN_SLOT})`, `pin:${PIN_SLOT}.`, `pin=${PIN_SLOT}`);
const segmentArb = fc.oneof(
  { weight: 6, arbitrary: wordArb },
  { weight: 2, arbitrary: shortNumberArb },
  { weight: 2, arbitrary: pinMentionArb },
);
const lineTemplateArb = fc.array(segmentArb, { minLength: 1, maxLength: 6 }).map((segments) => segments.join(" "));
const textTemplateArb = fc.array(lineTemplateArb, { minLength: 1, maxLength: 3 }).map((lines) => lines.join("\n"));
const inputTemplateArb = fc.oneof(
  { weight: 4, arbitrary: fc.constantFrom("1", "2", "0", "9", "00") },
  { weight: 1, arbitrary: fc.constant(ACCOUNT_SLOT) },
  { weight: 2, arbitrary: fc.constant(PIN_SLOT) },
);

const fill = (template, { pin, account }) => template.replaceAll(PIN_SLOT, pin).replaceAll(ACCOUNT_SLOT, account);

// ---------------------------------------------------------------------------
// Trace
// ---------------------------------------------------------------------------

const traceSpecArb = fc.record({
  personaId: fc.constantFrom(...PERSONA_IDS),
  seed: fc.integer({ min: 0, max: 999 }),
  phoneNumber: msisdnArb,
  accountSuffix: fc.integer({ min: 1, max: 99 }),
  outcome: fc.constantFrom("ended", "dropped", "gave_up"),
  steps: fc.array(
    fc.record({
      screen: textTemplateArb,
      input: inputTemplateArb,
      redial: fc.constantFrom(false, false, false, true),
      deltaMs: fc.integer({ min: 0, max: 30000 }),
      replyKind: fc.constantFrom("CON", "CON", "END"),
    }),
    { minLength: 2, maxLength: 8 },
  ),
});

function buildTrace(spec, pin) {
  const account = "00000000" + String(spec.accountSuffix).padStart(2, "0");
  const ctx = { pin, account };
  let sessionNo = 0;
  let elapsedMs = 0;
  const steps = spec.steps.map((step, index) => {
    const kind = index === 0 ? "dial" : step.redial ? "redial" : "input";
    if (kind === "redial") {
      sessionNo += 1;
      elapsedMs = step.deltaMs;
    } else {
      elapsedMs += step.deltaMs;
    }
    const input = kind === "input" ? fill(step.input, ctx) : "";
    return {
      action: kind === "input" ? { kind, input } : { kind },
      thought: null,
      decision: null,
      record: {
        stepIndex: index,
        sessionId: `sid-${spec.seed}-${sessionNo}`,
        input,
        screenText: fill(step.screen, ctx),
        replyKind: step.replyKind,
        elapsedSessionMs: elapsedMs,
        status: step.replyKind === "CON" ? "open" : "ended",
      },
    };
  });
  return {
    personaId: spec.personaId,
    goal: {
      id: "send-5000",
      instruction: `Send NGN 5,000 to ADA OKAFOR, account ${account}.`,
      facts: { recipientAccount: account, recipientName: "ADA OKAFOR", amount: "5000", pin },
      successText: "Sent NGN 5,000",
    },
    seed: spec.seed,
    serviceCode: "*919#",
    phoneNumber: spec.phoneNumber,
    steps,
    outcome: spec.outcome,
    goalReached: false,
    redials: sessionNo,
    llmCalls: steps.length,
    finalThought: null,
    decisionFailures: [],
  };
}

/**
 * A visit trace with 2 to 8 steps and `goal.facts.pin` set to the given PIN.
 * @param {string | import("fast-check").Arbitrary<string>} [pin]  A fixed PIN or an arbitrary of PINs. Default: `pinArb`.
 */
export function traceArb(pin = pinArb) {
  return fc.tuple(toArbitrary(pin), traceSpecArb).map(([value, spec]) => buildTrace(spec, value));
}

// ---------------------------------------------------------------------------
// Verdicts
// ---------------------------------------------------------------------------

const evidenceSpecArb = fc.record({
  kind: fc.constantFrom(...EVIDENCE_KINDS),
  stepRaw: fc.nat(1000),
  summary: lineTemplateArb,
  debitAmounts: fc.array(fc.constantFrom(500, 1000, 5000, 50000), { minLength: 1, maxLength: 3 }),
});
const hauntingSpecArb = fc.record({
  type: fc.constant("haunting"),
  text: textTemplateArb,
  evidence: fc.array(evidenceSpecArb, { minLength: 1, maxLength: 3 }),
});
const whisperSpecArb = fc.record({
  type: fc.constant("whisper"),
  text: textTemplateArb,
  variant: fc.integer({ min: 1, max: 4 }),
  n: fc.integer({ min: 1, max: 40 }),
});
function kindFields(item, anchor, ctx) {
  switch (item.kind) {
    case "over_length":
      return { length: 242, limit: 182, encoding: "gsm7" };
    case "slow_reply":
      return { serverMs: 11000 };
    case "session_timeout":
      return { elapsedSessionMs: 180000 };
    case "deep_menu":
      return { depth: 6, tolerance: 4 };
    case "input_kills_session":
      return { previousStepIndex: Math.max(0, anchor.stepIndex - 1) };
    case "unclear_confirmation":
      return { amountShown: false, recipientShown: true };
    case "double_charge":
      return {
        debits: item.debitAmounts.map((amountNaira, i) => ({
          id: `D${i + 1}`,
          phoneNumber: ctx.phoneNumber,
          recipientAccount: ctx.account,
          amountNaira,
          sessionId: anchor.sessionId,
        })),
      };
    case "goal_not_completed":
      return { outcome: "gave_up" };
    default:
      return {};
  }
}

/** A haunting as the guard builds it (complaint, rule 5, matching evidence), anchored with `ctx.anchor`. */
function buildHaunting(spec, position, firstEvidenceNo, ctx) {
  const id = `C${position}`;
  const evidence = spec.evidence.map((item, i) => {
    const anchor = ctx.anchor(item.stepRaw);
    return {
      id: `E${firstEvidenceNo + i}`,
      stepIndex: anchor.stepIndex,
      sessionId: anchor.sessionId,
      kind: item.kind,
      ...kindFields(item, anchor, ctx),
      summary: fill(item.summary, ctx),
    };
  });
  const complaint = {
    id,
    text: `${id}: ${fill(spec.text, ctx)}`,
    kind: evidence[0].kind,
    cites: evidence.map((item) => item.id),
  };
  return { complaint, verdict: "haunting", rule: 5, evidence };
}

/** A whisper with a reason in the guard's wording for rules 1 to 4. The reason is not checked against any evidence. */
function buildWhisper(spec, position, ctx) {
  const id = `C${position}`;
  const text = `${id}: ${fill(spec.text, ctx)}`;
  const absentId = `E${100 + spec.n}`;
  const claimed = EVIDENCE_KINDS[spec.n % EVIDENCE_KINDS.length];
  const other = EVIDENCE_KINDS[(spec.n + 1) % EVIDENCE_KINDS.length];
  const unmeasurable = UNMEASURABLE_KINDS[spec.n % UNMEASURABLE_KINDS.length];
  switch (spec.variant) {
    case 1:
      return { complaint: { id, text, kind: claimed, cites: [] }, verdict: "whisper", rule: 1, reason: "cites no measurement" };
    case 2:
      return {
        complaint: { id, text, kind: claimed, cites: [absentId] },
        verdict: "whisper",
        rule: 2,
        reason: `cites ${absentId}, which was never measured`,
      };
    case 3:
      return {
        complaint: { id, text, kind: unmeasurable, cites: [] },
        verdict: "whisper",
        rule: 3,
        reason: `'${unmeasurable}' isn't measurable`,
      };
    default:
      return {
        complaint: { id, text, kind: claimed, cites: [absentId] },
        verdict: "whisper",
        rule: 4,
        reason: `cites ${absentId} (${other}), which doesn't show ${claimed}`,
      };
  }
}

/** Verdicts in list order. A verdict's position (1-based) is its complaint id; evidence ids count up across hauntings. */
function buildVerdicts(specs, ctx) {
  let nextEvidenceNo = 1;
  return specs.map((spec, index) => {
    if (spec.type === "whisper") return buildWhisper(spec, index + 1, ctx);
    const haunting = buildHaunting(spec, index + 1, nextEvidenceNo, ctx);
    nextEvidenceNo += haunting.evidence.length;
    return haunting;
  });
}

function standaloneContext(pin, stepCount) {
  return {
    pin,
    account: DEFAULT_ACCOUNT,
    phoneNumber: DEFAULT_PHONE,
    anchor: (stepRaw) => ({ stepIndex: stepRaw % stepCount, sessionId: "sid-1-0" }),
  };
}

/**
 * One haunting-shaped verdict (`verdict: "haunting"`, rule 5, complaint `C1`, evidence `E1`...), anchored on a
 * step index below `stepCount`. Its text can mention `pin`.
 * @param {{ pin?: string, stepCount?: number }} [options]  Defaults: PIN `1234` (synthetic), 4 steps.
 */
export function hauntingVerdictArb({ pin = DEFAULT_PIN, stepCount = 4 } = {}) {
  return hauntingSpecArb.map((spec) => buildHaunting(spec, 1, 1, standaloneContext(pin, stepCount)));
}

/**
 * One whisper-shaped verdict (`verdict: "whisper"`, rule 1 to 4, a reason, complaint `C1`). A whisper has no
 * evidence list. Its text can mention `pin`.
 * @param {{ pin?: string }} [options]  Default PIN: `1234` (synthetic).
 */
export function whisperVerdictArb({ pin = DEFAULT_PIN } = {}) {
  return whisperSpecArb.map((spec) => buildWhisper(spec, 1, standaloneContext(pin, 1)));
}

/**
 * Verdict objects tagged `haunting` that make the real `formatBugReceiptMarkdown` throw (no `evidence`, no
 * `complaint`, or an evidence list of non-objects), for the "receipt unavailable" path.
 */
export const unformattableHauntingArb = fc.nat(4).map((variant) => {
  switch (variant) {
    case 0:
      return { verdict: "haunting" };
    case 1:
      return { verdict: "haunting", evidence: null };
    case 2:
      return { verdict: "haunting", evidence: [] };
    case 3:
      return { verdict: "haunting", evidence: ["E1"], complaint: null };
    default:
      return { verdict: "haunting", complaint: { id: "C1", text: "C1: no evidence", kind: null, cites: [] } };
  }
});

// ---------------------------------------------------------------------------
// Run report
// ---------------------------------------------------------------------------

/**
 * Hauntings and whispers in one list, in random order. The counts are built, not filtered: `minHauntings` is
 * always met, and the whole list has between `minHauntings` and `maxHauntings + maxWhispers` entries.
 */
function verdictSpecsArbitrary(minHauntings, maxHauntings, maxWhispers) {
  return fc
    .tuple(
      fc.array(hauntingSpecArb, { minLength: minHauntings, maxLength: Math.max(minHauntings, maxHauntings) }),
      fc.array(whisperSpecArb, { maxLength: maxWhispers }),
      fc.array(fc.nat(1000), { minLength: Math.max(minHauntings, maxHauntings) + maxWhispers, maxLength: Math.max(minHauntings, maxHauntings) + maxWhispers }),
    )
    .map(([hauntingSpecs, whisperSpecs, keys]) =>
      [...hauntingSpecs, ...whisperSpecs]
        .map((spec, index) => ({ spec, key: keys[index] ?? 0 }))
        .sort((a, b) => a.key - b.key)
        .map((entry) => entry.spec),
    );
}

/**
 * A valid run report, in the shape of the CLI's `--out` file: `outcome` (a string), `verdicts` (a mix of
 * haunting and whisper verdicts in list order) and `trace` (with `goal.facts.pin`), plus the fields the script
 * must not print. Plain JSON data.
 * @param {{ pin?: string | import("fast-check").Arbitrary<string>, minHauntings?: number, maxHauntings?: number, maxWhispers?: number }} [options]
 *   `pin`: a fixed PIN or an arbitrary of PINs (default `pinArb`). `minHauntings`: at least this many haunting
 *   verdicts (default 0). `maxHauntings` (default 4) and `maxWhispers` (default 4) bound the two kinds.
 */
export function runReportArb({ pin = pinArb, minHauntings = 0, maxHauntings = 4, maxWhispers = 4 } = {}) {
  const verdictSpecsArb = verdictSpecsArbitrary(minHauntings, maxHauntings, maxWhispers);
  const extrasArb = fc.record({
    mode: fc.constantFrom("broken", "fixed"),
    goalReached: fc.boolean(),
    ledgerDebits: fc.boolean().map((empty) => (empty ? [] : null)),
    exorcised: fc.boolean(),
  });
  return fc
    .tuple(toArbitrary(pin), traceSpecArb, verdictSpecsArb, outcomeArb, extrasArb)
    .map(([pinValue, traceSpec, verdictSpecs, outcome, extras]) => {
      const trace = buildTrace(traceSpec, pinValue);
      const ctx = {
        pin: pinValue,
        account: trace.goal.facts.recipientAccount,
        phoneNumber: trace.phoneNumber,
        anchor: (stepRaw) => {
          const step = trace.steps[stepRaw % trace.steps.length];
          return { stepIndex: step.record.stepIndex, sessionId: step.record.sessionId };
        },
      };
      const verdicts = buildVerdicts(verdictSpecs, ctx);
      const hauntings = verdicts.filter((verdict) => verdict.verdict === "haunting");
      const persona = PERSONAS[trace.personaId];
      return {
        schemaVersion: 1,
        persona: { schemaVersion: 1, id: trace.personaId, name: persona.name, role: persona.role, phoneNumber: trace.phoneNumber },
        phoneConfig: {
          seed: trace.seed,
          phoneNumber: trace.phoneNumber,
          serviceCode: trace.serviceCode,
          network: { name: "2G-Weak", networkCode: "GHOST-2GW", latencyMs: 1200, jitterMs: 500, dropProbability: 0.07 },
          human: { readingWpm: 120, keypressSeconds: 1.2 },
        },
        target: { serviceCode: trace.serviceCode, url: "http://127.0.0.1/ussd", mode: extras.mode },
        trace,
        ledgerDebits: extras.ledgerDebits,
        evidence: hauntings.flatMap((verdict) => verdict.evidence),
        draft: {
          personaId: trace.personaId,
          summary: "Synthetic summary of one visit.",
          complaints: verdicts.map((verdict) => verdict.complaint),
        },
        verdicts,
        hauntings: hauntings.length,
        whispers: verdicts.length - hauntings.length,
        goalReached: extras.goalReached,
        outcome,
        ending: extras.exorcised
          ? { kind: "exorcised", stamp: "EXORCISED", restLine: "Rest easy." }
          : { kind: "tombstone", epitaph: `Here lies ${persona.name}, who tried to send NGN 5,000.` },
      };
    });
}

/**
 * A copy of `report` with `sentinel` planted in one field the script must not print. Array fields (`evidence`,
 * `ledgerDebits`) gain an entry, object fields gain a `note` property.
 * @param {Record<string, unknown>} report
 * @param {string} field  One of `UNREAD_REPORT_FIELDS`.
 * @param {string} sentinel
 */
export function plantSentinel(report, field, sentinel) {
  const existing = report[field];
  const planted = ARRAY_REPORT_FIELDS.has(field)
    ? [...(Array.isArray(existing) ? existing : []), { note: sentinel }]
    : { ...(isRecord(existing) ? existing : {}), note: sentinel };
  return { ...report, [field]: planted };
}

// ---------------------------------------------------------------------------
// Malformed report content
// ---------------------------------------------------------------------------

const BAD_JSON_TEXTS = [
  "", " ", "\n", "{", "}", "[", "{\"outcome\":", "{'outcome':'x'}", "undefined", "NaN", "not json",
  "{\"outcome\":\"x\",}", "\u0000", "{\"outcome\":\"x\"}{\"outcome\":\"y\"}",
];

/** File content that is not valid JSON: fixed bad texts, random strings, and truncated valid reports. */
export const invalidJsonTextArb = fc.oneof(
  { weight: 2, arbitrary: fc.constantFrom(...BAD_JSON_TEXTS) },
  { weight: 2, arbitrary: fc.string({ maxLength: 40 }).filter(isNotJson) },
  {
    weight: 2,
    arbitrary: fc
      .tuple(runReportArb({ maxHauntings: 2, maxWhispers: 1 }), fc.nat(100000))
      .map(([report, cut]) => {
        const text = JSON.stringify(report);
        return text.slice(0, cut % text.length);
      })
      .filter(isNotJson),
  },
);

const WRONG_FIELD_VALUES = {
  outcome: [null, 0, 3, true, false, [], {}, ["dropped"], { outcome: "dropped" }],
  verdicts: [null, "haunting", 0, true, {}, { verdict: "haunting" }],
  trace: [null, "trace", 0, true, [], [{}]],
};
const NOT_A_REPORT_VALUES = [null, true, false, 0, 42, -1.5, "outcome", "", [], {}, [1, 2], ["outcome", "verdicts", "trace"]];

/** A JSON value that parses fine but lacks a string `outcome`, an array `verdicts` or an object `trace`. */
export const incompleteReportValueArb = fc.oneof(
  { weight: 1, arbitrary: fc.constantFrom(...NOT_A_REPORT_VALUES) },
  {
    weight: 3,
    arbitrary: fc
      .tuple(runReportArb({ maxHauntings: 2, maxWhispers: 1 }), fc.constantFrom("outcome", "verdicts", "trace"), fc.boolean(), fc.nat(100))
      .map(([report, field, remove, pick]) => {
        const broken = { ...report };
        if (remove) delete broken[field];
        else broken[field] = WRONG_FIELD_VALUES[field][pick % WRONG_FIELD_VALUES[field].length];
        return broken;
      }),
  },
);

/** File content that is valid JSON for a value from `incompleteReportValueArb`. */
export const incompleteReportJsonTextArb = incompleteReportValueArb.map((value) => JSON.stringify(value));

/**
 * File content the script must classify as an unreadable report: invalid JSON, or valid JSON missing a
 * required field. A missing file is not content, so the tests cover it by passing a path that does not exist.
 */
export const malformedReportContentArb = fc.oneof(invalidJsonTextArb, incompleteReportJsonTextArb);
