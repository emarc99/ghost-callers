import { isSyntheticMsisdn } from "@ghost-callers/haunted-bank/engine";
import type { ErrorValue, Result } from "@ghost-callers/protocol";
import { err, errorValue, ok } from "@ghost-callers/protocol";
import type { RunReport } from "@ghost-callers/report";

export type RunErrorCode = "invalid_run";

/** One recorded fast-check result for a property of the Haunted Bank. Extra fields in the file are ignored. */
export interface PbtProperty {
  readonly property: number;
  readonly title: string;
  readonly evidenceKind: string;
  readonly fixed: "passed" | "failed";
  readonly broken: "passed" | "failed";
}

/** The recorded fast-check results (`apps/haunted-bank/results/pbt-broken-mode.json`). */
export interface PbtResults {
  readonly schemaVersion: 1;
  readonly seed: number;
  readonly numRuns: number;
  readonly properties: readonly PbtProperty[];
  readonly notCaughtByPbt: readonly string[];
}

type Rec = Readonly<Record<string, unknown>>;

const INVALID_RUN_MESSAGE = "run file has an invalid field";

const isRec = (value: unknown): value is Rec =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isStr = (value: unknown): value is string => typeof value === "string";
const isNonEmptyStr = (value: unknown): value is string => typeof value === "string" && value.length > 0;
const isNum = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const isBool = (value: unknown): value is boolean => typeof value === "boolean";
const isStrArray = (value: unknown): value is readonly string[] =>
  Array.isArray(value) && value.every(isStr);

const oneOf = (value: unknown, allowed: readonly string[]): boolean =>
  typeof value === "string" && allowed.includes(value);

const SESSION_STATUSES: readonly string[] = ["open", "ended", "dropped", "expired", "failed"];
const ACTION_KINDS: readonly string[] = ["dial", "redial", "input"];

/** True for an object with both a `schemaVersion` and a `trace` key. Never throws. */
export function looksLikeRun(value: unknown): boolean {
  try {
    return (
      typeof value === "object" &&
      value !== null &&
      !Array.isArray(value) &&
      Object.hasOwn(value, "schemaVersion") &&
      Object.hasOwn(value, "trace")
    );
  } catch {
    return false;
  }
}

const isEvidenceShaped = (value: unknown): boolean =>
  isRec(value) && isStr(value["id"]) && isStr(value["kind"]) && isStr(value["summary"]);

const isDebitShaped = (value: unknown): boolean =>
  isRec(value) &&
  isStr(value["id"]) &&
  isStr(value["phoneNumber"]) &&
  isStr(value["recipientAccount"]) &&
  isNum(value["amountNaira"]) &&
  isStr(value["sessionId"]);

/** Each rule returns the dotted path of its first failing field, or null when it holds. */
type Rule = (run: Rec) => string | null;

const rulePersona: Rule = (run) => {
  const persona = run["persona"];
  if (!isRec(persona)) return "persona";
  if (!isNonEmptyStr(persona["id"])) return "persona.id";
  if (!isNonEmptyStr(persona["name"])) return "persona.name";
  const phone = persona["phoneNumber"];
  if (!isStr(phone) || !isSyntheticMsisdn(phone)) return "persona.phoneNumber";
  const voice = persona["voice"];
  if (!isRec(voice)) return "persona.voice";
  const languages = voice["languages"];
  if (!isStrArray(languages) || languages.length === 0) return "persona.voice.languages";
  const lens = persona["lens"];
  if (!isRec(lens)) return "persona.lens";
  if (!isStrArray(lens["evidenceKinds"])) return "persona.lens.evidenceKinds";
  return null;
};

const rulePhoneConfig: Rule = (run) => {
  const config = run["phoneConfig"];
  if (!isRec(config)) return "phoneConfig";
  const human = config["human"];
  if (!isRec(human)) return "phoneConfig.human";
  if (!isNum(human["readingWpm"])) return "phoneConfig.human.readingWpm";
  const network = config["network"];
  if (!isRec(network)) return "phoneConfig.network";
  if (!isNum(network["latencyMs"])) return "phoneConfig.network.latencyMs";
  if (!isNum(network["jitterMs"])) return "phoneConfig.network.jitterMs";
  return null;
};

