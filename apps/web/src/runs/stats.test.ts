import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { RunReport } from "@ghost-callers/report";
import { PLANTED_BUGS } from "@ghost-callers/haunted-bank/engine";
import { pbtResultsArb, runFactsArb } from "../testing/arbitraries.js";
import type { LoadedRun } from "./load.js";
import { exorcismDiff, formatModeStats, pbtMatrix, runFacts } from "./stats.js";
import type { CatchStatus, ModeStats, RunFacts } from "./stats.js";

// Example tests for runFacts and formatModeStats.
// Validates: Requirements 5.2, 5.3, 5.4, 5.5, 5.6

const readFixture = (file: string): LoadedRun => ({
  key: `./fixtures/${file}`,
  source: "fixture",
  report: JSON.parse(
    readFileSync(fileURLToPath(new URL(`./fixtures/${file}`, import.meta.url)), "utf8"),
  ) as RunReport,
});

const BROKEN = readFixture("broken-mama-ngozi.json");
const FIXED = readFixture("fixed-mama-ngozi.json");

/** Expected facts, read straight from the report fields with no call into stats.ts. */
function expectedFacts(run: LoadedRun): RunFacts {
  const r = run.report;
  return {
    key: run.key,
    mode: r.target.mode as "broken" | "fixed",
    personaId: r.persona.id,
    serviceCode: r.target.serviceCode,
    hauntingKinds: r.verdicts.flatMap((v) =>
      v.verdict === "haunting" ? [v.evidence.map((e) => e.kind as string)] : [],
    ),
    measuredKinds: r.evidence.map((e) => e.kind as string),
    doubleCharges: r.evidence.filter((e) => e.kind === "double_charge").length,
    ledgerMeasured:
      r.ledgerDebits !== null && r.persona.lens.evidenceKinds.some((k) => k === "double_charge"),
    transferAttempted: "amount" in r.trace.goal.facts,
    goalReached: r.goalReached,
    inconclusive: r.ending.kind === "inconclusive",
  };
}

describe("runFacts on the committed fixtures", () => {
  it("matches the broken fixture's report fields", () => {
    const facts = runFacts(BROKEN);
    expect(facts).toEqual(expectedFacts(BROKEN));
    expect(facts.mode).toBe("broken");
    expect(facts.personaId).toBe("mama-ngozi");
    expect(facts.serviceCode).toBe("*919#");
    expect(facts.key).toBe(BROKEN.key);
  });

  it("matches the fixed fixture's report fields", () => {
    const facts = runFacts(FIXED);
    expect(facts).toEqual(expectedFacts(FIXED));
    expect(facts.mode).toBe("fixed");
    expect(facts.personaId).toBe("mama-ngozi");
  });

  it("lists one kind list per Haunting Verdict and none for Whispers", () => {
    const broken = runFacts(BROKEN);
    const hauntings = BROKEN.report.verdicts.filter((v) => v.verdict === "haunting").length;
    const whispers = BROKEN.report.verdicts.filter((v) => v.verdict === "whisper").length;
    expect(hauntings).toBeGreaterThan(0);
    expect(whispers).toBeGreaterThan(0);
    expect(broken.hauntingKinds).toHaveLength(hauntings);
    expect(broken.hauntingKinds.every((kinds) => kinds.length > 0)).toBe(true);

    const fixed = runFacts(FIXED);
    expect(fixed.hauntingKinds).toEqual([]);
  });

  it("keeps every measured kind, in evidence order", () => {
    expect(runFacts(BROKEN).measuredKinds).toEqual(BROKEN.report.evidence.map((e) => e.kind));
    expect(runFacts(FIXED).measuredKinds).toEqual([]);
  });

  it("reports the ledger as unmeasured when the persona's lens lacks double_charge", () => {
    // Mama Ngozi's lens does not list double_charge, so recorded debits alone do not count.
    expect(BROKEN.report.ledgerDebits).not.toBeNull();
    expect(BROKEN.report.persona.lens.evidenceKinds.some((k) => k === "double_charge")).toBe(false);
    expect(runFacts(BROKEN).ledgerMeasured).toBe(false);
    expect(runFacts(BROKEN).doubleCharges).toBe(0);
  });

  it("reads the transfer, goal and ending flags from the report", () => {
    const broken = runFacts(BROKEN);
    expect(broken.transferAttempted).toBe(true);
    expect(broken.goalReached).toBe(true);
    expect(broken.inconclusive).toBe(false);

    const fixed = runFacts(FIXED);
    expect(fixed.transferAttempted).toBe(true);
    expect(fixed.goalReached).toBe(true);
    expect(fixed.inconclusive).toBe(false);
  });
});

const stats = (over: Partial<ModeStats> = {}): ModeStats => ({
  mode: "broken",
  serviceCode: "*919#",
  runs: 3,
  callers: 3,
  hauntings: 11,
  doubleDebits: 2,
  transfers: { cleared: 0, attempted: 3 },
  inconclusive: 0,
  ...over,
});

