// Bank config: protocol limits and timings plus the bank's own four fields.
// Pure; the engine reads no environment.

import { DEFAULT_PROTOCOL_CONFIG, err, errorValue, ok, resolveConfig } from "@ghost-callers/protocol";
import type { ErrorValue, Result } from "@ghost-callers/protocol";
import type { BankConfig, BankConfigOverrides } from "./types.js";

export const DEFAULT_BANK_CONFIG: BankConfig = Object.freeze({
  ...DEFAULT_PROTOCOL_CONFIG,
  slowDelayMs: 11000,
  fastDelayMs: 0,
  duplicateWindowMs: 600000,
  startingBalanceNaira: 50000,
});

type BankOwnKey = "slowDelayMs" | "fastDelayMs" | "duplicateWindowMs" | "startingBalanceNaira";

// Checked in this fixed order; the first invalid one is named.
const OWN_FIELDS: readonly { readonly key: BankOwnKey; readonly min: number; readonly max: number }[] = [
  { key: "slowDelayMs", min: 1, max: Number.MAX_SAFE_INTEGER },
  { key: "fastDelayMs", min: 0, max: 1000 },
  { key: "duplicateWindowMs", min: 1, max: Number.MAX_SAFE_INTEGER },
  { key: "startingBalanceNaira", min: 1, max: Number.MAX_SAFE_INTEGER },
];

/**
 * Resolves overrides over the defaults. Screen and timing fields go through
 * the protocol's `resolveConfig` and its error is returned unchanged. The
 * error message names the field, never the value.
 */
export function resolveBankConfig(
  overrides?: BankConfigOverrides,
): Result<BankConfig, ErrorValue<"invalid_config">> {
  const source: BankConfigOverrides = overrides ?? {};
  const base = resolveConfig({
    gsm7Septets: source.gsm7Septets,
    ucs2Units: source.ucs2Units,
    replyDeadlineMs: source.replyDeadlineMs,
    sessionLifetimeMs: source.sessionLifetimeMs,
  });
  if (!base.ok) return base;

  const own: Record<BankOwnKey, number> = {
    slowDelayMs: DEFAULT_BANK_CONFIG.slowDelayMs,
    fastDelayMs: DEFAULT_BANK_CONFIG.fastDelayMs,
    duplicateWindowMs: DEFAULT_BANK_CONFIG.duplicateWindowMs,
    startingBalanceNaira: DEFAULT_BANK_CONFIG.startingBalanceNaira,
  };
  for (const { key, min, max } of OWN_FIELDS) {
    const value: unknown = source[key];
    if (value === undefined) continue;
    if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
      return err(
        errorValue("invalid_config", `Override "${key}" is out of range.`, { field: key }),
      );
    }
    own[key] = value;
  }

  return ok({ ...base.value, ...own });
}
