import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { looksLikeRun, validatePbtResults, validateRunReport } from "./validate.js";

const PBT_FILE = fileURLToPath(
  new URL("../../../haunted-bank/results/pbt-broken-mode.json", import.meta.url),
);

/** Not in the synthetic range; deliberately not Nigerian-shaped. */
const OUT_OF_RANGE_PHONE = "+1555000";

type Rec = Record<string, unknown>;

const step = {
  action: { kind: "dial" },
  thought: null,
  decision: null,
  record: {
    stepIndex: 0,
    sessionId: "s1",
    input: "",
    screenText: "Welcome\n1. Balance",
    replyKind: "CON",
    serverMs: 10,
    networkMs: 20,
    simulatedReadTypeMs: 30,
    elapsedSessionMs: 60,
    dropped: false,
    status: "open",
  },
};

const evidence = { id: "E1", kind: "over_length", stepIndex: 0, sessionId: "s1", summary: "too long" };

/** A hand-built minimal report: just the fields validateRunReport reads. */
function minimalRun(): Rec {
  return {
    schemaVersion: 1,
    persona: {
      id: "mama-ngozi",
      name: "Mama Ngozi",
      phoneNumber: "+2348000000001",
      voice: { languages: ["pcm"] },
      lens: { evidenceKinds: ["over_length"] },
    },
    phoneConfig: { human: { readingWpm: 120 }, network: { latencyMs: 800, jitterMs: 400 } },
    target: { serviceCode: "*919#", url: "http://localhost:8787/ussd", mode: "broken" },
    trace: {
      phoneNumber: "+2348000000001",
      goal: { facts: { amount: "5000" } },
      steps: [structuredClone(step)],
      goalReached: false,
      finalThought: null,
    },
    ledgerDebits: null,
    evidence: [evidence],
    verdicts: [
      { complaint: { text: "long" }, verdict: "haunting", evidence: [evidence] },
      { complaint: { text: "words" }, verdict: "whisper", reason: "isn't measurable" },
    ],
    hauntings: 1,
    whispers: 1,
    goalReached: false,
    ending: { kind: "tombstone", epitaph: "Here lies a caller." },
  };
}

const child = (parent: Rec, key: string): Rec => parent[key] as Rec;

function failingField(run: unknown): string | undefined {
  const result = validateRunReport(run);
  return result.ok ? undefined : result.error.field;
}

describe("looksLikeRun", () => {
  it("is true only for a non-array object owning schemaVersion and trace", () => {
    expect(looksLikeRun({ schemaVersion: 1, trace: {} })).toBe(true);
    expect(looksLikeRun({ schemaVersion: 1 })).toBe(false);
    expect(looksLikeRun({ trace: {} })).toBe(false);
    expect(looksLikeRun([])).toBe(false);
    expect(looksLikeRun(null)).toBe(false);
    expect(looksLikeRun("run")).toBe(false);
    expect(looksLikeRun(Object.create({ schemaVersion: 1, trace: {} }))).toBe(false);
  });

  it("never throws, even for a hostile proxy", () => {
    const hostile = new Proxy(
      {},
      {
        getOwnPropertyDescriptor: () => {
          throw new Error("hostile");
        },
      },
    );
    expect(looksLikeRun(hostile)).toBe(false);
  });
});

describe("validateRunReport", () => {
  it("returns the same value on success", () => {
    const run = minimalRun();
    const result = validateRunReport(run);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value).toBe(run);
  });

  it.each<[string, (run: Rec) => void]>([
    ["schemaVersion", (r) => { r["schemaVersion"] = 2; }],
    ["persona.phoneNumber", (r) => { child(r, "persona")["phoneNumber"] = OUT_OF_RANGE_PHONE; }],
    ["target.mode", (r) => { child(r, "target")["mode"] = null; }],
    ["target.mode", (r) => { child(r, "target")["mode"] = "other"; }],
    [
      "trace.steps.0.record.status",
      (r) => {
        const steps = child(r, "trace")["steps"] as Rec[];
        child(steps[0] as Rec, "record")["status"] = "weird";
      },
    ],
    ["hauntings", (r) => { r["hauntings"] = 2; }],
    ["whispers", (r) => { r["whispers"] = 0; }],
    ["ending.kind", (r) => { r["ending"] = { kind: "x" }; }],
    ["goalReached", (r) => { r["goalReached"] = true; }],
  ])("names %s as the failing field", (field, mutate) => {
    const run = minimalRun();
    mutate(run);
    expect(failingField(run)).toBe(field);
  });

  it("reports the first failing rule and never echoes a file value", () => {
    const run = minimalRun();
    child(run, "persona")["phoneNumber"] = OUT_OF_RANGE_PHONE;
    run["hauntings"] = 9;
    const result = validateRunReport(run);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("invalid_run");
      expect(result.error.field).toBe("persona.phoneNumber");
      expect(JSON.stringify(result.error)).not.toContain(OUT_OF_RANGE_PHONE);
    }
  });

  it("returns an error for non-object input instead of throwing", () => {
    for (const value of [null, undefined, 3, "x", [], { schemaVersion: 1 }]) {
      expect(validateRunReport(value).ok).toBe(false);
    }
  });
});

describe("validatePbtResults", () => {
  it("accepts the committed results file and drops extra fields", () => {
    const parsed = validatePbtResults(JSON.parse(readFileSync(PBT_FILE, "utf8")));
    expect(parsed).not.toBeNull();
    expect(parsed?.properties).toHaveLength(6);
    expect(parsed?.notCaughtByPbt).toEqual(["deep_menu", "input_kills_session"]);
    expect(Object.keys(parsed?.properties[0] ?? {}).sort()).toEqual([
      "broken",
      "evidenceKind",
      "fixed",
      "property",
      "title",
    ]);
  });

  it("returns null for the wrong shape", () => {
    expect(validatePbtResults(null)).toBeNull();
    expect(validatePbtResults({ schemaVersion: 1 })).toBeNull();
    expect(
      validatePbtResults({
        schemaVersion: 1,
        seed: 1,
        numRuns: 1,
        properties: [{ property: 1, title: "t", evidenceKind: "k", fixed: "ok", broken: "failed" }],
        notCaughtByPbt: [],
      }),
    ).toBeNull();
  });
});
