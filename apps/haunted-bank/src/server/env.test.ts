import { describe, expect, it } from "vitest";
import { DEFAULT_BANK_CONFIG } from "../engine/config.js";
import { DEFAULT_PORT, loadServiceConfig } from "./env.js";

describe("loadServiceConfig defaults", () => {
  it("uses defaults when nothing is set", () => {
    const result = loadServiceConfig({});
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.defaultMode).toBe("fixed");
    expect(result.value.port).toBe(DEFAULT_PORT);
    expect(result.value.production).toBe(false);
    expect(result.value.bank.slowDelayMs).toBe(DEFAULT_BANK_CONFIG.slowDelayMs);
  });

  it("treats empty and whitespace values as unset", () => {
    const result = loadServiceConfig({ BANK_MODE: "", PORT: "  ", SLOW_DELAY_MS: "", NODE_ENV: "" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.defaultMode).toBe("fixed");
    expect(result.value.port).toBe(DEFAULT_PORT);
  });
});

describe("loadServiceConfig valid values", () => {
  it("reads every variable", () => {
    const result = loadServiceConfig({
      BANK_MODE: "broken",
      PORT: "8080",
      SLOW_DELAY_MS: "15000",
      NODE_ENV: "production",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.defaultMode).toBe("broken");
    expect(result.value.port).toBe(8080);
    expect(result.value.bank.slowDelayMs).toBe(15000);
    expect(result.value.production).toBe(true);
  });

  it("accepts the port bounds", () => {
    for (const port of ["1", "65535"]) {
      expect(loadServiceConfig({ PORT: port }).ok).toBe(true);
    }
  });

  it("treats other NODE_ENV values as not production", () => {
    const result = loadServiceConfig({ NODE_ENV: "development" });
    expect(result.ok && result.value.production).toBe(false);
  });
});

describe("loadServiceConfig invalid values", () => {
  const cases: readonly (readonly [string, string])[] = [
    ["BANK_MODE", "zzbogus77"],
    ["BANK_MODE", "BROKEN"],
    ["PORT", "0"],
    ["PORT", "65536"],
    ["PORT", "port8080x"],
    ["PORT", "80.5"],
    ["PORT", "-1"],
    ["SLOW_DELAY_MS", "0"],
    ["SLOW_DELAY_MS", "-5"],
    ["SLOW_DELAY_MS", "slow99x"],
    ["SLOW_DELAY_MS", "1.5"],
  ];

  for (const [name, value] of cases) {
    it(`rejects ${name}=${value}, naming the variable and not the value`, () => {
      const result = loadServiceConfig({ [name]: value });
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.error.code).toBe("invalid_env");
      expect(result.error.field).toBe(name);
      expect(result.error.message).toContain(name);
      expect(JSON.stringify(result.error)).not.toContain(value);
    });
  }
});
