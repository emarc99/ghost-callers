// Test-only PBT matrix runner. Runs every PROPERTY_DEFS entry on both modes and
// returns the artifact object written to results/pbt-broken-mode.json.

import fc from "fast-check";
import { PLANTED_BUGS } from "../engine/bugs.js";
import type { BankMode, PlantedBugKind } from "../engine/types.js";
import { PROPERTY_DEFS, type PropertyDef } from "./properties.js";
import { MAX_SUMMARY_CHARS } from "./script.js";

export type MatrixOutcome = "passed" | "failed";

export interface MatrixProperty {
  readonly property: number;
  readonly title: string;
  readonly evidenceKind: PlantedBugKind;
  readonly fixed: MatrixOutcome;
  readonly broken: MatrixOutcome;
  readonly seed: number;
  readonly numRuns: number;
  /** Shrunk failing case on broken mode, at most 200 characters; null when broken passes. */
  readonly counterexample: string | null;
}

export interface PbtMatrix {
  readonly schemaVersion: 1;
  readonly seed: number;
  readonly numRuns: number;
  readonly properties: readonly MatrixProperty[];
  readonly failingPropertyCount: number;
  readonly notCaughtByPbt: readonly PlantedBugKind[];
}

interface ModeResult {
  readonly failed: boolean;
  readonly counterexample: string | null;
}

function clip(text: string): string {
  return text.length <= MAX_SUMMARY_CHARS ? text : `${text.slice(0, MAX_SUMMARY_CHARS - 3)}...`;
}

async function runMode(def: PropertyDef, mode: BankMode, seed: number, numRuns: number): Promise<ModeResult> {
  const details = await fc.check(def.build(mode), { seed, numRuns });
  if (!details.failed) return { failed: false, counterexample: null };
  const error = details.errorInstance;
  const summary =
    error instanceof Error
      ? error.message
      : (JSON.stringify(details.counterexample) ?? "counterexample unavailable");
  return { failed: true, counterexample: clip(summary) };
}

/** Deterministic for a given seed and numRuns. */
export async function runMatrix(seed: number, numRuns: number): Promise<PbtMatrix> {
  const numbers = [...new Set(PROPERTY_DEFS.map((d) => d.number))].sort((a, b) => a - b);
  const properties: MatrixProperty[] = [];

  for (const number of numbers) {
    const defs = PROPERTY_DEFS.filter((d) => d.number === number);
    const first = defs[0];
    if (first === undefined) continue;
    let fixedFailed = false;
    let brokenFailed = false;
    let counterexample: string | null = null;
    for (const def of defs) {
      const fixed = await runMode(def, "fixed", seed, numRuns);
      const broken = await runMode(def, "broken", seed, numRuns);
      fixedFailed ||= fixed.failed;
      if (broken.failed) {
        brokenFailed = true;
        counterexample ??= broken.counterexample;
      }
    }
    properties.push({
      property: number,
      // Merged sub-checks share one title: drop the "(sub-check)" suffix.
      title: defs.length > 1 ? first.title.replace(/\s*\([^)]*\)$/, "") : first.title,
      evidenceKind: first.evidenceKind,
      fixed: fixedFailed ? "failed" : "passed",
      broken: brokenFailed ? "failed" : "passed",
      seed,
      numRuns,
      counterexample: brokenFailed ? counterexample : null,
    });
  }

  const caught = new Set(properties.filter((p) => p.broken === "failed").map((p) => p.evidenceKind));
  return {
    schemaVersion: 1,
    seed,
    numRuns,
    properties,
    failingPropertyCount: properties.filter((p) => p.broken === "failed").length,
    notCaughtByPbt: PLANTED_BUGS.map((b) => b.kind).filter((k) => !caught.has(k)),
  };
}
