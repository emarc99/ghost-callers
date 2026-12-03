import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import fc from "fast-check";
import type { VisitTrace } from "@ghost-callers/callers";
import type { RunReport } from "@ghost-callers/report";
import { EVIDENCE_KINDS } from "@ghost-callers/evidence";
import type { EvidenceKind } from "@ghost-callers/evidence";
import { PLANTED_BUGS } from "@ghost-callers/haunted-bank/engine";
import { UI_CONFIG } from "../config.js";
import type { PlayerEvent } from "../replay/player.js";
import type { RunFacts } from "../runs/stats.js";
import type { PbtProperty, PbtResults } from "../runs/validate.js";

// Shared fast-check generators for apps/web tests. Test-only: never imported by runtime source.
// Later tasks extend this file.

/** Four caller ids, so a list of facts often repeats a caller and `callers` differs from `runs`. */
export const PERSONA_IDS = ["mama-ngozi", "musa", "chidi", "tolu"] as const;

/** Two service codes, so "serviceCode comes from the mode's first run by key" is actually exercised. */
export const SERVICE_CODES = ["*919#", "*737#"] as const;

const NOT_DOUBLE_CHARGE: readonly EvidenceKind[] = EVIDENCE_KINDS.filter((kind) => kind !== "double_charge");

/**
 * One run's facts, consistent with what `runFacts` derives from a real report:
 * - every kind named by a haunting was measured, so `measuredKinds` is a superset of them;
 * - `doubleCharges` equals the number of `double_charge` entries in `measuredKinds`;
 * - double charges exist only when the ledger was measured, so `doubleCharges > 0` implies
 *   `ledgerMeasured` (and a haunting names `double_charge` only when one was measured).
 */
export const runFactsArb: fc.Arbitrary<RunFacts> = fc
  .record({
    ledgerMeasured: fc.boolean(),
    doubleChargeSeed: fc.integer({ min: 0, max: 2 }),
  })
  .chain(({ ledgerMeasured, doubleChargeSeed }) => {
    const doubleCharges = ledgerMeasured ? doubleChargeSeed : 0;
    const hauntingPool = doubleCharges > 0 ? EVIDENCE_KINDS : NOT_DOUBLE_CHARGE;
    return fc.record({
      key: fc.uuid(),
      mode: fc.constantFrom("broken" as const, "fixed" as const),
      personaId: fc.constantFrom(...PERSONA_IDS),
      serviceCode: fc.constantFrom(...SERVICE_CODES),
      hauntingKinds: fc.array(
        fc.uniqueArray(fc.constantFrom(...hauntingPool), { minLength: 1, maxLength: 2 }),
        { minLength: 0, maxLength: 6 },
      ),
      extraKinds: fc.array(fc.constantFrom(...NOT_DOUBLE_CHARGE), { maxLength: 4 }),
      doubleCharges: fc.constant(doubleCharges),
      ledgerMeasured: fc.constant(ledgerMeasured),
      transferAttempted: fc.boolean(),
      goalReached: fc.boolean(),
      inconclusive: fc.boolean(),
    });
  })
  .map(({ extraKinds, ...fields }): RunFacts => {
    const namedByHauntings = [...new Set(fields.hauntingKinds.flat())].filter(
      (kind) => kind !== "double_charge",
    );
    const doubleChargeItems = Array.from({ length: fields.doubleCharges }, () => "double_charge");
    return { ...fields, measuredKinds: [...namedByHauntings, ...extraKinds, ...doubleChargeItems] };
  });

/** What the recorded results say about one planted kind. */
type KindRecord = "failed" | "passed" | "not_caught_by_pbt" | "absent";

const KIND_RECORDS: readonly KindRecord[] = ["failed", "passed", "not_caught_by_pbt", "absent"];

/**
 * The recorded fast-check results, or `null` for a missing file. Over the planted kinds, each kind
 * independently gets a property that failed on the broken bank, a property that passed there, a
 * `notCaughtByPbt` entry, or nothing at all. At most one property per kind, as in the real file.
 * Property numbers count up from 1 in kind order.
 */
export const pbtResultsArb: fc.Arbitrary<PbtResults | null> = fc.option(
  fc
    .record({
      records: fc.array(fc.constantFrom(...KIND_RECORDS), {
        minLength: PLANTED_BUGS.length,
        maxLength: PLANTED_BUGS.length,
      }),
      seed: fc.integer({ min: 0, max: 2 ** 31 - 1 }),
      numRuns: fc.integer({ min: 1, max: 1000 }),
    })
    .map(({ records, seed, numRuns }): PbtResults => {
      const properties: PbtProperty[] = [];
      const notCaughtByPbt: string[] = [];
      PLANTED_BUGS.forEach((bug, index) => {
        const record = records[index];
        if (record === "failed" || record === "passed") {
          properties.push({
            property: properties.length + 1,
            title: `Property for ${bug.kind}`,
            evidenceKind: bug.kind,
            fixed: "passed",
            broken: record,
          });
        } else if (record === "not_caught_by_pbt") {
          notCaughtByPbt.push(bug.kind);
        }
      });
      return { schemaVersion: 1, seed, numRuns, properties, notCaughtByPbt };
    }),
  { nil: null, freq: 5 },
);

const ALPHANUMERIC = [..."abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"];

/** A word of 1 to 40 letters and digits. Widths go up to 30, so some words are longer than the line. */
const wordArb: fc.Arbitrary<string> = fc
  .array(fc.constantFrom(...ALPHANUMERIC), { minLength: 1, maxLength: 40 })
  .map((chars) => chars.join(""));

