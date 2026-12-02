// Unit tests for config.ts: the default protocol config, its metadata and
// resolveConfig. They cover Requirements 14.1 (default values), 14.2 (the
// session lifetime is labelled an assumption), 14.3 (overrides merge over the
// defaults), 14.4 and 14.8 (a non-positive-integer override gives
// invalid_config naming the first bad field in a fixed order), 14.6 and 14.7
// (the default screen ceilings equal DEFAULT_SCREEN_LIMITS). The file sits next
// to its module as <module>.test.ts, per Requirement 1.9.

import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_PROTOCOL_CONFIG,
  PROTOCOL_CONFIG_METADATA,
  resolveConfig,
} from "./config.js";
import type { ProtocolConfig, ProtocolConfigOverrides } from "./config.js";
import { DEFAULT_SCREEN_LIMITS, measureScreen } from "./screen.js";
import {
  firstInvalidConfigKey,
  invalidProtocolConfigOverrides,
  propertyParams,
  protocolConfigOverrides,
} from "./testing/generators.js";

/** The four config fields in the order resolveConfig checks them. */
const FIELDS = ["gsm7Septets", "ucs2Units", "replyDeadlineMs", "sessionLifetimeMs"] as const;

/** Values that are not positive integers. */
const INVALID_NUMBERS: readonly number[] = [0, -1, 1.5, NaN, Infinity, -Infinity];

/** Builds overrides from values of any type, the way a careless caller could. */
const castOverrides = (value: unknown): ProtocolConfigOverrides =>
  value as ProtocolConfigOverrides;

/** Resolves overrides and returns the config, failing the test on an error. */
const resolveOk = (overrides?: ProtocolConfigOverrides): ProtocolConfig => {
  const result = resolveConfig(overrides);
  if (!result.ok) throw new Error(`expected an ok result, got ${result.error.code}`);
  return result.value;
};

describe("DEFAULT_PROTOCOL_CONFIG", () => {
  it("holds 182, 80, 10000 and 180000", () => {
    expect(DEFAULT_PROTOCOL_CONFIG.gsm7Septets).toBe(182);
    expect(DEFAULT_PROTOCOL_CONFIG.ucs2Units).toBe(80);
    expect(DEFAULT_PROTOCOL_CONFIG.replyDeadlineMs).toBe(10000);
    expect(DEFAULT_PROTOCOL_CONFIG.sessionLifetimeMs).toBe(180000);
  });

  it("has exactly the four config keys", () => {
    expect(Object.keys(DEFAULT_PROTOCOL_CONFIG).sort()).toEqual([...FIELDS].sort());
  });

  it("takes its screen ceilings from DEFAULT_SCREEN_LIMITS", () => {
    expect(DEFAULT_PROTOCOL_CONFIG.gsm7Septets).toBe(DEFAULT_SCREEN_LIMITS.gsm7Septets);
    expect(DEFAULT_PROTOCOL_CONFIG.ucs2Units).toBe(DEFAULT_SCREEN_LIMITS.ucs2Units);
  });
});

describe("PROTOCOL_CONFIG_METADATA", () => {
  it("names sessionLifetimeMs as the only assumption", () => {
    expect(PROTOCOL_CONFIG_METADATA.assumptions).toEqual(["sessionLifetimeMs"]);
  });
});

