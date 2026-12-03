import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { loadLibrary } from "./load.js";
import type { LibraryModules, RunLibrary } from "./load.js";
import type { ModuleMap } from "./sources.js";

// Property 6: Eval runs replace fixtures and nothing is dropped silently
// Validates: Requirements 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 3.9, 6.7

type Rec = Record<string, unknown>;

const readJson = (relative: string): Rec =>
  JSON.parse(readFileSync(fileURLToPath(new URL(relative, import.meta.url)), "utf8")) as Rec;

const BROKEN = readJson("./fixtures/broken-mama-ngozi.json");
const FIXED = readJson("./fixtures/fixed-mama-ngozi.json");
const PBT = readJson("../../../haunted-bank/results/pbt-broken-mode.json");

/** Not in the synthetic range; deliberately not Nigerian-shaped. */
const OUT_OF_RANGE_PHONE = "+1555000";
const SCORES_SECRET = "scores-secret-value-7731";
const REJECTION_SECRET = "rejection-secret-detail-4410";

const EVAL_DIR = "../../../../eval/runs";
const KEY_FIXTURE_BROKEN = "./fixtures/broken-mama-ngozi.json";
const KEY_FIXTURE_FIXED = "./fixtures/fixed-mama-ngozi.json";
const KEY_PBT = "../../../haunted-bank/results/pbt-broken-mode.json";

const clone = (value: Rec): Rec => structuredClone(value);
const resolves = (value: unknown) => () => Promise.resolve(value);
const rejects = () => () => Promise.reject(new Error(REJECTION_SECRET));
const child = (parent: Rec, key: string): Rec => parent[key] as Rec;

const mapOf = (entries: readonly (readonly [string, () => Promise<unknown>])[]): ModuleMap =>
  Object.fromEntries(entries);

const fixtureMap = (): ModuleMap =>
  mapOf([
    [KEY_FIXTURE_BROKEN, resolves(BROKEN)],
    [KEY_FIXTURE_FIXED, resolves(FIXED)],
  ]);

const modules = (over: Partial<LibraryModules> = {}): LibraryModules => ({
  evalModules: {},
  fixtureModules: fixtureMap(),
  pbtModules: {},
  ...over,
});

const reasonFor = (library: RunLibrary, key: string): string | undefined =>
  library.skipped.find((issue) => issue.key === key)?.reason;

describe("loadLibrary: sources", () => {
  it("uses one valid eval run and loads no fixture run", async () => {
    const library = await loadLibrary(
      modules({ evalModules: mapOf([[`${EVAL_DIR}/a.json`, resolves(clone(BROKEN))]]) }),
    );
    expect(library.source).toBe("eval");
    expect(library.runs.map((run) => run.key)).toEqual([`${EVAL_DIR}/a.json`]);
    expect(library.runs.every((run) => run.source === "eval")).toBe(true);
    expect(library.runs.some((run) => run.source === "fixture")).toBe(false);
    expect(library.skipped).toEqual([]);
  });

  it("falls back to the fixtures, with no skip entry, when eval/ holds only a scores file", async () => {
    const library = await loadLibrary(
      modules({
        evalModules: mapOf([[`${EVAL_DIR}/scores.json`, resolves({ precision: 1, note: SCORES_SECRET })]]),
      }),
    );
    expect(library.source).toBe("fixture");
    expect(library.runs.every((run) => run.source === "fixture")).toBe(true);
    expect(library.skipped).toEqual([]);
  });

  it("loads both committed fixtures with zero skips, sorted by key", async () => {
    const library = await loadLibrary(modules());
    expect(library.source).toBe("fixture");
    expect(library.runs.map((run) => run.key)).toEqual([KEY_FIXTURE_BROKEN, KEY_FIXTURE_FIXED]);
    expect(library.runs.map((run) => run.report.target.mode)).toEqual(["broken", "fixed"]);
    expect(library.skipped).toEqual([]);
    expect(library.pbt).toBeNull();
  });

  it("reports source none when nothing is valid", async () => {
    const library = await loadLibrary(modules({ fixtureModules: {} }));
    expect(library).toEqual({ source: "none", runs: [], skipped: [], pbt: null });
  });
});

