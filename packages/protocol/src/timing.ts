// Timing_Check: compares a measured duration with the reply deadline and the
// session lifetime. Both limits come only from the `config` argument, so a
// per-network override is honoured and no default is repeated here.
//
// Pure, total and deterministic: no clock, no I/O. A duration that is negative,
// infinite or NaN gives an `invalid_duration` error. The message is fixed text
// and never contains the duration.
//
// This module imports ./result.js and ./config.js (types only).

import type { ProtocolConfig } from "./config.js";
import { err, errorValue, ok } from "./result.js";
import type { ErrorValue, Result } from "./result.js";

export interface ReplyDeadlineResult {
  /** True when the reply took longer than `replyDeadlineMs`. */
  readonly late: boolean;
}

export interface SessionLifetimeResult {
  /** True when the session ran longer than `sessionLifetimeMs`. */
  readonly expired: boolean;
}

export type TimingErrorCode = "invalid_duration";

// A duration is valid when it is finite and not negative. `-0 >= 0` is true,
// so `-0` counts as zero. Number.isFinite is false for NaN, the infinities and
// any non-number that reaches here through a cast.
const isValidDuration = (duration: number): boolean =>
  Number.isFinite(duration) && duration >= 0;

const invalidDuration = (): Result<never, ErrorValue<TimingErrorCode>> =>
  err(
    errorValue(
      "invalid_duration",
      "The duration must be a finite number that is not negative.",
    ),
  );

/**
 * Reports whether a reply took too long. A reply that took exactly
 * `config.replyDeadlineMs` is on time. A negative, infinite or NaN duration
 * gives an `invalid_duration` error.
 */
export function checkReplyDeadline(
  durationMs: number,
  config: ProtocolConfig,
): Result<ReplyDeadlineResult, ErrorValue<TimingErrorCode>> {
  if (!isValidDuration(durationMs)) return invalidDuration();
  return ok({ late: durationMs > config.replyDeadlineMs });
}

/**
 * Reports whether a session outlived its lifetime. A session of exactly
 * `config.sessionLifetimeMs` is still alive. A negative, infinite or NaN
 * duration gives an `invalid_duration` error.
 */
export function checkSessionLifetime(
  elapsedMs: number,
  config: ProtocolConfig,
): Result<SessionLifetimeResult, ErrorValue<TimingErrorCode>> {
  if (!isValidDuration(elapsedMs)) return invalidDuration();
  return ok({ expired: elapsedMs > config.sessionLifetimeMs });
}
