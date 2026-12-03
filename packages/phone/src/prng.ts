import { err, errorValue, ok } from "@ghost-callers/protocol";
import type { ErrorValue, Result } from "@ghost-callers/protocol";

/** Plain-data PRNG state: one unsigned 32-bit integer, round-trips through JSON unchanged. */
export interface Prng {
  readonly state: number;
}

export type PrngErrorCode = "invalid_seed";

const MAX_SEED = 4294967295;

/** Creates a Prng from a Seed (an integer from 0 to 4294967295). */
export function createPrng(seed: number): Result<Prng, ErrorValue<PrngErrorCode>> {
  if (
    typeof seed !== "number" ||
    !Number.isInteger(seed) ||
    seed < 0 ||
    seed > MAX_SEED
  ) {
    return err(
      errorValue("invalid_seed", "The seed must be an integer from 0 to 4294967295.", {
        field: "seed",
      }),
    );
  }
  return ok({ state: seed });
}

/**
 * Advances the Prng by one mulberry32 step: returns the Draw (in [0, 1)) and
 * the next Prng. Never mutates `prng`.
 */
export function nextDraw(prng: Prng): { readonly draw: number; readonly next: Prng } {
  const a = (prng.state + 0x6d2b79f5) | 0;
  let t = Math.imul(a ^ (a >>> 15), 1 | a);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  const draw = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  return { draw, next: { state: a >>> 0 } };
}
