import { DEFAULT_PROTOCOL_CONFIG } from "@ghost-callers/protocol";
import { describe, expect, it } from "vitest";
import { isSyntheticPhoneNumber, validatePhoneConfig } from "./config.js";
import type { PhoneConfig } from "./config.js";
import { BUILT_IN_NETWORK_PROFILES } from "./network.js";

const valid: PhoneConfig = {
  seed: 42,
  phoneNumber: "+2348000000001",
  serviceCode: "*919#",
  network: BUILT_IN_NETWORK_PROFILES["2G-Weak"],
  human: { readingWpm: 120, keypressSeconds: 1.5 },
};

const errorOf = (config: PhoneConfig) => {
  const result = validatePhoneConfig(config);
  if (result.ok) throw new Error("expected an error");
  return result.error;
};

describe("validatePhoneConfig", () => {
  it("resolves a valid config, keeping the seed and applying protocol defaults", () => {
    const result = validatePhoneConfig(valid);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.seed).toBe(42);
    expect(result.value.phoneNumber).toBe("+2348000000001");
    expect(result.value.protocolConfig).toEqual(DEFAULT_PROTOCOL_CONFIG);
  });

  it("returns the error of each single invalid piece", () => {
    expect(errorOf({ ...valid, seed: -1 }).code).toBe("invalid_seed");
    expect(errorOf({ ...valid, network: { ...valid.network, latencyMs: -1 } }).code).toBe(
      "invalid_network_profile",
    );
    expect(errorOf({ ...valid, human: { ...valid.human, readingWpm: 0 } }).code).toBe(
      "invalid_human_profile",
    );
    expect(errorOf({ ...valid, protocol: { replyDeadlineMs: -5 } }).code).toBe("invalid_config");
    expect(errorOf({ ...valid, phoneNumber: "not-a-number" }).code).toBe("invalid_phone_number");
  });

  it("returns the earlier error when two pieces are invalid", () => {
    const badNetwork = { ...valid.network, latencyMs: -1 };
    const badHuman = { ...valid.human, readingWpm: 0 };
    expect(errorOf({ ...valid, seed: 1.5, network: badNetwork }).code).toBe("invalid_seed");
    expect(errorOf({ ...valid, network: badNetwork, human: badHuman }).code).toBe(
      "invalid_network_profile",
    );
    expect(errorOf({ ...valid, human: badHuman, protocol: { replyDeadlineMs: -5 } }).code).toBe(
      "invalid_human_profile",
    );
    expect(errorOf({ ...valid, protocol: { replyDeadlineMs: -5 }, serviceCode: "bad" }).code).toBe(
      "invalid_config",
    );
    expect(errorOf({ ...valid, serviceCode: "bad", phoneNumber: "+2348000000100" }).code).toBe(
      "invalid_service_code",
    );
  });

  it("accepts both ends of the synthetic MSISDN range", () => {
    expect(validatePhoneConfig({ ...valid, phoneNumber: "+2348000000001" }).ok).toBe(true);
    expect(validatePhoneConfig({ ...valid, phoneNumber: "+2348000000099" }).ok).toBe(true);
  });

  it("rejects numbers just outside the synthetic range with invalid_msisdn", () => {
    for (const phoneNumber of ["+2348000000000", "+2348000000100"]) {
      const error = errorOf({ ...valid, phoneNumber });
      expect(error.code).toBe("invalid_msisdn");
      expect(error.field).toBe("phoneNumber");
    }
  });

  it("returns the protocol's invalid_service_code for a bad serviceCode", () => {
    const error = errorOf({ ...valid, serviceCode: "919" });
    expect(error.code).toBe("invalid_service_code");
  });
});

describe("isSyntheticPhoneNumber", () => {
  it("matches exactly the synthetic range", () => {
    expect(isSyntheticPhoneNumber("+2348000000050")).toBe(true);
    expect(isSyntheticPhoneNumber("+2348000000000")).toBe(false);
    expect(isSyntheticPhoneNumber("+2348000000100")).toBe(false);
  });
});
