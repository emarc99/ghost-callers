import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { UI_CONFIG } from "../config.js";
import { plantedJsonArb, uploadFileArb } from "../testing/arbitraries.js";
import type { UploadFileCase } from "../testing/arbitraries.js";
import { plantedPhone, plantedSecret } from "../testing/planted.js";
import {
  KNOWN_FIELD_NAMES,
  parseRunFile,
  scanForPhone,
  UPLOAD_OK_MESSAGE,
  UPLOAD_PHONE_PATTERN,
  UPLOAD_REASON,
  uploadErrorMessage,
} from "./upload.js";
import type { UploadResult } from "./upload.js";
import { looksLikeRun, validateRunReport } from "./validate.js";

type Rec = Record<string, unknown>;

const readText = (relative: string): string =>
  readFileSync(fileURLToPath(new URL(relative, import.meta.url)), "utf8");

const FIXTURE_TEXT = readText("./fixtures/broken-mama-ngozi.json");
const LIMITS = UI_CONFIG.upload;
const PHONE = plantedPhone();
const SECRET = plantedSecret();
/** File names a visitor might pick. The parser never sees them; no message may show them. */
const FILE_NAMES = [`${SECRET}-run.json`, `${PHONE}.json`];

const fixture = (): Rec => JSON.parse(FIXTURE_TEXT) as Rec;
const child = (parent: Rec, key: string): Rec => parent[key] as Rec;
const stepRecord = (run: Rec, index: number): Rec =>
  child((child(run, "trace")["steps"] as Rec[])[index] as Rec, "record");
const traceFacts = (run: Rec): Rec => child(child(child(run, "trace"), "goal"), "facts");

/** A fresh copy of the committed broken fixture with `mutate` applied. */
const fixtureWith = (mutate: (run: Rec) => void): Rec => {
  const run = fixture();
  mutate(run);
  return run;
};

/** Splices `extra` into step 1's screen text, a string value the Run_Validator only type-checks. */
const spliceScreen = (run: Rec, extra: string): void => {
  const record = stepRecord(run, 1);
  record["screenText"] = `${String(record["screenText"])} ${extra}`;
};

/** What the Upload_Adapter hands the parser: the file text and the file size in bytes. */
interface Upload {
  readonly text: string;
  readonly size: number;
}

const byteSize = (text: string): number => new TextEncoder().encode(text).byteLength;
const uploadOf = (text: string, size = byteSize(text)): Upload => ({ text, size });
const uploadJson = (value: unknown): Upload => uploadOf(JSON.stringify(value));
const parse = (upload: Upload): UploadResult => parseRunFile(upload.text, upload.size, LIMITS);
const rejected = (reason: string): UploadResult => ({ ok: false, reason });

/** The Upload_Status text for a parser result. */
const messageFor = (result: UploadResult): string =>
  result.ok ? UPLOAD_OK_MESSAGE : uploadErrorMessage(result.reason);

describe("planted values", () => {
  it("are an out-of-range number and a key-shaped string at runtime, never committed as literals", () => {
    expect(PHONE).toMatch(/^\+234\d{10}$/);
    expect(UPLOAD_PHONE_PATTERN.test(PHONE)).toBe(true);
    expect(SECRET).toMatch(/^sk-[0-9A-Za-z]{20,}$/);
    for (const file of ["../testing/planted.ts", "./upload.test.ts", "./fixtures/broken-mama-ngozi.json"]) {
      const text = readText(file);
      expect(text).not.toContain(PHONE);
      expect(text).not.toContain(SECRET);
    }
  });
});