describe("resolveConfig", () => {
  describe("defaults", () => {
    it.each([
      ["no argument", undefined],
      ["an empty object", {}],
    ] as Array<[string, ProtocolConfigOverrides | undefined]>)(
      "returns the defaults for %s",
      (_label, overrides) => {
        const config = resolveOk(overrides);

        expect(config).toStrictEqual({ ...DEFAULT_PROTOCOL_CONFIG });
      },
    );

    it("returns a fresh object, not the shared default", () => {
      const config = resolveOk();

      expect(config).not.toBe(DEFAULT_PROTOCOL_CONFIG);
      expect(config).toEqual(DEFAULT_PROTOCOL_CONFIG);
      expect(resolveOk()).not.toBe(config);
    });

    it("lets the caller change the result without changing the defaults", () => {
      const config = resolveOk() as { -readonly [K in keyof ProtocolConfig]: ProtocolConfig[K] };
      config.gsm7Septets = 1;

      expect(DEFAULT_PROTOCOL_CONFIG.gsm7Septets).toBe(182);
      expect(resolveOk().gsm7Septets).toBe(182);
    });

    it("treats a null overrides argument as no overrides", () => {
      expect(resolveOk(castOverrides(null))).toEqual(DEFAULT_PROTOCOL_CONFIG);
    });
  });

  describe("merging overrides", () => {
    it("keeps the other defaults for a partial override", () => {
      expect(resolveOk({ replyDeadlineMs: 5000 })).toStrictEqual({
        gsm7Septets: 182,
        ucs2Units: 80,
        replyDeadlineMs: 5000,
        sessionLifetimeMs: 180000,
      });
    });

    it("applies each field on its own", () => {
      for (const field of FIELDS) {
        const config = resolveOk({ [field]: 7 });

        for (const other of FIELDS) {
          expect(config[other]).toBe(other === field ? 7 : DEFAULT_PROTOCOL_CONFIG[other]);
        }
      }
    });

    it("applies all four overrides", () => {
      expect(
        resolveOk({
          gsm7Septets: 100,
          ucs2Units: 50,
          replyDeadlineMs: 2000,
          sessionLifetimeMs: 60000,
        }),
      ).toStrictEqual({
        gsm7Septets: 100,
        ucs2Units: 50,
        replyDeadlineMs: 2000,
        sessionLifetimeMs: 60000,
      });
    });

    it("keeps the default for a key whose value is undefined", () => {
      expect(resolveOk({ ucs2Units: undefined })).toStrictEqual({ ...DEFAULT_PROTOCOL_CONFIG });
      expect(resolveOk({ ucs2Units: undefined, gsm7Septets: 9 }).gsm7Septets).toBe(9);
    });

    it("accepts 1 and Number.MAX_SAFE_INTEGER", () => {
      const config = resolveOk({
        gsm7Septets: 1,
        ucs2Units: Number.MAX_SAFE_INTEGER,
        replyDeadlineMs: 1,
        sessionLifetimeMs: Number.MAX_SAFE_INTEGER,
      });

      expect(config.gsm7Septets).toBe(1);
      expect(config.ucs2Units).toBe(Number.MAX_SAFE_INTEGER);
      expect(config.replyDeadlineMs).toBe(1);
      expect(config.sessionLifetimeMs).toBe(Number.MAX_SAFE_INTEGER);
    });

    it("ignores unknown keys and leaves them out of the result", () => {
      const config = resolveOk(castOverrides({ replyDeadlineMs: 5000, colour: "red", extra: 1 }));

      expect(config).toStrictEqual({ ...DEFAULT_PROTOCOL_CONFIG, replyDeadlineMs: 5000 });
      expect(Object.keys(config).sort()).toEqual([...FIELDS].sort());
    });

    it("gives a config that measureScreen accepts as screen limits", () => {
      const config = resolveOk({ gsm7Septets: 10, ucs2Units: 5 });

      expect(measureScreen("a".repeat(10), config).overLimit).toBe(false);
      const over = measureScreen("a".repeat(11), config);
      expect(over.overLimit).toBe(true);
      expect(over.limit).toBe(10);
      expect(measureScreen("\u20a6".repeat(6), config).limit).toBe(5);
    });
  });

  describe("invalid overrides", () => {
    const cases = FIELDS.flatMap((field) =>
      INVALID_NUMBERS.map((value): [string, number] => [field, value]),
    );

    it.each(cases)("rejects %s = %s with invalid_config naming the field", (field, value) => {
      const result = resolveConfig({ [field]: value });

      if (result.ok) throw new Error("expected an error result");
      expect(result.error.code).toBe("invalid_config");
      expect(result.error.field).toBe(field);
    });

    it.each([
      ["a numeric string", "5"],
      ["null", null],
      ["a boolean", true],
      ["an object", {}],
    ] as Array<[string, unknown]>)("rejects %s", (_label, value) => {
      for (const field of FIELDS) {
        const result = resolveConfig(castOverrides({ [field]: value }));

        if (result.ok) throw new Error("expected an error result");
        expect(result.error.code).toBe("invalid_config");
        expect(result.error.field).toBe(field);
      }
    });

    it("names the first invalid field in the fixed order, not the object order", () => {
      const reversed = resolveConfig({ ucs2Units: 0, gsm7Septets: -1 });
      if (reversed.ok) throw new Error("expected an error result");
      expect(reversed.error.field).toBe("gsm7Septets");

      const later = resolveConfig({ sessionLifetimeMs: 1.5, replyDeadlineMs: NaN });
      if (later.ok) throw new Error("expected an error result");
      expect(later.error.field).toBe("replyDeadlineMs");

      const middle = resolveConfig({
        sessionLifetimeMs: 0,
        replyDeadlineMs: 10,
        ucs2Units: Infinity,
      });
      if (middle.ok) throw new Error("expected an error result");
      expect(middle.error.field).toBe("ucs2Units");
    });

    it("skips a valid earlier field and names the invalid later one", () => {
      const result = resolveConfig({ gsm7Septets: 100, ucs2Units: 50, replyDeadlineMs: 0 });

      if (result.ok) throw new Error("expected an error result");
      expect(result.error.field).toBe("replyDeadlineMs");
    });

    it("returns an error value with exactly code, message and field", () => {
      const result = resolveConfig({ ucs2Units: 0 });

      if (result.ok) throw new Error("expected an error result");
      expect(Object.keys(result.error).sort()).toEqual(["code", "field", "message"]);
      expect(typeof result.error.message).toBe("string");
      expect(result.error.message.length).toBeGreaterThan(0);
    });

    it("returns an error value that survives a JSON round trip", () => {
      const result = resolveConfig({ replyDeadlineMs: -1 });

      if (result.ok) throw new Error("expected an error result");
      expect(JSON.parse(JSON.stringify(result.error))).toEqual(result.error);
    });

    it("does not put the supplied value in the message", () => {
      const markers: unknown[] = [-98765432, 12345678.5, "QX7ECHOMARK", 98765432.25];

      for (const marker of markers) {
        const result = resolveConfig(castOverrides({ gsm7Septets: marker }));

        if (result.ok) throw new Error("expected an error result");
        expect(result.error.message).not.toContain(String(marker));
        expect(JSON.stringify(result.error)).not.toContain(String(marker));
      }
    });
  });
});

