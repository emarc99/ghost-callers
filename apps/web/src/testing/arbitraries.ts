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
import { KNOWN_FIELD_NAMES } from "../runs/upload.js";
import type { PbtProperty, PbtResults } from "../runs/validate.js";
import { plantedPhone, plantedSecret } from "./planted.js";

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

// ---------------------------------------------------------------------------
// Upload_Parser generators (web-polish Properties 1 and 2).
//
// Planted values come only from `planted.ts`, which builds them from fragments at runtime, so this
// file holds no out-of-range number and no key-shaped string as a literal.

/** An in-range synthetic number, +2348000000001 to +2348000000099: a near miss the phone scan must let through. */
const syntheticPhoneArb: fc.Arbitrary<string> = fc
  .integer({ min: 1, max: 99 })
  .map((n) => "+234" + "80000000" + String(n).padStart(2, "0"));

/** One value to plant: `plantedPhone()`, `plantedSecret()` or an in-range synthetic number. */
const plantedValueArb: fc.Arbitrary<string> = fc.oneof(
  fc.constant(plantedPhone()),
  fc.constant(plantedSecret()),
  syntheticPhoneArb,
);

/**
 * A short random string with one planted value spliced in. Each side of the planted value gets a
 * space or nothing, so a letter or digit straight after a planted phone sometimes stops it matching
 * `UPLOAD_PHONE_PATTERN` (its trailing `\b` fails).
 */
const plantedStringArb: fc.Arbitrary<string> = fc
  .tuple(
    fc.string({ maxLength: 6 }),
    fc.constantFrom("", " "),
    plantedValueArb,
    fc.constantFrom("", " "),
    fc.string({ maxLength: 6 }),
  )
  .map((parts) => parts.join(""));

/** A string value: plain random text, or a string with a planted value spliced in. */
const jsonStringArb: fc.Arbitrary<string> = fc.oneof(fc.string({ maxLength: 8 }), plantedStringArb);

/**
 * An object key: a Known_Field_Name (kept verbatim in a Field_Path), a random string, or a string
 * with a planted value spliced in (both of the latter become `*` in a Field_Path).
 */
const jsonKeyArb: fc.Arbitrary<string> = fc.oneof(
  fc.constantFrom(...KNOWN_FIELD_NAMES),
  fc.string({ maxLength: 6 }),
  plantedStringArb,
);

/** A finite number. `-0` becomes `0`, because JSON has no negative zero. */
const jsonNumberArb: fc.Arbitrary<number> = fc.oneof(
  fc.integer(),
  fc.double({ noNaN: true, noDefaultInfinity: true }).map((n) => (Object.is(n, -0) ? 0 : n)),
);

type PlantedJsonTree = {
  value: unknown;
  leaf: unknown;
  array: unknown[];
  object: Record<string, unknown>;
};

const plantedJsonTree = fc.letrec<PlantedJsonTree>((tie) => ({
  value: fc.oneof(
    { maxDepth: 4, depthSize: "small", withCrossShrink: true },
    tie("leaf"),
    tie("array"),
    tie("object"),
  ),
  leaf: fc.oneof(
    { weight: 3, arbitrary: jsonStringArb },
    { weight: 1, arbitrary: jsonNumberArb },
    { weight: 1, arbitrary: fc.boolean() },
    { weight: 1, arbitrary: fc.constant(null) },
  ),
  array: fc.array(tie("value"), { maxLength: 4 }),
  object: fc.dictionary(jsonKeyArb, tie("value"), { maxKeys: 4, noNullPrototype: true }),
}));

/**
 * The planted JSON-value generator, shared by web-polish Property 1 (`parseRunFile`) and Property 2
 * (`scanForPhone`). It yields JSON-serialisable values (objects, arrays, strings, finite numbers,
 * booleans, null) nested up to 4 levels deep. `plantedPhone()`, `plantedSecret()` and in-range
 * synthetic numbers are spliced into random string values and random object keys, sometimes with a
 * letter or digit right after a phone so it no longer matches. Object keys mix Known_Field_Names,
 * random strings and planted strings, so a Field_Path can hold verbatim names, `*` and array indices.
 * Objects have the normal prototype, so `JSON.parse(JSON.stringify(value))` equals `value`.
 */
