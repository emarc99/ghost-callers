import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { isSyntheticPhoneNumber } from "@ghost-callers/phone";
import { loadPersonas } from "./personas.js";
import type { Persona } from "./schema.js";

const ALLOWED_KINDS = [
  "over_length",
  "slow_reply",
  "session_timeout",
  "deep_menu",
  "no_way_back",
  "unclear_confirmation",
  "pin_exposed",
  "double_charge",
  "goal_not_completed",
];

async function shipped(): Promise<readonly Persona[]> {
  const result = await loadPersonas();
  if (!result.ok) throw new Error(`load failed: ${result.error.file}`);
  return result.value;
}

function byId(personas: readonly Persona[], id: string): Persona {
  const found = personas.find((p) => p.id === id);
  if (found === undefined) throw new Error(`missing persona ${id}`);
  return found;
}

describe("shipped personas", () => {
  it("loads chidi, mama-ngozi and musa in file-name order", async () => {
    const personas = await shipped();
    expect(personas.map((p) => p.id)).toEqual(["chidi", "mama-ngozi", "musa"]);
  });

  it("uses distinct synthetic numbers and distinct ids, with allowed lens kinds", async () => {
    const personas = await shipped();
    for (const p of personas) {
      expect(isSyntheticPhoneNumber(p.phoneNumber)).toBe(true);
      for (const kind of p.lens.evidenceKinds) expect(ALLOWED_KINDS).toContain(kind);
    }
    expect(new Set(personas.map((p) => p.id)).size).toBe(personas.length);
    expect(new Set(personas.map((p) => p.phoneNumber)).size).toBe(personas.length);
  });

  it("pins the values the eval relies on", async () => {
    const personas = await shipped();
    const sharedGoal = {
      id: "send-5000",
      instruction: "Send ₦5,000 to ADA OKAFOR, account 0000000001.",
      facts: { recipientAccount: "0000000001", recipientName: "ADA OKAFOR", amount: "5000", pin: "1234" },
      successText: "Sent NGN 5,000",
    };
    const table = [
      {
        id: "mama-ngozi",
        phoneNumber: "+2348000000001",
        network: "2G-Weak",
        human: { readingWpm: 120, keypressSeconds: 1.2 },
        behaviour: { redialOn: [], maxRedials: 0 },
        lens: {
          evidenceKinds: ["over_length", "no_way_back", "slow_reply", "unclear_confirmation", "pin_exposed", "session_timeout", "deep_menu", "goal_not_completed"],
          menuDepthTolerance: 4,
        },
        goal: {
          ...sharedGoal,
          instruction:
            "Check your balance first to be sure you have enough, then send ₦5,000 to ADA OKAFOR, account 0000000001.",
        },
        onRedial: "Network don cut. Make I try am again.",
      },
      {
        id: "musa",
        phoneNumber: "+2348000000002",
        network: "2G-Rural",
        human: { readingWpm: 160, keypressSeconds: 0.9 },
        behaviour: { redialOn: ["dropped"], maxRedials: 2 },
        lens: {
          evidenceKinds: ["double_charge", "deep_menu", "no_way_back", "slow_reply", "unclear_confirmation", "pin_exposed", "session_timeout", "goal_not_completed"],
          menuDepthTolerance: 5,
        },
        goal: sharedGoal,
        // TODO(Requirement 5.18): Musa's Hausa lines, including this onRedial,
        // need review by a native Hausa speaker before they appear in the demo
        // or the video. JSON can't hold comments and the schema rejects unknown
        // keys, so the note lives here.
        onRedial: "Kai, network ya katse. Bari in sake gwadawa.",
      },
      {
        id: "chidi",
        phoneNumber: "+2348000000003",
        network: "3G-Urban",
        human: {
          readingWpm: 90,
          keypressSeconds: 1.5,
          largeTextMode: { charsPerLine: 12, linesPerPage: 4, scrollSeconds: 2.5 },
        },
        behaviour: { redialOn: [], maxRedials: 0 },
        lens: {
          evidenceKinds: ["over_length", "unclear_confirmation", "pin_exposed", "goal_not_completed"],
          menuDepthTolerance: 5,
        },
        goal: sharedGoal,
        onRedial: "The call was cut off. I will dial again.",
      },
    ];

    for (const row of table) {
      const p = byId(personas, row.id);
      expect(p.phoneNumber).toBe(row.phoneNumber);
      expect(p.body.network).toBe(row.network);
      expect(p.body.human).toEqual(row.human);
      expect(p.behaviour).toEqual(row.behaviour);
      expect(p.lens).toEqual(row.lens);
      expect(p.goal).toEqual(row.goal);
      expect(p.voice.onRedial).toBe(row.onRedial);
    }
  });
});

describe("loadPersonas with a temp directory", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  function makeDir(files: Record<string, string>): URL {
    const dir = mkdtempSync(join(tmpdir(), "personas-"));
    dirs.push(dir);
    mkdirSync(dir, { recursive: true });
    for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
    return pathToFileURL(dir + "/");
  }

  it("reports persona_bad_json", async () => {
    const result = await loadPersonas(makeDir({ "a.json": "{not json" }));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.file).toBe("a.json");
      expect(result.error.error.code).toBe("persona_bad_json");
    }
  });

  it("reports persona_id_mismatch when id differs from the file stem", async () => {
    const musa = byId(await shipped(), "musa");
    const result = await loadPersonas(makeDir({ "other.json": JSON.stringify(musa) }));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.file).toBe("other.json");
      expect(result.error.error.code).toBe("persona_id_mismatch");
    }
  });

  it("reports invalid_persona with the file name", async () => {
    const musa = byId(await shipped(), "musa");
    const broken = { ...musa, phoneNumber: "+2348000000100" };
    const result = await loadPersonas(makeDir({ "musa.json": JSON.stringify(broken) }));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.file).toBe("musa.json");
      expect(result.error.error.code).toBe("invalid_persona");
    }
  });

  it("reports the first bad file in name order", async () => {
    const result = await loadPersonas(
      makeDir({ "b.json": "{not json", "a.json": JSON.stringify({ schemaVersion: 2 }) }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.file).toBe("a.json");
      expect(result.error.error.code).toBe("invalid_persona");
    }
  });
});
