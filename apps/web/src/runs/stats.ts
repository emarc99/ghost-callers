import type { PlantedBug } from "@ghost-callers/haunted-bank/engine";
import type { Haunting } from "@ghost-callers/guard";
import type { LoadedRun } from "./load.js";
import type { PbtResults } from "./validate.js";

/** The facts of one run the banner and the matrix need. Small on purpose so generators stay small. */
export interface RunFacts {
  readonly key: string;
  readonly mode: "broken" | "fixed";
  readonly personaId: string;
  readonly serviceCode: string;
  /** One entry per haunting verdict: the kinds of the evidence attached to it. */
  readonly hauntingKinds: readonly (readonly string[])[];
  /** Every evidence kind measured in the run, duplicates kept. */
  readonly measuredKinds: readonly string[];
  /** double_charge evidence items in the run. */
  readonly doubleCharges: number;
  /** ledgerDebits !== null and the persona's lens lists double_charge. */
  readonly ledgerMeasured: boolean;
  /** trace.goal.facts has an "amount" fact. */
  readonly transferAttempted: boolean;
  readonly goalReached: boolean;
  /** ending.kind === "inconclusive". */
  readonly inconclusive: boolean;
}

export interface ModeStats {
  readonly mode: "broken" | "fixed";
  /** From the mode's first run (by key). */
  readonly serviceCode: string;
  readonly runs: number;
  /** Distinct personaId. */
  readonly callers: number;
  /** Sum of hauntingKinds.length. */
  readonly hauntings: number;
  /** Sum of doubleCharges, or null when no run has ledgerMeasured. */
  readonly doubleDebits: number | null;
  readonly transfers: { readonly cleared: number; readonly attempted: number };
  readonly inconclusive: number;
}

export interface ExorcismDiff {
  /** null when no run of that mode is loaded. */
  readonly broken: ModeStats | null;
  readonly fixed: ModeStats | null;
}

export type CatchStatus = "caught" | "not_caught" | "unknown";

export interface MatrixRow {
  readonly bugId: number;
  /** PlantedBug.kind */
  readonly kind: string;
  /** PlantedBug.summary */
  readonly summary: string;
  readonly pbt: {
    /** unknown when there is no results file or no entry for the kind. */
    readonly status: CatchStatus;
    readonly property: number | null;
    readonly title: string | null;
  };
  readonly ghost: {
    /** unknown when there are no broken runs. */
    readonly status: CatchStatus;
    /** Broken runs with a haunting whose evidence has this kind. */
    readonly provenRuns: number;
    /** Broken runs that measured this kind at all. */
    readonly measuredRuns: number;
    readonly brokenRuns: number;
  };
}

export interface MatrixView {
  /** Exactly PLANTED_BUGS, in order. */
  readonly rows: readonly MatrixRow[];
  readonly pbtCaught: number;
  readonly ghostCaught: number;
  readonly seed: number | null;
  readonly numRuns: number | null;
  readonly brokenRuns: number;
}

const sum = (values: readonly number[]): number => values.reduce((total, value) => total + value, 0);

/** UTF-16 code unit order, the same on every machine (never localeCompare). */
const compareKeys = (a: RunFacts, b: RunFacts): number => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);

export function runFacts(run: LoadedRun): RunFacts {
  const r = run.report;
  const hauntingKinds = r.verdicts
    .filter((v): v is Haunting => v.verdict === "haunting")
    .map((h) => h.evidence.map((e) => e.kind as string));
  return {
    key: run.key,
    mode: r.target.mode as "broken" | "fixed", // validated by the loader
    personaId: r.persona.id,
    serviceCode: r.target.serviceCode,
    hauntingKinds,
    measuredKinds: r.evidence.map((e) => e.kind as string),
    doubleCharges: r.evidence.filter((e) => e.kind === "double_charge").length,
    ledgerMeasured:
      r.ledgerDebits !== null && r.persona.lens.evidenceKinds.some((kind) => kind === "double_charge"),
    transferAttempted: r.trace.goal.facts["amount"] !== undefined,
    goalReached: r.goalReached,
    inconclusive: r.ending.kind === "inconclusive",
  };
}