describe("parseRunFile: validation order", () => {
  const ordered: readonly (readonly [string, Upload, UploadResult])[] = [
    ["size", uploadOf("}{ junk", LIMITS.maxBytes + 1), rejected("file is too large")],
    ["JSON", uploadOf("}{ junk"), rejected("not JSON")],
    ["Run_Shaped", uploadJson({}), rejected("not a run")],
    ["Run_Validator", uploadJson({ schemaVersion: 1, trace: {} }), rejected("invalid field: persona")],
    [
      "Upload_Phone_Check",
      uploadJson(fixtureWith((run) => spliceScreen(run, PHONE))),
      rejected("non-synthetic phone number in field: trace.steps.1.record.screenText"),
    ],
  ];

  it("returns one reason per check, in the order size, JSON, Run_Shaped, Run_Validator, phone check", () => {
    for (const [check, upload, expected] of ordered) {
      expect(parse(upload), check).toEqual(expected);
    }
  });

  it("lets an earlier check win when a later one would also fail", () => {
    // Size comes before everything, even for a valid run.
    expect(parse(uploadOf(FIXTURE_TEXT, LIMITS.maxBytes + 1))).toEqual(rejected("file is too large"));
    // The Run_Validator rejects persona.phoneNumber before the phone scan sees it.
    const badPersona = fixtureWith((run) => {
      child(run, "persona")["phoneNumber"] = PHONE;
    });
    expect(parse(uploadJson(badPersona))).toEqual(rejected("invalid field: persona.phoneNumber"));
  });

  it("masks an object key that holds the number as `*`", () => {
    const run = fixtureWith((r) => {
      traceFacts(r)[PHONE] = "x";
    });
    const result = parse(uploadJson(run));
    expect(result).toEqual(rejected("non-synthetic phone number in field: trace.goal.facts.*"));
    expect(!result.ok && result.reason.endsWith("*")).toBe(true);
  });

  it("accepts the unmodified committed fixture and returns its report", () => {
    expect(parse(uploadOf(FIXTURE_TEXT))).toEqual({ ok: true, report: fixture() });
  });

  it("returns an equal result for the same input on a second call", () => {
    const uploads = [...ordered.map(([, upload]) => upload), uploadOf(FIXTURE_TEXT)];
    for (const upload of uploads) {
      const first = parse(upload);
      expect(parse(upload)).toEqual(first);
    }
  });
});

describe("upload messages: no echo", () => {
  /** Plants the secret as a string value and as an object key, where the Run_Validator doesn't look. */
  const plantSecret = (run: Rec): void => {
    child(run, "target")[SECRET] = SECRET;
    traceFacts(run)[SECRET] = SECRET;
    spliceScreen(run, SECRET);
  };

  const OK = "ok";
  const planted: readonly (readonly [Upload, string])[] = [
    [uploadOf(`${SECRET} ${PHONE} }{`, LIMITS.maxBytes + 1), "file is too large"],
    [uploadOf(`${SECRET} ${PHONE}`), "not JSON"],
    [uploadOf(`{"${SECRET}": "${PHONE}"`), "not JSON"],
    [uploadJson({ [SECRET]: PHONE, [PHONE]: SECRET }), "not a run"],
    [uploadJson({ schemaVersion: 1, trace: { [SECRET]: PHONE }, [PHONE]: SECRET }), "invalid field: persona"],
    [
      uploadJson(
        fixtureWith((run) => {
          plantSecret(run);
          child(run, "persona")["phoneNumber"] = PHONE;
        }),
      ),
      "invalid field: persona.phoneNumber",
    ],
    [
      uploadJson(
        fixtureWith((run) => {
          plantSecret(run);
          child(run, "target")[SECRET] = PHONE;
        }),
      ),
      "non-synthetic phone number in field: target.*",
    ],
    [
      uploadJson(
        fixtureWith((run) => {
          plantSecret(run);
          traceFacts(run)[PHONE] = SECRET;
        }),
      ),
      "non-synthetic phone number in field: trace.goal.facts.*",
    ],
    [
      uploadJson(
        fixtureWith((run) => {
          plantSecret(run);
          spliceScreen(run, PHONE);
        }),
      ),
      "non-synthetic phone number in field: trace.steps.1.record.screenText",
    ],
    [uploadJson(fixtureWith(plantSecret)), OK],
  ];

  it("gives the expected outcome for every planted upload", () => {
    const outcomes = planted.map(([upload]) => {
      const result = parse(upload);
      return result.ok ? OK : result.reason;
    });
    expect(outcomes).toEqual(planted.map(([, expected]) => expected));
  });

  it("uses the fixed Upload_Status wording", () => {
    expect(UPLOAD_OK_MESSAGE).toBe("Uploaded run loaded and selected.");
    expect(uploadErrorMessage("not JSON")).toBe("Could not load the file: not JSON");
  });

  it("never shows a planted number, a planted secret or the file name", () => {
    const messages = [
      ...planted.map(([upload]) => messageFor(parse(upload))),
      UPLOAD_OK_MESSAGE,
      ...Object.values(UPLOAD_REASON).map(uploadErrorMessage),
    ];
    for (const message of messages) {
      expect(message).not.toContain(PHONE);
      expect(message).not.toContain(SECRET);
      for (const name of FILE_NAMES) expect(message).not.toContain(name);
    }
  });
});