export const plantedJsonArb: fc.Arbitrary<unknown> = plantedJsonTree.value;

/**
 * A Run_Shaped object (it has `schemaVersion` and `trace` keys) whose fields are planted JSON, so
 * the Run_Validator almost always rejects it.
 */
const runShapedJsonArb: fc.Arbitrary<Record<string, unknown>> = fc
  .record({
    schemaVersion: fc.oneof(fc.constant(1), plantedJsonArb),
    trace: plantedJsonArb,
    rest: fc.dictionary(jsonKeyArb, plantedJsonArb, { maxKeys: 4, noNullPrototype: true }),
  })
  .map(({ schemaVersion, trace, rest }) => ({ ...rest, schemaVersion, trace }));

const BROKEN_FIXTURE_TEXT = readFileSync(BROKEN_FIXTURE_PATH, "utf8");

type JsonPath = readonly (string | number)[];
type JsonContainer = Record<string | number, unknown>;

const isJsonObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Every node below `root` with its path, parents before children, in document order. */
function nodesBelow(root: unknown, path: JsonPath = []): { readonly path: JsonPath; readonly node: unknown }[] {
  const children: [string | number, unknown][] = Array.isArray(root)
    ? root.map((item: unknown, i): [number, unknown] => [i, item])
    : isJsonObject(root)
      ? Object.entries(root)
      : [];
  return children.flatMap(([segment, node]) => {
    const childPath = [...path, segment];
    return [{ path: childPath, node }, ...nodesBelow(node, childPath)];
  });
}

const FIXTURE_NODES = nodesBelow(JSON.parse(BROKEN_FIXTURE_TEXT));
const FIXTURE_NODE_PATHS: readonly JsonPath[] = FIXTURE_NODES.map(({ path }) => path);
const FIXTURE_STRING_PATHS: readonly JsonPath[] = FIXTURE_NODES.filter(({ node }) => typeof node === "string").map(
  ({ path }) => path,
);
const FIXTURE_OBJECT_PATHS: readonly JsonPath[] = [
  [],
  ...FIXTURE_NODES.filter(({ node }) => isJsonObject(node)).map(({ path }) => path),
];

/** A fresh parse of the broken fixture with the node at `path` (the root for `[]`) replaced by `replace(node)`. */
function fixtureWithNode(path: JsonPath, replace: (node: unknown) => unknown): unknown {
  const root: unknown = JSON.parse(BROKEN_FIXTURE_TEXT);
  const last = path.at(-1);
  if (last === undefined) return replace(root);
  let parent = root as JsonContainer;
  for (const segment of path.slice(0, -1)) parent = parent[segment] as JsonContainer;
  parent[last] = replace(parent[last]);
  return root;
}

/**
 * The broken fixture with a planted value spliced, a space on each side, into one random string
 * value. Most strings are only type-checked, so a planted phone usually reaches the phone scan; a
 * string the Run_Validator checks by value (such as `persona.phoneNumber` or `target.mode`) fails
 * validation first.
 */
const fixtureStringSpliceArb: fc.Arbitrary<unknown> = fc
  .record({ slot: fc.constantFrom(...FIXTURE_STRING_PATHS), planted: plantedValueArb, at: fc.nat() })
  .map(({ slot, planted, at }) =>
    fixtureWithNode(slot, (node) => {
      const text = String(node);
      const i = at % (text.length + 1);
      return `${text.slice(0, i)} ${planted} ${text.slice(i)}`;
    }),
  );

/**
 * The broken fixture with one extra key (a planted string) holding a string value, inserted at a
 * random position in one random object. A string value keeps `trace.goal.facts` valid, and the
 * Run_Validator ignores unknown keys elsewhere, so the run still passes validation.
 */
