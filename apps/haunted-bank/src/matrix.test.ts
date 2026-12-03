/// <reference types="vite/client" />
// PBT matrix writer. Runs only in `--mode pbt-matrix` (see the `pbt:matrix` script),
// so the default test run never rewrites the committed artifact.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { isSyntheticMsisdn } from "./engine/ledger.js";
import { runMatrix, type PbtMatrix } from "./testing/matrix.js";

const RESULTS_FILE = fileURLToPath(new URL("../results/pbt-broken-mode.json", import.meta.url));
const MATRIX_SEED = 919;
const MATRIX_NUM_RUNS = 100;
const WRITER_TIMEOUT_MS = 300_000;

describe("PBT matrix", () => {
  it.runIf(import.meta.env.MODE === "pbt-matrix")(
    "writes results/pbt-broken-mode.json",
    async () => {
      const matrix = await runMatrix(MATRIX_SEED, MATRIX_NUM_RUNS);
      mkdirSync(dirname(RESULTS_FILE), { recursive: true });
      writeFileSync(RESULTS_FILE, `${JSON.stringify(matrix, null, 2)}\n`, "utf8");
    },
    WRITER_TIMEOUT_MS,
  );

  // Drift check: the committed artifact must match a fresh run. Never writes the file.
  it.runIf(import.meta.env.MODE !== "pbt-matrix")(
    "matches the committed results/pbt-broken-mode.json",
    async () => {
      const raw = readFileSync(RESULTS_FILE, "utf8");
      const committed = JSON.parse(raw) as PbtMatrix;
      const fresh = await runMatrix(MATRIX_SEED, MATRIX_NUM_RUNS);

      expect(fresh.properties.map((p) => p.property)).toEqual(committed.properties.map((p) => p.property));
      for (const p of fresh.properties) {
        const saved = committed.properties.find((c) => c.property === p.property);
        const message = `Property ${p.property} differs from results/pbt-broken-mode.json`;
        expect({ fixed: p.fixed, broken: p.broken }, message).toEqual({
          fixed: saved?.fixed,
          broken: saved?.broken,
        });
      }
      expect(fresh.failingPropertyCount).toBe(committed.failingPropertyCount);
      expect(fresh.notCaughtByPbt).toEqual(committed.notCaughtByPbt);

      const msisdns = raw.match(/\+\d{10,15}/g) ?? [];
      for (const msisdn of msisdns) expect(isSyntheticMsisdn(msisdn), msisdn).toBe(true);
    },
    WRITER_TIMEOUT_MS,
  );
});