describe("formatModeStats", () => {
  it("formats the design's broken-mode example", () => {
    expect(formatModeStats(stats(), "Broken")).toBe(
      "Broken *919#: 3 callers · 11 proven hauntings · 2 double debits · 0/3 transfers",
    );
  });

  it("formats the design's fixed-mode example", () => {
    const fixed = stats({
      mode: "fixed",
      hauntings: 0,
      doubleDebits: 0,
      transfers: { cleared: 3, attempted: 3 },
    });
    expect(formatModeStats(fixed, "Fixed")).toBe(
      "Fixed *919#: 3 callers · 0 proven hauntings · 0 double debits · 3/3 transfers",
    );
  });

  it("uses singular nouns for a count of 1", () => {
    const line = formatModeStats(
      stats({ runs: 1, callers: 1, hauntings: 1, doubleDebits: 1, transfers: { cleared: 1, attempted: 1 } }),
      "Broken",
    );
    expect(line).toBe("Broken *919#: 1 caller · 1 proven haunting · 1 double debit · 1/1 transfers");
  });

  it("uses plurals for counts other than 1, including 0", () => {
    const line = formatModeStats(stats({ callers: 2, runs: 2, hauntings: 0, doubleDebits: 0 }), "Fixed");
    expect(line).toContain("2 callers");
    expect(line).toContain("0 proven hauntings");
    expect(line).toContain("0 double debits");
  });

  it("says double debits were not measured when doubleDebits is null", () => {
    const line = formatModeStats(stats({ doubleDebits: null }), "Broken");
    expect(line).toContain("double debits not measured");
    expect(line).not.toMatch(/\d+ double debit/);
  });

  it("adds the runs suffix only when runs outnumber callers", () => {
    expect(formatModeStats(stats({ callers: 3, runs: 3 }), "Broken")).not.toContain(" runs");
    const line = formatModeStats(stats({ callers: 3, runs: 6 }), "Broken");
    expect(line).toBe(
      "Broken *919#: 3 callers · 6 runs · 11 proven hauntings · 2 double debits · 0/3 transfers",
    );
  });

  it("adds the inconclusive suffix only above 0", () => {
    expect(formatModeStats(stats({ inconclusive: 0 }), "Broken")).not.toContain("inconclusive");
    const line = formatModeStats(stats({ inconclusive: 2 }), "Broken");
    expect(line.endsWith("0/3 transfers · 2 inconclusive")).toBe(true);
  });

  it("combines the runs and inconclusive suffixes in order", () => {
    const line = formatModeStats(stats({ callers: 1, runs: 4, inconclusive: 1 }), "Fixed");
    expect(line).toBe(
      "Fixed *919#: 1 caller · 4 runs · 11 proven hauntings · 2 double debits · 0/3 transfers · 1 inconclusive",
    );
  });
});

type Mode = "broken" | "fixed";
const MODES: readonly Mode[] = ["broken", "fixed"];

/** Expected stats for one mode, computed from the facts alone with no call into stats.ts. */
function expectedStats(facts: readonly RunFacts[], mode: Mode): ModeStats | null {
  const own = facts.filter((f) => f.mode === mode);
  const first = own.reduce<RunFacts | undefined>(
    (best, f) => (best === undefined || f.key < best.key ? f : best),
    undefined,
  );
  if (first === undefined) return null;
  const attempted = own.filter((f) => f.transferAttempted);
  const ledgerRead = own.some((f) => f.ledgerMeasured);
  return {
    mode,
    serviceCode: first.serviceCode,
    runs: own.length,
    callers: new Set(own.map((f) => f.personaId)).size,
    hauntings: own.reduce((total, f) => total + f.hauntingKinds.length, 0),
    doubleDebits: ledgerRead ? own.reduce((total, f) => total + f.doubleCharges, 0) : null,
    transfers: { cleared: attempted.filter((f) => f.goalReached).length, attempted: attempted.length },
    inconclusive: own.filter((f) => f.inconclusive).length,
  };
}

const PROPERTY_PARAMS = { seed: 919, numRuns: 100 } as const;
const factsListArb = fc.array(runFactsArb, { maxLength: 12 });