const ruleTarget: Rule = (run) => {
  const target = run["target"];
  if (!isRec(target)) return "target";
  if (!isStr(target["serviceCode"])) return "target.serviceCode";
  if (!oneOf(target["mode"], ["broken", "fixed"])) return "target.mode";
  return null;
};

const stepField = (step: unknown, path: string): string | null => {
  if (!isRec(step)) return path;
  const action = step["action"];
  if (!isRec(action)) return `${path}.action`;
  if (!oneOf(action["kind"], ACTION_KINDS)) return `${path}.action.kind`;
  if (action["kind"] === "input" && !isStr(action["input"])) return `${path}.action.input`;
  const thought = step["thought"];
  if (thought !== null && !isStr(thought)) return `${path}.thought`;
  const record = step["record"];
  if (!isRec(record)) return `${path}.record`;
  const numeric = ["stepIndex", "elapsedSessionMs", "simulatedReadTypeMs", "networkMs", "serverMs"];
  for (const name of numeric) {
    if (!isNum(record[name])) return `${path}.record.${name}`;
  }
  if (!isStr(record["sessionId"])) return `${path}.record.sessionId`;
  if (!isStr(record["screenText"])) return `${path}.record.screenText`;
  const replyKind = record["replyKind"];
  if (replyKind !== null && !oneOf(replyKind, ["CON", "END"])) return `${path}.record.replyKind`;
  if (!oneOf(record["status"], SESSION_STATUSES)) return `${path}.record.status`;
  if (!isBool(record["dropped"])) return `${path}.record.dropped`;
  return null;
};

const ruleTrace: Rule = (run) => {
  const trace = run["trace"];
  if (!isRec(trace)) return "trace";
  const persona = run["persona"];
  const personaPhone = isRec(persona) ? persona["phoneNumber"] : undefined;
  if (trace["phoneNumber"] !== personaPhone) return "trace.phoneNumber";
  const goal = trace["goal"];
  if (!isRec(goal)) return "trace.goal";
  const facts = goal["facts"];
  if (!isRec(facts)) return "trace.goal.facts";
  if (!Object.values(facts).every(isStr)) return "trace.goal.facts";
  const steps = trace["steps"];
  if (!Array.isArray(steps) || steps.length === 0) return "trace.steps";
  for (let i = 0; i < steps.length; i += 1) {
    const failing = stepField(steps[i], `trace.steps.${i}`);
    if (failing !== null) return failing;
  }
  const finalThought = trace["finalThought"];
  if (finalThought !== null && !isStr(finalThought)) return "trace.finalThought";
  return null;
};

const ruleEvidence: Rule = (run) => {
  const evidence = run["evidence"];
  if (!Array.isArray(evidence)) return "evidence";
  for (let i = 0; i < evidence.length; i += 1) {
    if (!isEvidenceShaped(evidence[i])) return `evidence.${i}`;
  }
  return null;
};

const ruleVerdicts: Rule = (run) => {
  const verdicts = run["verdicts"];
  if (!Array.isArray(verdicts)) return "verdicts";
  for (let i = 0; i < verdicts.length; i += 1) {
    const verdict: unknown = verdicts[i];
    const path = `verdicts.${i}`;
    if (!isRec(verdict)) return path;
    const complaint = verdict["complaint"];
    if (!isRec(complaint) || !isStr(complaint["text"])) return `${path}.complaint.text`;
    if (verdict["verdict"] === "haunting") {
      const cited = verdict["evidence"];
      if (!Array.isArray(cited)) return `${path}.evidence`;
      for (let j = 0; j < cited.length; j += 1) {
        if (!isEvidenceShaped(cited[j])) return `${path}.evidence.${j}`;
      }
    } else if (verdict["verdict"] === "whisper") {
      if (!isStr(verdict["reason"])) return `${path}.reason`;
    } else {
      return `${path}.verdict`;
    }
  }
  return null;
};

const ruleCounts: Rule = (run) => {
  const verdicts = run["verdicts"];
  if (!Array.isArray(verdicts)) return "verdicts";
  let hauntings = 0;
  let whispers = 0;
  for (const verdict of verdicts) {
    if (!isRec(verdict)) continue;
    if (verdict["verdict"] === "haunting") hauntings += 1;
    else if (verdict["verdict"] === "whisper") whispers += 1;
  }
  if (run["hauntings"] !== hauntings) return "hauntings";
  if (run["whispers"] !== whispers) return "whispers";
  return null;
};

