export { PERSONA_SCHEMA_VERSION, personaPhoneConfig, validatePersona } from "./schema.js";
export type {
  Goal,
  NetworkLabel,
  Persona,
  PersonaBehaviour,
  PersonaBody,
  PersonaErrorCode,
  PersonaLens,
  PersonaVoice,
  RedialTrigger,
} from "./schema.js";

export type { ChatMessage, LlmClient, LlmErrorCode, LlmRequest, LlmResponse } from "./llm.js";

export type { Repair } from "./json-extract.js";

export { INPUT_ALIASES, NEST_KEYS, THOUGHT_ALIASES, normalizeAction } from "./normalize.js";
export type {
  CallerAction,
  NormalizedAction,
  NormalizeErrorCode,
  NormalizeLimits,
} from "./normalize.js";

export { normalizeReport } from "./normalize-report.js";
export type { NormalizedReport, RawComplaint, ReportNormalizeLimits } from "./normalize-report.js";

export { buildDecisionMessages, buildReportMessages, buildRepairMessage } from "./prompts.js";

export { DEFAULT_VISIT_OPTIONS, resolveVisitOptions, runVisit } from "./visit.js";
export type {
  CallerStepAction,
  DecisionFailure,
  DecisionMeta,
  TraceStep,
  VisitErrorCode,
  VisitOptions,
  VisitOutcome,
  VisitTrace,
} from "./visit.js";

export { DEFAULT_REPORT_OPTIONS, draftReport, resolveReportOptions } from "./report.js";
export type { DraftReport, EvidenceItemLike, ReportOptions } from "./report.js";
