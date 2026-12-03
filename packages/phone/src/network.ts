import { err, errorValue, ok } from "@ghost-callers/protocol";
import type { ErrorValue, Result } from "@ghost-callers/protocol";

/** A simulated network line. `networkCode` is a placeholder, never a real operator's code. */
export interface NetworkProfile {
  readonly name: string;
  readonly networkCode: string;
  /** Non-negative integer. */
  readonly latencyMs: number;
  /** Non-negative integer. */
  readonly jitterMs: number;
  /** Number from 0 to 1. */
  readonly dropProbability: number;
}

/** Applies to every built-in profile: the numbers are assumptions, the codes are placeholders. */
export interface NetworkProfileMetadata {
  readonly assumption: boolean;
  readonly networkCodeIsPlaceholder: boolean;
}

export const BUILT_IN_NETWORK_PROFILE_METADATA: NetworkProfileMetadata = Object.freeze({
  assumption: true,
  networkCodeIsPlaceholder: true,
});

export const BUILT_IN_NETWORK_PROFILES: Readonly<
  Record<"2G-Weak" | "2G-Rural" | "3G-Urban", NetworkProfile>
> = Object.freeze({
  "2G-Rural": Object.freeze({
    name: "2G-Rural",
    networkCode: "GHOST-2GR",
    latencyMs: 2200,
    jitterMs: 900,
    dropProbability: 0.15,
  }),
  "2G-Weak": Object.freeze({
    name: "2G-Weak",
    networkCode: "GHOST-2GW",
    latencyMs: 1200,
    jitterMs: 500,
    dropProbability: 0.07,
  }),
  "3G-Urban": Object.freeze({
    name: "3G-Urban",
    networkCode: "GHOST-3GU",
    latencyMs: 350,
    jitterMs: 120,
    dropProbability: 0.01,
  }),
});

export type NetworkProfileErrorCode = "invalid_network_profile";

const isNonEmptyString = (value: unknown): boolean =>
  typeof value === "string" && value.length > 0;

const isNonNegativeInteger = (value: unknown): boolean =>
  typeof value === "number" && Number.isInteger(value) && value >= 0;

const isProbability = (value: unknown): boolean =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1;

const CHECKS: readonly (readonly [
  field: keyof NetworkProfile,
  valid: (value: unknown) => boolean,
  message: string,
])[] = [
  ["name", isNonEmptyString, "The network profile name must be a non-empty string."],
  ["networkCode", isNonEmptyString, "The network code must be a non-empty string."],
  ["latencyMs", isNonNegativeInteger, "The latency must be a non-negative integer."],
  ["jitterMs", isNonNegativeInteger, "The jitter must be a non-negative integer."],
  ["dropProbability", isProbability, "The drop probability must be a number from 0 to 1."],
];

/**
 * Accepts a profile whose fields all pass, returning it unchanged. Otherwise
 * returns `invalid_network_profile` naming the first failing field in the order
 * name, networkCode, latencyMs, jitterMs, dropProbability.
 */
export function resolveNetworkProfile(
  profile: NetworkProfile,
): Result<NetworkProfile, ErrorValue<NetworkProfileErrorCode>> {
  const source = profile as unknown as Readonly<Record<string, unknown>> | null | undefined;
  for (const [field, valid, message] of CHECKS) {
    if (!valid(source?.[field])) {
      return err(errorValue("invalid_network_profile", message, { field }));
    }
  }
  return ok(profile);
}

/** `latencyMs` plus a deviation in [-jitterMs, +jitterMs) taken from `draw`, rounded, never below 0. */
export function computeNetworkMs(profile: NetworkProfile, draw: number): number {
  return Math.max(0, Math.round(profile.latencyMs + (2 * draw - 1) * profile.jitterMs));
}

/** True exactly when `draw` is less than `dropProbability`. */
export function computeDropped(profile: NetworkProfile, draw: number): boolean {
  return draw < profile.dropProbability;
}
