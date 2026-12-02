import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { DEFAULT_PROTOCOL_CONFIG, resolveConfig } from "./config.js";
import type { ProtocolConfig } from "./config.js";
import {
  invalidDuration,
  propertyParams,
  protocolConfig,
  validDuration,
} from "./testing/generators.js";
import { checkReplyDeadline, checkSessionLifetime } from "./timing.js";

// Values that are not valid durations. -98765432 is a distinctive marker: it
// must never appear in an error message.
const INVALID_DURATIONS: readonly number[] = [
  -1,
  -0.0001,
  -98765432,
  Infinity,
  -Infinity,
  NaN,
];

const checks = [
  ["checkReplyDeadline", checkReplyDeadline],
  ["checkSessionLifetime", checkSessionLifetime],
] as const;

function customConfig(): ProtocolConfig {
  const resolved = resolveConfig({ replyDeadlineMs: 5, sessionLifetimeMs: 7 });
  if (!resolved.ok) throw new Error("resolveConfig failed for a valid override");
  return resolved.value;
}

describe("checkReplyDeadline", () => {
  const config = DEFAULT_PROTOCOL_CONFIG;

  const lateFor = (durationMs: number): boolean => {
    const result = checkReplyDeadline(durationMs, config);
    if (!result.ok) throw new Error(`unexpected error: ${result.error.code}`);
    return result.value.late;
  };

  it("treats 0 ms and -0 as on time", () => {
    expect(lateFor(0)).toBe(false);
    expect(lateFor(-0)).toBe(false);
  });

  it("treats exactly 10000 ms as on time and 10001 ms as late", () => {
    expect(lateFor(9999)).toBe(false);
    expect(lateFor(10000)).toBe(false);
    expect(lateFor(10001)).toBe(true);
  });

  it("allows non-integer durations", () => {
    expect(lateFor(10000.5)).toBe(true);
    expect(lateFor(Number.MIN_VALUE)).toBe(false);
  });

  it("treats the largest finite duration as late", () => {
    expect(lateFor(Number.MAX_VALUE)).toBe(true);
  });

  it("honours a custom reply deadline", () => {
    const custom = customConfig();
    const result5 = checkReplyDeadline(5, custom);
    const result6 = checkReplyDeadline(6, custom);
    if (!result5.ok || !result6.ok) throw new Error("expected ok results");
    expect(result5.value.late).toBe(false);
    expect(result6.value.late).toBe(true);
  });

  it("returns invalid_duration for negative, infinite and NaN durations", () => {
    for (const duration of INVALID_DURATIONS) {
      const result = checkReplyDeadline(duration, config);
      if (result.ok) throw new Error(`expected an error for ${String(duration)}`);
      expect(result.error.code).toBe("invalid_duration");
    }
  });
});

describe("checkSessionLifetime", () => {
  const config = DEFAULT_PROTOCOL_CONFIG;

  const expiredFor = (elapsedMs: number): boolean => {
    const result = checkSessionLifetime(elapsedMs, config);
    if (!result.ok) throw new Error(`unexpected error: ${result.error.code}`);
    return result.value.expired;
  };

  it("treats 0 ms and -0 as alive", () => {
    expect(expiredFor(0)).toBe(false);
    expect(expiredFor(-0)).toBe(false);
  });

  it("treats exactly 180000 ms as alive and 180001 ms as expired", () => {
    expect(expiredFor(179999)).toBe(false);
    expect(expiredFor(180000)).toBe(false);
    expect(expiredFor(180001)).toBe(true);
  });

  it("allows non-integer durations", () => {
    expect(expiredFor(180000.5)).toBe(true);
    expect(expiredFor(Number.MIN_VALUE)).toBe(false);
  });

  it("treats the largest finite duration as expired", () => {
    expect(expiredFor(Number.MAX_VALUE)).toBe(true);
  });

  it("honours a custom session lifetime", () => {
    const custom = customConfig();
    const result7 = checkSessionLifetime(7, custom);
    const result8 = checkSessionLifetime(8, custom);
    if (!result7.ok || !result8.ok) throw new Error("expected ok results");
    expect(result7.value.expired).toBe(false);
    expect(result8.value.expired).toBe(true);
  });

  it("returns invalid_duration for negative, infinite and NaN durations", () => {
    for (const duration of INVALID_DURATIONS) {
      const result = checkSessionLifetime(duration, config);
      if (result.ok) throw new Error(`expected an error for ${String(duration)}`);
      expect(result.error.code).toBe("invalid_duration");
    }
  });
});