describe("resolveConfig properties", () => {
  // Feature: ussd-protocol, Property 28: Config override merge
  // Validates: Requirements 14.3
  it("Property 28: merges positive-integer overrides over the defaults", () => {
    const keys = ["gsm7Septets", "ucs2Units", "replyDeadlineMs", "sessionLifetimeMs"] as const;

    fc.assert(
      fc.property(protocolConfigOverrides, (overrides) => {
        const before = structuredClone(overrides);

        const result = resolveConfig(overrides);

        expect(result.ok).toBe(true);
        if (!result.ok) return;
        const config = result.value;

        for (const key of keys) {
          const override = overrides[key];
          if (Object.hasOwn(overrides, key) && override !== undefined) {
            expect(config[key]).toBe(override);
          } else {
            expect(config[key]).toBe(DEFAULT_PROTOCOL_CONFIG[key]);
          }
        }

        expect(Object.keys(config).sort()).toEqual([...keys].sort());
        expect(config).not.toBe(DEFAULT_PROTOCOL_CONFIG);
        expect(overrides).toStrictEqual(before);
        expect(measureScreen("abc", config).limit).toBe(config.gsm7Septets);
      }),
      propertyParams,
    );
  });

  // Feature: ussd-protocol, Property 29: Config rejects invalid overrides, naming the first in order
  // Validates: Requirements 14.4, 14.8
  it("Property 29: rejects invalid overrides, naming the first invalid field in order", () => {
    fc.assert(
      fc.property(invalidProtocolConfigOverrides, (overrides) => {
        const before = structuredClone(overrides);
        const expected = firstInvalidConfigKey(overrides);
        expect(expected).toBeDefined();
        if (expected === undefined) return;

        const result = resolveConfig(overrides);

        expect(result.ok).toBe(false);
        if (result.ok) return;
        expect(result.error.code).toBe("invalid_config");
        expect(result.error.field).toBe(expected);
        expect(Object.keys(result.error).sort()).toEqual(["code", "field", "message"]);
        expect(result.error.message.length).toBeGreaterThan(0);

        // No echo: only check values whose string form is long enough that a
        // match can't come from the fixed message text by coincidence.
        const offending = String(overrides[expected]);
        if (offending.length >= 4) {
          expect(result.error.message).not.toContain(offending);
        }

        expect(overrides).toStrictEqual(before);
      }),
      propertyParams,
    );
  });

  // Feature: ussd-protocol, Property 29: Config rejects invalid overrides, naming the first in order
  // Validates: Requirements 14.4, 14.8
  it("Property 29: names exactly the one field made invalid in a valid override set", () => {
    fc.assert(
      fc.property(
        protocolConfigOverrides,
        fc.constantFrom(...FIELDS),
        fc.constantFrom(0, -1, 1.5, NaN, Infinity, -Infinity, -0),
        (valid, key, badValue) => {
          const overrides: ProtocolConfigOverrides = { ...valid, [key]: badValue };

          const result = resolveConfig(overrides);

          expect(result.ok).toBe(false);
          if (result.ok) return;
          expect(result.error.code).toBe("invalid_config");
          expect(result.error.field).toBe(key);
        },
      ),
      propertyParams,
    );
  });
});
