import type { RunReport } from "@ghost-callers/report";
import type { ModuleMap } from "./sources.js";
import type { PbtResults } from "./validate.js";
import { looksLikeRun, validatePbtResults, validateRunReport } from "./validate.js";

/** One run that passed validation. */
export interface LoadedRun {
  /** The glob path, e.g. "../../../../eval/runs/2026-12-05/broken-musa-1.json". */
  readonly key: string;
  /** The loader assigns only "eval" or "fixture"; "upload" comes from the Replay tab's uploads. */
  readonly source: "eval" | "fixture" | "upload";
  /** `target.mode` is "broken" or "fixed" (validated). */
  readonly report: RunReport;
}

/** A file the loader skipped. `reason` is fixed text plus a field path, never a value from the file. */
export interface LoadIssue {
  readonly key: string;
  readonly reason: string;
}

export interface RunLibrary {
  readonly source: "eval" | "fixture" | "none";
  /** Sorted by key; all from one source. */
  readonly runs: readonly LoadedRun[];
  readonly skipped: readonly LoadIssue[];
  readonly pbt: PbtResults | null;
}

export interface LibraryModules {
  readonly evalModules: ModuleMap;
  readonly fixtureModules: ModuleMap;
  readonly pbtModules: ModuleMap;
}

const REASON_NOT_LOADED = "could not be loaded";
const REASON_BAD_PBT = "invalid PBT results";

/** UTF-16 code unit order, the same on every machine (never localeCompare). */
const byKey = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const sortedEntries = (map: ModuleMap): [string, () => Promise<unknown>][] =>
  Object.entries(map).sort(([a], [b]) => byKey(a, b));

type Settled = { readonly ok: true; readonly value: unknown } | { readonly ok: false };

/** Runs one loader. A rejection, or a loader that throws synchronously, becomes `{ ok: false }`. */
async function settle(load: () => Promise<unknown>): Promise<Settled> {
  try {
    return { ok: true, value: await load() };
  } catch {
    return { ok: false };
  }
}

/**
 * Loads the recorded fast-check results. With no module it returns `null` and
 * adds no issue. Otherwise it reads the first key in sorted order; a rejected
 * loader or a malformed file adds one issue and returns `null`. Never rejects.
 */
export async function loadPbt(map: ModuleMap, skipped: LoadIssue[]): Promise<PbtResults | null> {
  const first = sortedEntries(map)[0];
  if (first === undefined) return null;
  const [key, load] = first;
  const settled = await settle(load);
  if (!settled.ok) {
    skipped.push({ key, reason: REASON_NOT_LOADED });
    return null;
  }
  const results = validatePbtResults(settled.value);
  if (results === null) skipped.push({ key, reason: REASON_BAD_PBT });
  return results;
}

/**
 * Loads eval runs, fixture runs and the PBT results into one library. Eval runs
 * replace fixtures when at least one is valid; otherwise fixtures are used; else
 * the source is `none`. Never rejects, and no reason repeats a value from a file.
 */
export async function loadLibrary(m: LibraryModules): Promise<RunLibrary> {
  const skipped: LoadIssue[] = [];

  async function collect(map: ModuleMap, source: "eval" | "fixture"): Promise<LoadedRun[]> {
    const entries = sortedEntries(map);
    const loaded = await Promise.all(
      entries.map(async ([key, load]) => ({ key, settled: await settle(load) })),
    );
    const runs: LoadedRun[] = [];
    for (const { key, settled } of loaded) {
      if (!settled.ok) {
        skipped.push({ key, reason: REASON_NOT_LOADED });
        continue;
      }
      // Under eval/ only run-shaped files count; scores and summaries are ignored.
      if (source === "eval" && !looksLikeRun(settled.value)) continue;
      const checked = validateRunReport(settled.value);
      if (checked.ok) runs.push({ key, source, report: checked.value });
      else skipped.push({ key, reason: `invalid field: ${checked.error.field ?? "run"}` });
    }
    return runs;
  }

  const evalRuns = await collect(m.evalModules, "eval");
  const fixtureRuns = await collect(m.fixtureModules, "fixture"); // validated even when unused
  const pbt = await loadPbt(m.pbtModules, skipped);

  if (evalRuns.length > 0) return { source: "eval", runs: evalRuns, skipped, pbt };
  if (fixtureRuns.length > 0) return { source: "fixture", runs: fixtureRuns, skipped, pbt };
  return { source: "none", runs: [], skipped, pbt };
}