const ruleLedger: Rule = (run) => {
  const debits = run["ledgerDebits"];
  if (debits === null) return null;
  if (!Array.isArray(debits)) return "ledgerDebits";
  for (let i = 0; i < debits.length; i += 1) {
    if (!isDebitShaped(debits[i])) return `ledgerDebits.${i}`;
  }
  return null;
};

const ruleEnding: Rule = (run) => {
  const ending = run["ending"];
  if (!isRec(ending)) return "ending";
  switch (ending["kind"]) {
    case "tombstone":
      return isStr(ending["epitaph"]) ? null : "ending.epitaph";
    case "exorcised":
      if (!isStr(ending["stamp"])) return "ending.stamp";
      return isStr(ending["restLine"]) ? null : "ending.restLine";
    case "inconclusive":
      return isStr(ending["line"]) ? null : "ending.line";
    default:
      return "ending.kind";
  }
};

const ruleGoal: Rule = (run) => {
  const trace = run["trace"];
  const traceGoal = isRec(trace) ? trace["goalReached"] : undefined;
  if (!isBool(run["goalReached"]) || run["goalReached"] !== traceGoal) return "goalReached";
  return null;
};

const RULES: readonly Rule[] = [
  // 1. schemaVersion is checked inline in validateRunReport.
  rulePersona, // 2
  rulePhoneConfig, // 3
  ruleTarget, // 4
  ruleTrace, // 5
  ruleEvidence, // 6
  ruleVerdicts, // 7
  ruleCounts, // 8
  ruleLedger, // 9
  ruleEnding, // 10
  ruleGoal, // 11
];

const invalid = (field: string): Result<never, ErrorValue<RunErrorCode>> =>
  err(errorValue("invalid_run", INVALID_RUN_MESSAGE, { field }));

/**
 * Structural check of the fields the UI reads. Returns the value unchanged on
 * success; on failure the error's `field` is the dotted path of the first
 * failing rule. The message is fixed text and never repeats a value from the
 * file. Never throws.
 */
export function validateRunReport(value: unknown): Result<RunReport, ErrorValue<RunErrorCode>> {
  try {
    if (!isRec(value) || value["schemaVersion"] !== 1) return invalid("schemaVersion");
    for (const rule of RULES) {
      const failing = rule(value);
      if (failing !== null) return invalid(failing);
    }
    return ok(value as unknown as RunReport);
  } catch {
    return invalid("schemaVersion");
  }
}

const isPassFail = (value: unknown): value is "passed" | "failed" =>
  value === "passed" || value === "failed";

const readPbtProperty = (value: unknown): PbtProperty | null => {
  if (!isRec(value)) return null;
  const property = value["property"];
  const title = value["title"];
  const evidenceKind = value["evidenceKind"];
  const fixed = value["fixed"];
  const broken = value["broken"];
  if (!isNum(property) || !isStr(title) || !isStr(evidenceKind)) return null;
  if (!isPassFail(fixed) || !isPassFail(broken)) return null;
  return { property, title, evidenceKind, fixed, broken };
};

/** The recorded fast-check results, or null when the value isn't the expected shape. Extra fields are dropped. */
export function validatePbtResults(value: unknown): PbtResults | null {
  try {
    if (!isRec(value) || value["schemaVersion"] !== 1) return null;
    const seed = value["seed"];
    const numRuns = value["numRuns"];
    const rawProperties = value["properties"];
    const notCaught = value["notCaughtByPbt"];
    if (!isNum(seed) || !isNum(numRuns)) return null;
    if (!Array.isArray(rawProperties) || !isStrArray(notCaught)) return null;
    const properties: PbtProperty[] = [];
    for (const raw of rawProperties) {
      const property = readPbtProperty(raw);
      if (property === null) return null;
      properties.push(property);
    }
    return { schemaVersion: 1, seed, numRuns, properties, notCaughtByPbt: [...notCaught] };
  } catch {
    return null;
  }
}