describe("exorcismDiff properties", () => {
  // Feature: brick-phone-ui, Property 1: Exorcism Diff numbers are sums over that mode's runs
  // **Validates: Requirements 5.1, 5.3, 5.4, 5.7**
  it("Property 1: each mode's stats are null with no facts, else counts and sums over that mode's runs", () => {
    fc.assert(
      fc.property(factsListArb, (facts) => {
        const diff = exorcismDiff(facts);
        for (const mode of MODES) {
          const stats = diff[mode];
          const hasFacts = facts.some((f) => f.mode === mode);
          expect(stats === null).toBe(!hasFacts);
          expect(stats).toEqual(expectedStats(facts, mode));
        }
      }),
      PROPERTY_PARAMS,
    );
  });

  // Feature: brick-phone-ui, Property 1: Exorcism Diff numbers are sums over that mode's runs
  // **Validates: Requirements 5.1, 5.3, 5.4, 5.7**
  it("Property 1: shuffling the list changes nothing", () => {
    fc.assert(
      fc.property(
        factsListArb.chain((facts) =>
          fc.tuple(
            fc.constant(facts),
            fc.shuffledSubarray(facts, { minLength: facts.length, maxLength: facts.length }),
          ),
        ),
        ([facts, shuffled]) => {
          expect(shuffled).toHaveLength(facts.length);
          expect(exorcismDiff(shuffled)).toEqual(exorcismDiff(facts));
        },
      ),
      PROPERTY_PARAMS,
    );
  });

  // Feature: brick-phone-ui, Property 1: Exorcism Diff numbers are sums over that mode's runs
  // **Validates: Requirements 5.1, 5.3, 5.4, 5.7**
  it("Property 1: adding facts of the other mode leaves a mode's stats unchanged", () => {
    fc.assert(
      fc.property(factsListArb, factsListArb, fc.constantFrom(...MODES), (base, extra, mode) => {
        const other: Mode = mode === "broken" ? "fixed" : "broken";
        const added = extra.map((f): RunFacts => ({ ...f, mode: other }));
        expect(exorcismDiff([...base, ...added])[mode]).toEqual(exorcismDiff(base)[mode]);
      }),
      PROPERTY_PARAMS,
    );
  });
});

describe("pbtMatrix properties", () => {
  // Feature: brick-phone-ui, Property 2: Matrix rows follow PLANTED_BUGS and the recorded results
  // **Validates: Requirements 6.2, 6.3, 6.4, 6.5, 6.6, 6.7**
  it("Property 2: rows follow PLANTED_BUGS and the recorded results", () => {
    fc.assert(
      fc.property(pbtResultsArb, factsListArb, (pbt, facts) => {
        const view = pbtMatrix(pbt, PLANTED_BUGS, facts);
        const broken = facts.filter((f) => f.mode === "broken");

        // 6.2: one row per planted bug, in PLANTED_BUGS order.
        expect(view.rows.map((r) => [r.bugId, r.kind, r.summary])).toEqual(
          PLANTED_BUGS.map((b) => [b.id, b.kind, b.summary]),
        );

        for (const row of view.rows) {
          // 6.3: the PBT cell. `caught` only when a property for the kind failed on the broken bank;
          // `not_caught` when it passed there or the kind is in notCaughtByPbt; otherwise `unknown`
          // (shown as "not recorded"). A null results file is `unknown` everywhere (6.7).
          const props = pbt?.properties.filter((p) => p.evidenceKind === row.kind) ?? [];
          const failed = props.find((p) => p.broken === "failed");
          const expectedPbt: CatchStatus =
            pbt === null
              ? "unknown"
              : failed !== undefined
                ? "caught"
                : props.length > 0 || pbt.notCaughtByPbt.includes(row.kind)
                  ? "not_caught"
                  : "unknown";
          expect(row.pbt.status).toBe(expectedPbt);
          if (failed !== undefined) {
            expect(row.pbt.property).toBe(failed.property);
            expect(row.pbt.title).toBe(failed.title);
          }

          // 6.4, 6.5: the Ghost Callers cell counts Haunting Verdicts only.
          const provenRuns = broken.filter((f) => f.hauntingKinds.some((k) => k.includes(row.kind))).length;
          const expectedGhost: CatchStatus =
            broken.length === 0 ? "unknown" : provenRuns > 0 ? "caught" : "not_caught";
          expect(row.ghost.status).toBe(expectedGhost);
          expect(row.ghost.provenRuns).toBe(provenRuns);
          expect(row.ghost.brokenRuns).toBe(broken.length);
          expect(row.ghost.measuredRuns).toBe(broken.filter((f) => f.measuredKinds.includes(row.kind)).length);
          expect(row.ghost.measuredRuns).toBeGreaterThanOrEqual(row.ghost.provenRuns);
        }

        // 6.6: footer numbers are counts of the caught rows and the recorded run settings.
        expect(view.pbtCaught).toBe(view.rows.filter((r) => r.pbt.status === "caught").length);
        expect(view.ghostCaught).toBe(view.rows.filter((r) => r.ghost.status === "caught").length);
        expect(view.brokenRuns).toBe(broken.length);
        expect(view.seed).toBe(pbt?.seed ?? null);
        expect(view.numRuns).toBe(pbt?.numRuns ?? null);
      }),
      PROPERTY_PARAMS,
    );
  });
});