describe("loadLibrary: invalid files", () => {
  const badPhone = clone(BROKEN);
  child(badPhone, "persona")["phoneNumber"] = OUT_OF_RANGE_PHONE;

  const badCount = clone(BROKEN);
  badCount["hauntings"] = (BROKEN["hauntings"] as number) + 1;

  const nullMode = clone(BROKEN);
  child(nullMode, "target")["mode"] = null;

  const badShape = { schemaVersion: 1, trace: "not a trace", note: SCORES_SECRET };

  it.each<[string, Rec, string]>([
    ["an invalid run-shaped file", badShape, "invalid field: "],
    ["a non-synthetic phone number", badPhone, "invalid field: persona.phoneNumber"],
    ["a disagreeing hauntings count", badCount, "invalid field: hauntings"],
    ["target.mode null", nullMode, "invalid field: target.mode"],
  ])("skips %s with its field path and still loads the valid run", async (_name, file, reason) => {
    const badKey = `${EVAL_DIR}/bad.json`;
    const goodKey = `${EVAL_DIR}/good.json`;
    const library = await loadLibrary(
      modules({
        evalModules: mapOf([
          [badKey, resolves(file)],
          [goodKey, resolves(clone(FIXED))],
        ]),
      }),
    );
    expect(library.source).toBe("eval");
    expect(library.runs.map((run) => run.key)).toEqual([goodKey]);
    expect(library.skipped).toHaveLength(1);
    const actual = reasonFor(library, badKey);
    expect(actual?.startsWith(reason)).toBe(true);
    if (reason !== "invalid field: ") expect(actual).toBe(reason);
    // The reason is fixed text plus a path, never a value from the file.
    const text = JSON.stringify(library.skipped);
    expect(text).not.toContain(OUT_OF_RANGE_PHONE);
    expect(text).not.toContain(SCORES_SECRET);
  });

  it("falls back to fixtures when the only eval file is invalid, and lists it", async () => {
    const library = await loadLibrary(
      modules({ evalModules: mapOf([[`${EVAL_DIR}/bad.json`, resolves(badPhone)]]) }),
    );
    expect(library.source).toBe("fixture");
    expect(library.runs).toHaveLength(2);
    expect(library.skipped).toEqual([
      { key: `${EVAL_DIR}/bad.json`, reason: "invalid field: persona.phoneNumber" },
    ]);
  });
});

describe("loadLibrary: rejecting loaders", () => {
  it("lists a rejecting eval loader as could not be loaded while the others load", async () => {
    const library = await loadLibrary(
      modules({
        evalModules: mapOf([
          [`${EVAL_DIR}/a.json`, rejects()],
          [`${EVAL_DIR}/b.json`, resolves(clone(BROKEN))],
        ]),
      }),
    );
    expect(library.source).toBe("eval");
    expect(library.runs.map((run) => run.key)).toEqual([`${EVAL_DIR}/b.json`]);
    expect(library.skipped).toEqual([{ key: `${EVAL_DIR}/a.json`, reason: "could not be loaded" }]);
    expect(JSON.stringify(library.skipped)).not.toContain(REJECTION_SECRET);
  });

  it("lists a rejecting fixture loader and a loader that throws synchronously", async () => {
    const throwing = (): Promise<unknown> => {
      throw new Error(REJECTION_SECRET);
    };
    const library = await loadLibrary(
      modules({
        fixtureModules: mapOf([
          [KEY_FIXTURE_BROKEN, rejects()],
          [KEY_FIXTURE_FIXED, resolves(FIXED)],
          ["./fixtures/throws.json", throwing],
        ]),
      }),
    );
    expect(library.source).toBe("fixture");
    expect(library.runs.map((run) => run.key)).toEqual([KEY_FIXTURE_FIXED]);
    expect(library.skipped.map((issue) => issue.reason)).toEqual([
      "could not be loaded",
      "could not be loaded",
    ]);
    expect(JSON.stringify(library.skipped)).not.toContain(REJECTION_SECRET);
  });
});