describe("timing checks together", () => {
  it("use different limits: 15000 ms is late but the session is still alive", () => {
    const reply = checkReplyDeadline(15000, DEFAULT_PROTOCOL_CONFIG);
    const session = checkSessionLifetime(15000, DEFAULT_PROTOCOL_CONFIG);
    if (!reply.ok || !session.ok) throw new Error("expected ok results");
    expect(reply.value.late).toBe(true);
    expect(session.value.expired).toBe(false);
  });

  describe.each(checks)("%s error value", (_name, check) => {
    it("has exactly code and message, a non-empty message, and no duration", () => {
      for (const duration of INVALID_DURATIONS) {
        const result = check(duration, DEFAULT_PROTOCOL_CONFIG);
        if (result.ok) throw new Error(`expected an error for ${String(duration)}`);
        expect(Object.keys(result.error).sort()).toEqual(["code", "message"]);
        expect(result.error.message.length).toBeGreaterThan(0);
        expect(result.error.message).not.toContain(String(duration));
        expect(result.error.message).not.toContain("98765432");
      }
    });

    it("survives a JSON round trip", () => {
      const result = check(-98765432, DEFAULT_PROTOCOL_CONFIG);
      if (result.ok) throw new Error("expected an error");
      expect(JSON.parse(JSON.stringify(result.error))).toEqual(result.error);
    });

    it("returns invalid_duration for non-number values without throwing", () => {
      const smuggled: readonly unknown[] = ["5", null, undefined];
      for (const value of smuggled) {
        const call = (): ReturnType<typeof check> =>
          check(value as number, DEFAULT_PROTOCOL_CONFIG);
        expect(call).not.toThrow();
        const result = call();
        if (result.ok) throw new Error(`expected an error for ${String(value)}`);
        expect(result.error.code).toBe("invalid_duration");
      }
    });
  });
});

describe("timing properties", () => {
  // Feature: ussd-protocol, Property 30: Timing boundary comparison
  // Validates: Requirements 15.1, 15.2
  it("reports late and expired exactly when the duration is greater than the limit", () => {
    fc.assert(
      fc.property(
        fc.tuple(
          protocolConfig,
          validDuration,
          fc.constantFrom("reply" as const, "session" as const),
          fc.constantFrom(-1, 0, 1),
          fc.boolean(),
        ),
        ([config, freeDuration, limit, delta, useBoundary]) => {
          const boundaryLimit =
            limit === "reply" ? config.replyDeadlineMs : config.sessionLifetimeMs;
          const duration = useBoundary ? Math.max(0, boundaryLimit + delta) : freeDuration;

          const reply = checkReplyDeadline(duration, config);
          const session = checkSessionLifetime(duration, config);
          if (!reply.ok || !session.ok) return false;
          return (
            reply.value.late === duration > config.replyDeadlineMs &&
            session.value.expired === duration > config.sessionLifetimeMs
          );
        },
      ),
      propertyParams,
    );
  });

  // Feature: ussd-protocol, Property 30: Timing boundary comparison
  // Validates: Requirements 15.1, 15.2
  it("treats exactly the limit as on time and the limit plus 1 as late or expired", () => {
    fc.assert(
      fc.property(protocolConfig, (config) => {
        const atReply = checkReplyDeadline(config.replyDeadlineMs, config);
        const pastReply = checkReplyDeadline(config.replyDeadlineMs + 1, config);
        const atSession = checkSessionLifetime(config.sessionLifetimeMs, config);
        const pastSession = checkSessionLifetime(config.sessionLifetimeMs + 1, config);
        if (!atReply.ok || !pastReply.ok || !atSession.ok || !pastSession.ok) return false;
        return (
          atReply.value.late === false &&
          pastReply.value.late === true &&
          atSession.value.expired === false &&
          pastSession.value.expired === true
        );
      }),
      propertyParams,
    );
  });

  // Feature: ussd-protocol, Property 31: Timing rejects invalid durations
  // Validates: Requirements 15.3
  it("rejects negative, infinite and NaN durations with invalid_duration under any config", () => {
    // The invalid-duration generator excludes -0 on purpose, because -0 is a
    // valid duration (it counts as zero). Pin that boundary here.
    const negativeZero = checkReplyDeadline(-0, DEFAULT_PROTOCOL_CONFIG);
    if (!negativeZero.ok) throw new Error("expected -0 to be a valid duration");
    expect(negativeZero.value.late).toBe(false);

    fc.assert(
      fc.property(fc.tuple(protocolConfig, invalidDuration), ([config, d]) => {
        const echo = String(d);
        for (const check of [checkReplyDeadline, checkSessionLifetime]) {
          for (const used of [config, DEFAULT_PROTOCOL_CONFIG]) {
            const result = check(d, used);
            if (result.ok) return false;
            const { error } = result;
            if (error.code !== "invalid_duration") return false;
            if (Object.keys(error).sort().join(",") !== "code,message") return false;
            if (error.message.length === 0) return false;
            if (echo.length >= 4 && error.message.includes(echo)) return false;
          }
        }
        return true;
      }),
      propertyParams,
    );
  });
});