const fixtureKeySpliceArb: fc.Arbitrary<unknown> = fc
  .record({
    slot: fc.constantFrom(...FIXTURE_OBJECT_PATHS),
    key: plantedStringArb,
    value: jsonStringArb,
    at: fc.nat(),
  })
  .map(({ slot, key, value, at }) =>
    fixtureWithNode(slot, (node) => {
      const entries = Object.entries(node as Record<string, unknown>);
      return Object.fromEntries(entries.toSpliced(at % (entries.length + 1), 0, [key, value]));
    }),
  );

/** The broken fixture with one random node replaced by a planted JSON value. Usually breaks a checked field. */
const fixtureNodeReplaceArb: fc.Arbitrary<unknown> = fc
  .record({ slot: fc.constantFrom(...FIXTURE_NODE_PATHS), value: plantedJsonArb })
  .map(({ slot, value }) => fixtureWithNode(slot, () => value));

const jsonText = (value: unknown): string => JSON.stringify(value);

/**
 * Text that is (almost always) not valid JSON and usually carries a planted value where a
 * `JSON.parse` error message would quote it: a bare planted string, an object left open, trailing
 * text after a JSON value, or a run file with a planted value cut short.
 */
const notJsonTextArb: fc.Arbitrary<string> = fc.oneof(
  plantedStringArb,
  plantedJsonArb.map((value) => `{${jsonText(value)}`),
  fc.tuple(plantedJsonArb, plantedStringArb).map(([value, tail]) => `${jsonText(value)} ${tail}`),
  fc.tuple(fixtureStringSpliceArb, fc.nat()).map(([run, cut]) => {
    const text = jsonText(run);
    return text.slice(0, cut % text.length);
  }),
);

/** File text for the Upload_Parser, weighted so every check gets to decide some cases. */
const uploadTextArb: fc.Arbitrary<string> = fc.oneof(
  { weight: 2, arbitrary: notJsonTextArb },
  { weight: 1, arbitrary: plantedJsonArb.map(jsonText) }, // valid JSON, almost never Run_Shaped
  { weight: 1, arbitrary: runShapedJsonArb.map(jsonText) }, // Run_Shaped, fails the Run_Validator
  { weight: 1, arbitrary: fixtureNodeReplaceArb.map(jsonText) }, // a committed run with one node replaced
  { weight: 2, arbitrary: fixtureStringSpliceArb.map(jsonText) }, // a planted value in a string value
  { weight: 1, arbitrary: fixtureKeySpliceArb.map(jsonText) }, // a planted value in an object key
  { weight: 1, arbitrary: fc.constant(BROKEN_FIXTURE_TEXT) }, // the committed run, unmodified
);

/** What the Upload_Adapter hands the Upload_Parser: the file text and the file size in bytes. */
export interface UploadFileCase {
  readonly text: string;
  readonly size: number;
}

const MAX_UPLOAD_BYTES = UI_CONFIG.upload.maxBytes;

const byteLength = (text: string): number => new TextEncoder().encode(text).byteLength;

/**
 * Upload_Parser inputs for web-polish Property 1, mixed so every Upload_Reason occurs: non-JSON text
 * (often holding a planted value), planted JSON that is not a run, Run_Shaped values that fail the
 * Run_Validator, the committed broken fixture with a node replaced or a planted value spliced into a
 * string value or an object key, and the unmodified fixture. About 1 case in 10 has a size above
 * `UI_CONFIG.upload.maxBytes`. The rest use the text's real byte size or any size from 0 up to and
 * including the limit, since the parser trusts the size it is given.
 */
export const uploadFileArb: fc.Arbitrary<UploadFileCase> = fc.oneof(
  {
    weight: 1,
    arbitrary: fc.record({
      text: uploadTextArb,
      size: fc.integer({ min: MAX_UPLOAD_BYTES + 1, max: 8 * MAX_UPLOAD_BYTES }),
    }),
  },
  {
    weight: 9,
    arbitrary: fc
      .record({
        text: uploadTextArb,
        size: fc.option(fc.integer({ min: 0, max: MAX_UPLOAD_BYTES }), { nil: undefined, freq: 2 }),
      })
      .map(({ text, size }): UploadFileCase => ({ text, size: size ?? byteLength(text) })),
  },
);
