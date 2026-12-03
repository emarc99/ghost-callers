// prng
export { createPrng, nextDraw } from "./prng.js";
export type { Prng, PrngErrorCode } from "./prng.js";

// network
export {
  BUILT_IN_NETWORK_PROFILE_METADATA,
  BUILT_IN_NETWORK_PROFILES,
  computeDropped,
  computeNetworkMs,
  resolveNetworkProfile,
} from "./network.js";
export type {
  NetworkProfile,
  NetworkProfileErrorCode,
  NetworkProfileMetadata,
} from "./network.js";

// human
export {
  pageCount,
  readingTime,
  readTypeTime,
  resolveHumanProfile,
  scrollOverhead,
  typingTime,
  wordCount,
} from "./human.js";
export type { HumanProfile, HumanProfileErrorCode, LargeTextMode } from "./human.js";

// config
export { isSyntheticPhoneNumber, validatePhoneConfig } from "./config.js";
export type { PhoneConfig, PhoneConfigErrorCode, ValidatedPhoneConfig } from "./config.js";

// session
export { dial, redial, sendInput } from "./session.js";
export type {
  Gateway,
  GatewayResponse,
  SessionErrorCode,
  SessionState,
  SessionStatus,
  StepOutcome,
  StepRecord,
} from "./session.js";
