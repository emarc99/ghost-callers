import { decodeRequest, encodeRequest, err, errorValue, ok, resolveConfig } from "@ghost-callers/protocol";
import type {
  ConfigErrorCode,
  ErrorValue,
  ProtocolConfig,
  ProtocolConfigOverrides,
  RequestDecodeErrorCode,
  Result,
} from "@ghost-callers/protocol";
import { resolveHumanProfile } from "./human.js";
import type { HumanProfile, HumanProfileErrorCode } from "./human.js";
import { resolveNetworkProfile } from "./network.js";
import type { NetworkProfile, NetworkProfileErrorCode } from "./network.js";
import { createPrng } from "./prng.js";
import type { Prng, PrngErrorCode } from "./prng.js";

export interface PhoneConfig {
  readonly seed: number;
  readonly phoneNumber: string;
  readonly serviceCode: string;
  readonly network: NetworkProfile;
  readonly human: HumanProfile;
  readonly protocol?: ProtocolConfigOverrides;
}

/** The pieces already resolved once, so session code never re-validates them. */
export interface ValidatedPhoneConfig {
  /** The validated Seed, kept for sessionId generation. */
  readonly seed: number;
  readonly phoneNumber: string;
  readonly serviceCode: string;
  readonly network: NetworkProfile;
  readonly human: HumanProfile;
  readonly protocolConfig: ProtocolConfig;
  readonly prng: Prng;
}

export type PhoneConfigErrorCode =
  | PrngErrorCode
  | NetworkProfileErrorCode
  | HumanProfileErrorCode
  | ConfigErrorCode
  | RequestDecodeErrorCode
  | "invalid_msisdn";

// Exactly +2348000000001 to +2348000000099 (security.md).
const SYNTHETIC_PHONE_NUMBER_PATTERN = /^\+23480000000(0[1-9]|[1-9][0-9])$/;

/** True only for the synthetic range +2348000000001 to +2348000000099. */
export function isSyntheticPhoneNumber(value: string): boolean {
  return SYNTHETIC_PHONE_NUMBER_PATTERN.test(value);
}

/**
 * Validates a PhoneConfig in a fixed order: seed, network profile, human
 * profile, protocol overrides, serviceCode/phoneNumber shape (through
 * encodeRequest then decodeRequest), then the synthetic MSISDN range.
 * Returns the first error found.
 */
export function validatePhoneConfig(
  config: PhoneConfig,
): Result<ValidatedPhoneConfig, ErrorValue<PhoneConfigErrorCode>> {
  const prng = createPrng(config.seed);
  if (!prng.ok) return err(prng.error);

  const network = resolveNetworkProfile(config.network);
  if (!network.ok) return err(network.error);

  const human = resolveHumanProfile(config.human);
  if (!human.ok) return err(human.error);

  const protocolConfig = resolveConfig(config.protocol);
  if (!protocolConfig.ok) return err(protocolConfig.error);

  // Placeholder sessionId, networkCode and text are valid, so only the
  // serviceCode and phoneNumber checks can fail here.
  const decoded = decodeRequest(
    encodeRequest({
      sessionId: "shape-check",
      serviceCode: config.serviceCode,
      phoneNumber: config.phoneNumber,
      networkCode: "shape-check",
      text: "",
    }),
  );
  if (!decoded.ok) return err(decoded.error);

  if (!isSyntheticPhoneNumber(config.phoneNumber)) {
    return err(
      errorValue("invalid_msisdn", "The phoneNumber field is not in the synthetic test range.", {
        field: "phoneNumber",
      }),
    );
  }

  return ok({
    seed: config.seed,
    phoneNumber: config.phoneNumber,
    serviceCode: config.serviceCode,
    network: network.value,
    human: human.value,
    protocolConfig: protocolConfig.value,
    prng: prng.value,
  });
}