function modeStats(all: readonly RunFacts[], mode: "broken" | "fixed"): ModeStats | null {
  const runs = all.filter((f) => f.mode === mode).sort(compareKeys);
  const first = runs[0];
  if (first === undefined) return null;
  const attempted = runs.filter((f) => f.transferAttempted);
  return {
    mode,
    serviceCode: first.serviceCode,
    runs: runs.length,
    callers: new Set(runs.map((f) => f.personaId)).size,
    hauntings: sum(runs.map((f) => f.hauntingKinds.length)),
    doubleDebits: runs.some((f) => f.ledgerMeasured) ? sum(runs.map((f) => f.doubleCharges)) : null,
    transfers: { cleared: attempted.filter((f) => f.goalReached).length, attempted: attempted.length },
    inconclusive: runs.filter((f) => f.inconclusive).length,
  };
}

export function exorcismDiff(facts: readonly RunFacts[]): ExorcismDiff {
  return { broken: modeStats(facts, "broken"), fixed: modeStats(facts, "fixed") };
}

const plural = (count: number, singular: string, pluralForm: string): string =>
  `${count} ${count === 1 ? singular : pluralForm}`;

/** The banner line for one Bank_Mode. Every number comes from `stats`. */
export function formatModeStats(stats: ModeStats, label: "Broken" | "Fixed"): string {
  const parts: string[] = [plural(stats.callers, "caller", "callers")];
  if (stats.runs > stats.callers) parts.push(`${stats.runs} runs`);
  parts.push(plural(stats.hauntings, "proven haunting", "proven hauntings"));
  parts.push(
    stats.doubleDebits === null
      ? "double debits not measured"
      : plural(stats.doubleDebits, "double debit", "double debits"),
  );
  parts.push(`${stats.transfers.cleared}/${stats.transfers.attempted} transfers`);
  if (stats.inconclusive > 0) parts.push(`${stats.inconclusive} inconclusive`);
  return `${label} ${stats.serviceCode}: ${parts.join(" · ")}`;
}

export function pbtMatrix(
  pbt: PbtResults | null,
  bugs: readonly PlantedBug[],
  facts: readonly RunFacts[],
): MatrixView {
  const broken = facts.filter((f) => f.mode === "broken");
  const rows = bugs.map((bug): MatrixRow => {
    const prop = pbt?.properties.find((p) => p.evidenceKind === bug.kind) ?? null;
    const pbtStatus: CatchStatus =
      pbt === null
        ? "unknown"
        : prop !== null
          ? prop.broken === "failed"
            ? "caught"
            : "not_caught"
          : pbt.notCaughtByPbt.includes(bug.kind)
            ? "not_caught"
            : "unknown";

    const provenRuns = broken.filter((f) => f.hauntingKinds.some((kinds) => kinds.includes(bug.kind))).length;
    const measuredRuns = broken.filter((f) => f.measuredKinds.includes(bug.kind)).length;
    const ghostStatus: CatchStatus =
      broken.length === 0 ? "unknown" : provenRuns > 0 ? "caught" : "not_caught";

    return {
      bugId: bug.id,
      kind: bug.kind,
      summary: bug.summary,
      pbt: { status: pbtStatus, property: prop?.property ?? null, title: prop?.title ?? null },
      ghost: { status: ghostStatus, provenRuns, measuredRuns, brokenRuns: broken.length },
    };
  });
  return {
    rows,
    pbtCaught: rows.filter((r) => r.pbt.status === "caught").length,
    ghostCaught: rows.filter((r) => r.ghost.status === "caught").length,
    seed: pbt?.seed ?? null,
    numRuns: pbt?.numRuns ?? null,
    brokenRuns: broken.length,
  };
}
