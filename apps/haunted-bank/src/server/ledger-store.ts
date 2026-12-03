// In-process holder of one mode's ledger. No I/O. Synthetic data only.

import type { LedgerState } from "../engine/types.js";

export interface LedgerStore {
  /** Returns the current state object. The engine never mutates it, so no copy is made. */
  snapshot(): LedgerState;
  /** Replaces the current state. */
  apply(next: LedgerState): void;
  /** Restores the seed object the store was created with. */
  reset(): void;
}

export function createMemoryLedgerStore(seed: LedgerState): LedgerStore {
  let current: LedgerState = seed;
  return {
    snapshot: () => current,
    apply: (next) => {
      current = next;
    },
    reset: () => {
      current = seed;
    },
  };
}
