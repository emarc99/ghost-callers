import { DEFAULT_PROTOCOL_CONFIG } from "@ghost-callers/protocol";
import { describe, expect, it } from "vitest";
import { DEFAULT_BANK_CONFIG, resolveBankConfig } from "./config.js";

describe("resolveBankConfig", () => {
  it("has the documented bank defaults", () => {
    expect(DEFAULT_BANK_CONFIG.slowDelayMs).toBe(11000);
    expect(DEFAULT_BANK_CONFIG.fastDelayMs).toBe(0);
    expect(DEFAULT_BANK_CONFIG.duplicateWindowMs).toBe(600000);
    expect(DEFAULT_BANK_CONFIG.startingBalanceNaira).toBe(50000);
    expect(DEFAULT_BANK_CONFIG).toMatchObject(DEFAULT_PROTOCOL_CONFIG);
  });

  it("returns the defaults when no overrides are given", () => {
    const result = resolveBankConfig();
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value).toEqual(DEFAULT_BANK_CONFIG);
    const empty = resolveBankConfig({});
    expect(empty.ok && empty.value).toEqual(DEFAULT_BANK_CONFIG);
  });

  it("applies valid overrides", () => {
    const result = resolveBankConfig({ slowDelayMs: 5000, fastDelayMs: 1000, startingBalanceNaira: 1 });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.slowDelayMs).toBe(5000);
      expect(result.value.fastDelayMs).toBe(1000);
      expect(result.value.startingBalanceNaira).toBe(1);
    }
  });

  const invalid = [
    ["slowDelayMs", 0],
    ["fastDelayMs", 1001],
    ["duplicateWindowMs", -5],
    ["startingBalanceNaira", 1.5],
  ] as const;

  for (const [field, value] of invalid) {
    it(`rejects an invalid ${field}, naming the field and not the value`, () => {
      const result = resolveBankConfig({ [field]: value });
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe("invalid_config");
        expect(result.error.field).toBe(field);
        expect(result.error.message).toContain(field);
        expect(result.error.message).not.toContain(String(value));
      }
    });
  }

  it("rejects a non-number value", () => {
    const result = resolveBankConfig({ slowDelayMs: "11000" as unknown as number });
    expect(!result.ok && result.error.field).toBe("slowDelayMs");
  });

  it("names an invalid protocol field", () => {
    const result = resolveBankConfig({ replyDeadlineMs: -1 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.field).toBe("replyDeadlineMs");
  });
});