/** One or more words joined by 1 to 3 spaces each. A source line may be empty. */
const sourceLineArb: fc.Arbitrary<string> = fc
  .array(fc.record({ gap: fc.integer({ min: 1, max: 3 }), word: wordArb }), {
    minLength: 0,
    maxLength: 8,
  })
  .map((parts) => parts.map(({ gap, word }, i) => (i === 0 ? word : " ".repeat(gap) + word)).join(""));

/** A screen text and an LCD geometry to wrap it to. */
export interface LcdCase {
  readonly text: string;
  readonly charsPerLine: number;
  readonly linesPerPage: number;
}

/**
 * Screen text (source lines joined by `\n`, each made of words joined by 1 to 3 spaces) with a line
 * width of 1 to 30 and a page height of 1 to 10.
 */
export const lcdTextArb: fc.Arbitrary<LcdCase> = fc.record({
  text: fc.array(sourceLineArb, { minLength: 1, maxLength: 6 }).map((lines) => lines.join("\n")),
  charsPerLine: fc.integer({ min: 1, max: 30 }),
  linesPerPage: fc.integer({ min: 1, max: 10 }),
});

/** A replay player script: the first timeline length and the events that follow. */
export interface PlayerScript {
  readonly length: number;
  readonly events: readonly PlayerEvent[];
}

const playerEventArb: fc.Arbitrary<PlayerEvent> = fc.oneof(
  fc.integer({ min: 0, max: 40 }).map((length): PlayerEvent => ({ type: "load", length })),
  fc.constant<PlayerEvent>({ type: "play" }),
  fc.constant<PlayerEvent>({ type: "pause" }),
  fc.constant<PlayerEvent>({ type: "step" }),
  fc.constant<PlayerEvent>({ type: "tick" }),
  fc.constantFrom(...UI_CONFIG.replay.speeds).map((speed): PlayerEvent => ({ type: "speed", speed })),
);

/**
 * A timeline length of 0 to 40 and up to 60 player events: `load` with lengths 0 to 40, `play`,
 * `pause`, `step`, `tick` and `speed` with any speed from `UI_CONFIG.replay.speeds`.
 */
export const playerScriptArb: fc.Arbitrary<PlayerScript> = fc.record({
  length: fc.integer({ min: 0, max: 40 }),
  events: fc.array(playerEventArb, { minLength: 0, maxLength: 60 }),
});

const BROKEN_FIXTURE_PATH = fileURLToPath(new URL("../runs/fixtures/broken-mama-ngozi.json", import.meta.url));

/** How many insertion points `pinRunArb` draws. Each run-derived string takes the next one, wrapping. */
const PIN_SPLICE_POINTS = 200;

const PIN_DIGIT_ARB = fc.integer({ min: 0, max: 9 });

/**
 * The broken fixture with a random 4-digit synthetic PIN fact `p`: the PIN step's input is `p`, and
 * `p` is inserted as a standalone digit run (a space on each side, so no digit touches it) at a random
 * position in every screen text, thought, input (except the PIN step's), the final thought, Complaint
 * text, Evidence_Item summary and Whisper reason. The run ends `hung_up` so the final thought is shown.
 * The raw PIN is therefore present in every string the UI must mask.
 */
export const pinRunArb: fc.Arbitrary<RunReport> = fc
  .record({
    digits: fc.array(PIN_DIGIT_ARB, { minLength: 4, maxLength: 4 }),
    points: fc.array(fc.nat({ max: 10_000 }), { minLength: PIN_SPLICE_POINTS, maxLength: PIN_SPLICE_POINTS }),
  })
  .map(({ digits, points }): RunReport => {
    const base = JSON.parse(readFileSync(BROKEN_FIXTURE_PATH, "utf8")) as RunReport;
    const pin = digits.join("");
    const originalPin = base.trace.goal.facts["pin"];
    let next = 0;
    const splice = (text: string): string => {
      const point = points[next++ % points.length] ?? 0;
      const at = point % (text.length + 1);
      return `${text.slice(0, at)} ${pin} ${text.slice(at)}`;
    };

    const steps = base.trace.steps.map((step) => {
      const isPinStep = step.action.kind === "input" && step.action.input === originalPin;
      const input = step.action.kind === "input" ? (isPinStep ? pin : splice(step.action.input)) : null;
      return {
        ...step,
        action: step.action.kind === "input" && input !== null ? { ...step.action, input } : step.action,
        thought: step.thought === null ? null : splice(step.thought),
        record: {
          ...step.record,
          input: input ?? step.record.input,
          screenText: splice(step.record.screenText),
        },
      };
    });

    const spliceEvidence = <T extends { readonly summary: string }>(item: T): T => ({
      ...item,
      summary: splice(item.summary),
    });
    const verdicts = base.verdicts.map((verdict) =>
      verdict.verdict === "haunting"
        ? {
            ...verdict,
            complaint: { ...verdict.complaint, text: splice(verdict.complaint.text) },
            evidence: verdict.evidence.map(spliceEvidence),
          }
        : {
            ...verdict,
            complaint: { ...verdict.complaint, text: splice(verdict.complaint.text) },
            reason: splice(verdict.reason),
          },
    );

    const trace: VisitTrace = {
      ...base.trace,
      goal: { ...base.trace.goal, facts: { ...base.trace.goal.facts, pin } },
      steps,
      outcome: "hung_up",
      finalThought: splice("I don finish, I go hang up."),
    };
    return { ...base, trace, evidence: base.evidence.map(spliceEvidence), verdicts };
  });