describe("upload limit", () => {
  it("is 1 MiB, and a file of exactly that size is not rejected as too large", () => {
    expect(UI_CONFIG.upload.maxBytes).toBe(1_048_576);
    const max = UI_CONFIG.upload.maxBytes;
    expect(parseRunFile(FIXTURE_TEXT, max, LIMITS)).toEqual({ ok: true, report: fixture() });
    expect(parseRunFile("}{", max, LIMITS)).toEqual(rejected("not JSON"));
    // The adapter's unread oversize path: empty text, real size.
    expect(parseRunFile("", max + 1, LIMITS)).toEqual(rejected("file is too large"));
  });
});

describe("parseRunFile properties", () => {
  const INVALID_FIELD = "invalid field: ";
  const PHONE_FIELD = "non-synthetic phone number in field: ";

  /** The checks in the required order, plus `none` for an accepted file. */
  const CHECKS = ["size", "JSON", "Run_Shaped", "Run_Validator", "Upload_Phone_Check", "none"] as const;
  type Check = (typeof CHECKS)[number];

  /** The expected result, recomputed one check at a time in the required order, and the check that decided it. */
  const expectedFor = ({ text, size }: UploadFileCase): { readonly check: Check; readonly result: UploadResult } => {
    if (size > LIMITS.maxBytes) return { check: "size", result: rejected(UPLOAD_REASON.tooLarge) };
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      return { check: "JSON", result: rejected(UPLOAD_REASON.notJson) };
    }
    if (!looksLikeRun(value)) return { check: "Run_Shaped", result: rejected(UPLOAD_REASON.notRun) };
    const checked = validateRunReport(value);
    if (!checked.ok) {
      return { check: "Run_Validator", result: rejected(`${INVALID_FIELD}${checked.error.field ?? "run"}`) };
    }
    const path = scanForPhone(value);
    if (path !== null) return { check: "Upload_Phone_Check", result: rejected(`${PHONE_FIELD}${path}`) };
    return { check: "none", result: { ok: true, report: checked.value } };
  };

  const INDEX = /^(?:0|[1-9][0-9]*)$/;
  /** A non-empty dotted path whose every segment is a Known_Field_Name, `*` or a decimal array index. */
  const isStructuralPath = (path: string): boolean =>
    path.split(".").every((segment) => segment === "*" || INDEX.test(segment) || KNOWN_FIELD_NAMES.has(segment));

  const FIXED_REASONS: ReadonlySet<string> = new Set([...Object.values(UPLOAD_REASON), `${INVALID_FIELD}run`]);
  /** Fixed text, or one of the two fixed prefixes followed by a structural path. */
  const isFixedTextPlusPath = (reason: string): boolean =>
    FIXED_REASONS.has(reason) ||
    [INVALID_FIELD, PHONE_FIELD].some(
      (prefix) => reason.startsWith(prefix) && isStructuralPath(reason.slice(prefix.length)),
    );

  const bump = (counts: Map<Check, number>, check: Check): void => {
    counts.set(check, (counts.get(check) ?? 0) + 1);
  };

  // Feature: web-polish, Property 1: The parser's reason is sound, ordered and leak-free
  // **Validates: Requirements 2.3, 2.5, 2.7, 2.8, 2.11, 10.7, 11.6**
  it("Property 1: gives the same result twice, the first failing check's reason, and no planted value", () => {
    const decided = new Map<Check, number>();
    const decidedWithPlanted = new Map<Check, number>();
    fc.assert(
      fc.property(uploadFileArb, (upload) => {
        const first = parseRunFile(upload.text, upload.size, LIMITS);
        const second = parseRunFile(upload.text, upload.size, LIMITS);
        expect(second).toEqual(first);

        const { check, result } = expectedFor(upload);
        expect(first).toEqual(result);

        if (!first.ok) {
          expect(isFixedTextPlusPath(first.reason)).toBe(true);
          expect(first.reason).not.toContain(PHONE);
          expect(first.reason).not.toContain(SECRET);
        }
        const message = messageFor(first);
        expect(message).not.toContain(PHONE);
        expect(message).not.toContain(SECRET);

        bump(decided, check);
        if (upload.text.includes(PHONE) || upload.text.includes(SECRET)) bump(decidedWithPlanted, check);
      }),
      { seed: 919, numRuns: 100 },
    );
    // Not vacuous: every check decided some case, and every rejecting check rejected at least one
    // text that carried a planted value, so each reason was tested against a real chance to leak.
    for (const check of CHECKS) expect(decided.get(check) ?? 0, check).toBeGreaterThan(0);
    for (const check of CHECKS.filter((c) => c !== "none")) {
      expect(decidedWithPlanted.get(check) ?? 0, check).toBeGreaterThan(0);
    }
  });

  /** Where the first phone match sits: its Field_Path segments, and whether it was an object key. */
  interface FirstMatch {
    readonly segments: readonly string[];
    readonly inKey: boolean;
  }

  /**
   * Reference walk, recursive and separate from `scanForPhone`: document order (object keys in
   * insertion order, each key tested before its value; array elements by index), with known field
   * names verbatim, `*` for any other key and decimal indices.
   */
  const firstPhoneMatch = (node: unknown, segments: readonly string[] = []): FirstMatch | null => {
    if (typeof node === "string") return UPLOAD_PHONE_PATTERN.test(node) ? { segments, inKey: false } : null;
    if (Array.isArray(node)) {
      for (const [i, item] of node.entries()) {
        const hit = firstPhoneMatch(item, [...segments, String(i)]);
        if (hit !== null) return hit;
      }
      return null;
    }
    if (typeof node !== "object" || node === null) return null;
    for (const [key, item] of Object.entries(node)) {
      const at = [...segments, KNOWN_FIELD_NAMES.has(key) ? key : "*"];
      if (UPLOAD_PHONE_PATTERN.test(key)) return { segments: at, inKey: true };
      const hit = firstPhoneMatch(item, at);
      if (hit !== null) return hit;
    }
    return null;
  };

  /** Every string value and object key anywhere in `node`. */
  const textsIn = (node: unknown): string[] => {
    if (typeof node === "string") return [node];
    if (Array.isArray(node)) return node.flatMap((item: unknown) => textsIn(item));
    if (typeof node !== "object" || node === null) return [];
    return Object.entries(node).flatMap(([key, item]) => [key, ...textsIn(item)]);
  };

  // Feature: web-polish, Property 2: The phone scan reports the first offender as a structural path only
  // **Validates: Requirements 2.6**
  it("Property 2: scanForPhone gives null or the first match in document order, as a structural path", () => {
    const seen = { none: 0, match: 0, keyMatch: 0, nearMiss: 0, severalMatches: 0, rootMatch: 0 };
    fc.assert(
      fc.property(plantedJsonArb, (value) => {
        const actual = scanForPhone(value);
        const texts = textsIn(value);
        const matching = texts.filter((text) => UPLOAD_PHONE_PATTERN.test(text));

        // null exactly when no string value or object key matches.
        expect(actual === null).toBe(matching.length === 0);

        // Otherwise the first match in document order, with the same segment mapping.
        const expected = firstPhoneMatch(value);
        expect(actual).toBe(expected === null ? null : expected.segments.join("."));

        if (actual !== null) {
          // The empty path only for a matching root string; else known names, `*` and indices.
          expect(actual === "" ? typeof value === "string" : isStructuralPath(actual)).toBe(true);
          expect(actual).not.toContain(PHONE);
          expect(actual).not.toContain(SECRET);
        }

        seen[actual === null ? "none" : "match"] += 1;
        if (expected?.inKey === true) seen.keyMatch += 1;
        if (actual === "") seen.rootMatch += 1;
        if (matching.length > 1) seen.severalMatches += 1;
        if (texts.some((text) => text.includes(PHONE) && !UPLOAD_PHONE_PATTERN.test(text))) seen.nearMiss += 1;
      }),
      { seed: 919, numRuns: 100 },
    );
    // Not vacuous: clean and offending values, a key match, a planted phone that a following letter
    // or digit stops matching, a value where "first" had to pick among matches, and a root string.
    for (const [name, count] of Object.entries(seen)) expect(count, name).toBeGreaterThan(0);
  });
});
