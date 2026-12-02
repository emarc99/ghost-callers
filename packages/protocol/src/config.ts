// Protocol_Config and Config_Resolver: the four limits and timings every
// surface reads from one place. The screen ceilings come from screen.ts
// (DEFAULT_SCREEN_LIMITS) and are spread in, never rewritten here, so the two
// defaults can't drift apart. The reply deadline and session lifetime are
// defined here.
//
// resolveConfig is pure, total and deterministic. It returns a Result instead
// of throwing, and an error message names only the failing field, never the
// value that was supplied.
//
// This module imports ./result.js and ./screen.js.

import { err, errorValue, ok } from "./result.js";
import type { ErrorValue, Result } from "./result.js";
import { DEFAULT_SCREEN_LIMITS } from "./screen.js";
import type { ScreenLimits } from "./screen.js";

/**
 * The screen ceilings plus the two timings. Extends `ScreenLimits`, so a
 * resolved config can be passed anywhere screen limits are expected.
 */
export interface ProtocolConfig extends ScreenLimits {
  /** Reply deadline in milliseconds. A slower reply is late. */
  readonly replyDeadlineMs: number;
  /** Session lifetime in milliseconds. An assumption, not a protocol fact. */
  readonly sessionLifetimeMs: number;
}

/**
 * The defaults. The screen ceilings are spread from `DEFAULT_SCREEN_LIMITS`.
 * The reply deadline is 10 s (Africa's Talking documentation). The session
 * lifetime is 180 s, an assumption. The object is frozen so no caller can
 * change the default for everyone else.
 */
export const DEFAULT_PROTOCOL_CONFIG: ProtocolConfig = Object.freeze({
  ...DEFAULT_SCREEN_LIMITS,
  replyDeadlineMs: 10000,
  sessionLifetimeMs: 180000,
});

/** Facts about the defaults that every surface showing them needs. */
export interface ProtocolConfigMetadata {
  /** Config fields whose default is an assumption, not a protocol fact. */
  readonly assumptions: readonly (keyof ProtocolConfig)[];
}

/** `sessionLifetimeMs` is an assumption: label it as one wherever it is shown. */
export const PROTOCOL_CONFIG_METADATA: ProtocolConfigMetadata = Object.freeze({
  assumptions: Object.freeze(["sessionLifetimeMs"] as const),
});

/** Any subset of the config fields. */
export type ProtocolConfigOverrides = Partial<ProtocolConfig>;

export type ConfigErrorCode = "invalid_config";

// The fixed order in which overrides are checked. The first invalid key is the
// one the error names.
const CONFIG_KEYS = [
  "gsm7Septets",
  "ucs2Units",
  "replyDeadlineMs",
  "sessionLifetimeMs",
] as const;

/**
 * Merges `overrides` over `DEFAULT_PROTOCOL_CONFIG`.
 *
 * A key that is absent or `undefined` keeps its default. Any other value must
 * be a positive integer. The keys are checked in the order `gsm7Septets`,
 * `ucs2Units`, `replyDeadlineMs`, `sessionLifetimeMs`, and the first invalid
 * one gives an `invalid_config` error whose `field` names it. Unknown keys are
 * ignored and not copied. Always returns a fresh object.
 */
export function resolveConfig(
  overrides?: ProtocolConfigOverrides,
): Result<ProtocolConfig, ErrorValue<ConfigErrorCode>> {
  // A null reaching here through a cast is treated as no overrides.
  const source: ProtocolConfigOverrides = overrides ?? {};
  const resolved: Record<(typeof CONFIG_KEYS)[number], number> = {
    gsm7Septets: DEFAULT_PROTOCOL_CONFIG.gsm7Septets,
    ucs2Units: DEFAULT_PROTOCOL_CONFIG.ucs2Units,
    replyDeadlineMs: DEFAULT_PROTOCOL_CONFIG.replyDeadlineMs,
    sessionLifetimeMs: DEFAULT_PROTOCOL_CONFIG.sessionLifetimeMs,
  };

  for (const key of CONFIG_KEYS) {
    const value: unknown = source[key];
    if (value === undefined) continue;
    if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) {
      return err(
        errorValue("invalid_config", `Override "${key}" must be a positive integer.`, {
          field: key,
        }),
      );
    }
    resolved[key] = value;
  }

  return ok(resolved);
}