describe("loadLibrary: PBT results", () => {
  it("loads a valid PBT file", async () => {
    const library = await loadLibrary(modules({ pbtModules: mapOf([[KEY_PBT, resolves(PBT)]]) }));
    expect(library.pbt).not.toBeNull();
    expect(library.pbt?.properties.length).toBeGreaterThan(0);
    expect(library.skipped).toEqual([]);
  });

  it("gives pbt null and invalid PBT results for a malformed file", async () => {
    const library = await loadLibrary(
      modules({ pbtModules: mapOf([[KEY_PBT, resolves({ schemaVersion: 1, note: SCORES_SECRET })]]) }),
    );
    expect(library.pbt).toBeNull();
    expect(library.skipped).toEqual([{ key: KEY_PBT, reason: "invalid PBT results" }]);
    expect(JSON.stringify(library.skipped)).not.toContain(SCORES_SECRET);
    expect(library.runs).toHaveLength(2);
  });

  it("gives pbt null and no skip entry for a missing file", async () => {
    const library = await loadLibrary(modules({ pbtModules: {} }));
    expect(library.pbt).toBeNull();
    expect(library.skipped).toEqual([]);
  });

  it("gives pbt null and could not be loaded for a rejecting PBT loader", async () => {
    const library = await loadLibrary(modules({ pbtModules: mapOf([[KEY_PBT, rejects()]]) }));
    expect(library.pbt).toBeNull();
    expect(library.skipped).toEqual([{ key: KEY_PBT, reason: "could not be loaded" }]);
  });
});

describe("Property 6: Eval runs replace fixtures and nothing is dropped silently", () => {
  const badPhone = clone(BROKEN);
  child(badPhone, "persona")["phoneNumber"] = OUT_OF_RANGE_PHONE;

  const evalEntries: (readonly [string, () => Promise<unknown>])[] = [
    [`${EVAL_DIR}/a-valid-broken.json`, resolves(clone(BROKEN))],
    [`${EVAL_DIR}/b-valid-fixed.json`, resolves(clone(FIXED))],
    [`${EVAL_DIR}/c-scores.json`, resolves({ precision: 1 })],
    [`${EVAL_DIR}/d-bad-phone.json`, resolves(badPhone)],
    [`${EVAL_DIR}/e-rejects.json`, rejects()],
  ];
  const fixtureEntries: (readonly [string, () => Promise<unknown>])[] = [
    [KEY_FIXTURE_BROKEN, resolves(BROKEN)],
    [KEY_FIXTURE_FIXED, resolves(FIXED)],
    ["./fixtures/x-rejects.json", rejects()],
  ];

  it("gives the same library whatever order the map entries are inserted in", async () => {
    const reference = await loadLibrary({
      evalModules: mapOf(evalEntries),
      fixtureModules: mapOf(fixtureEntries),
      pbtModules: mapOf([[KEY_PBT, resolves(PBT)]]),
    });
    expect(reference.source).toBe("eval");
    expect(reference.runs.map((run) => run.key)).toEqual([
      `${EVAL_DIR}/a-valid-broken.json`,
      `${EVAL_DIR}/b-valid-fixed.json`,
    ]);
    // Every dropped file is listed: the bad phone, the rejecting eval loader and the rejecting fixture loader.
    expect(reference.skipped.map((issue) => issue.key)).toEqual([
      `${EVAL_DIR}/d-bad-phone.json`,
      `${EVAL_DIR}/e-rejects.json`,
      "./fixtures/x-rejects.json",
    ]);

    await fc.assert(
      fc.asyncProperty(
        fc.shuffledSubarray(evalEntries, { minLength: evalEntries.length, maxLength: evalEntries.length }),
        fc.shuffledSubarray(fixtureEntries, {
          minLength: fixtureEntries.length,
          maxLength: fixtureEntries.length,
        }),
        async (evalOrder, fixtureOrder) => {
          const library = await loadLibrary({
            evalModules: mapOf(evalOrder),
            fixtureModules: mapOf(fixtureOrder),
            pbtModules: mapOf([[KEY_PBT, resolves(PBT)]]),
          });
          expect(library).toEqual(reference);
        },
      ),
      { seed: 919, numRuns: 25 },
    );
  });
});
