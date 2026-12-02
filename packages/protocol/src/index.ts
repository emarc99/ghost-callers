// Public entry of @ghost-callers/protocol. This is the only module other
// packages import from. It re-exports the public surface of the source
// modules in this folder, one group per module. It never re-exports anything
// from src/testing/, and no .test.js specifier appears here, so the shared
// test generators stay out of the public API and the build.

// result
export { err, errorValue, ok } from "./result.js";
export type { ErrorValue, Result } from "./result.js";

// gsm7
export {
  GSM7_BASIC_SET,
  GSM7_EXTENSION_SET,
  isGsm7BasicCodePoint,
  isGsm7ExtensionCodePoint,
  isGsm7Text,
} from "./gsm7.js";

// request
export { decodeRequest, encodeRequest } from "./request.js";
export type { RequestDecodeErrorCode, UssdRequest } from "./request.js";

// text
export { parseText, serializeText } from "./text.js";
export type { TextSerializeErrorCode } from "./text.js";

// reply
export { formatReply, parseReply } from "./reply.js";
export type { ReplyKind, ReplyParseErrorCode, UssdReply } from "./reply.js";

// http
export { validateResponse } from "./http.js";
export type { HttpReply, ResponseValidationErrorCode } from "./http.js";

// screen
export { DEFAULT_SCREEN_LIMITS, measureReply, measureScreen } from "./screen.js";
export type { Encoding, ScreenLimits, ScreenMeasurement } from "./screen.js";

// config
export {
  DEFAULT_PROTOCOL_CONFIG,
  PROTOCOL_CONFIG_METADATA,
  resolveConfig,
} from "./config.js";
export type {
  ConfigErrorCode,
  ProtocolConfig,
  ProtocolConfigMetadata,
  ProtocolConfigOverrides,
} from "./config.js";

// timing
export { checkReplyDeadline, checkSessionLifetime } from "./timing.js";
export type {
  ReplyDeadlineResult,
  SessionLifetimeResult,
  TimingErrorCode,
} from "./timing.js";

// back
export { classifyInput, detectWayBack } from "./back.js";
export type { InputClass, WayBack } from "./back.js";
