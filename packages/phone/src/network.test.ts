import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  BUILT_IN_NETWORK_PROFILES,
  computeDropped,
  computeNetworkMs,
  BUILT_IN_NETWORK_PROFILE_METADATA,
  resolveNetworkProfile,
} from "./network.js";
import type { NetworkProfile } from "./network.js";
import { arbDraw, arbValidNetworkProfile } from "./testing/arbitraries.js";

const valid: NetworkProfile = {
  name: "Test",
  networkCode: "GHOST-TEST",
  latencyMs: 100,
  jitterMs: 10,
  dropProbability: 0.5,
};

describe("built-in network profiles", () => {
  const rural = BUILT_IN_NETWORK_PROFILES["2G-Rural"];
  const weak = BUILT_IN_NETWORK_PROFILES["2G-Weak"];
  const urban = BUILT_IN_NETWORK_PROFILES["3G-Urban"];

  it("orders latency and drop probability rural > weak > urban", () => {
    expect(rural.latencyMs).toBeGreaterThan(weak.latencyMs);
    expect(weak.latencyMs).toBeGreaterThan(urban.latencyMs);
    expect(rural.dropProbability).toBeGreaterThan(weak.dropProbability);
    expect(weak.dropProbability).toBeGreaterThan(urban.dropProbability);
  });

  it("marks the numbers as assumptions and the codes as placeholders", () => {
    expect(BUILT_IN_NETWORK_PROFILE_METADATA).toEqual({
      assumption: true,
      networkCodeIsPlaceholder: true,
    });
  });

  it("are all valid", () => {
    for (const profile of [rural, weak, urban]) {
      expect(resolveNetworkProfile(profile)).toEqual({ ok: true, value: profile });
    }
  });
});

describe("resolveNetworkProfile", () => {
  it("accepts a valid profile unchanged", () => {
    expect(resolveNetworkProfile(valid)).toEqual({ ok: true, value: valid });
  });

  it.each([
    ["name", { name: "" }],
    ["networkCode", { networkCode: "" }],
    ["latencyMs", { latencyMs: -1 }],
    ["jitterMs", { jitterMs: 1.5 }],
    ["dropProbability", { dropProbability: 1.1 }],
  ] as const)("names %s when only that field is broken", (field, patch) => {
    const result = resolveNetworkProfile({ ...valid, ...patch });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("invalid_network_profile");
      expect(result.error.field).toBe(field);
    }
  });

  it("names the earliest broken field when several are broken", () => {
    const result = resolveNetworkProfile({ ...valid, latencyMs: -1, dropProbability: 2 });
    expect(!result.ok && result.error.field).toBe("latencyMs");
  });
});

// Feature: simulated-phone, Property 4: Simulated network timing and drop decisions follow the profile
describe("Property 4: network timing and drop decisions follow the profile", () => {
  const params = { numRuns: 100, seed: 4 };

  it("**Validates: Requirements 3.5, 3.6** networkMs is a bounded integer matching the formula", () => {
    fc.assert(
      fc.property(arbValidNetworkProfile, arbDraw, (profile, draw) => {
        const ms = computeNetworkMs(profile, draw);
        expect(Number.isInteger(ms)).toBe(true);
        expect(ms).toBeGreaterThanOrEqual(Math.max(0, profile.latencyMs - profile.jitterMs));
        expect(ms).toBeLessThanOrEqual(profile.latencyMs + profile.jitterMs);
        expect(ms).toBe(
          Math.max(0, Math.round(profile.latencyMs + (2 * draw - 1) * profile.jitterMs)),
        );
      }),
      params,
    );
  });

  it("**Validates: Requirements 3.7, 3.8** drops exactly when draw < dropProbability; 0 never, 1 always", () => {
    fc.assert(
      fc.property(arbValidNetworkProfile, arbDraw, (profile, draw) => {
        expect(computeDropped(profile, draw)).toBe(draw < profile.dropProbability);
        expect(computeDropped({ ...profile, dropProbability: 0 }, draw)).toBe(false);
        expect(computeDropped({ ...profile, dropProbability: 1 }, draw)).toBe(true);
      }),
      params,
    );
  });
});
