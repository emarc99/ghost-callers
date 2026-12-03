import {
  BUILT_IN_NETWORK_PROFILES,
  isSyntheticPhoneNumber,
  resolveHumanProfile,
  resolveNetworkProfile,
} from "@ghost-callers/phone";
import type { HumanProfile, NetworkProfile, PhoneConfig } from "@ghost-callers/phone";
import { err, errorValue, isGsm7Text, ok, resolveConfig } from "@ghost-callers/protocol";
import type { ErrorValue, ProtocolConfigOverrides, Result } from "@ghost-callers/protocol";

export const PERSONA_SCHEMA_VERSION = 1;

export type NetworkLabel = "2G-Weak" | "2G-Rural" | "3G-Urban";
export type RedialTrigger = "dropped" | "expired" | "failed";

export interface Goal {
  /** kebab-case, e.g. "send-5000". */
  readonly id: string;
  /** What the caller is trying to do, in plain words. May use ₦ (caller-side text). */
  readonly instruction: string;
  /** Synthetic facts the caller knows: recipient account, amount digits, PIN. */
  readonly facts: Readonly<Record<string, string>>;
  /** Case-insensitive substring that marks success on a screen, e.g. "Sent NGN 5,000". GSM-7 only. */
  readonly successText: string;
}

export interface PersonaVoice {
  /** Language tags in order of preference, e.g. ["pcm", "en"]. */
  readonly languages: readonly string[];
  /** One line from persona-voice.md's register table. */
  readonly register: string;
  /** 1 to 5 example thoughts, used as tone references in the prompt. */
  readonly examples: readonly string[];
  /** Thought recorded beside a redial step. */
  readonly onRedial: string;
}

export interface PersonaBody {
  readonly network: NetworkLabel;
  readonly networkOverrides?: Partial<
    Pick<NetworkProfile, "latencyMs" | "jitterMs" | "dropProbability">
  >;
  readonly human: HumanProfile;
  readonly protocol?: ProtocolConfigOverrides;
}

export interface PersonaLens {
  /** Evidence kinds that apply to this caller (distinct snake_case strings). */
  readonly evidenceKinds: readonly string[];
  /** Screens the caller tolerates before a menu feels too deep. Integer 1 to 20. */
  readonly menuDepthTolerance: number;
}

export interface PersonaBehaviour {
  readonly redialOn: readonly RedialTrigger[];
  /** Integer from 0 to 5. */
  readonly maxRedials: number;
}

export interface Persona {
  readonly schemaVersion: 1;
  /** kebab-case; equals the file name without .json. */
  readonly id: string;
  readonly name: string;
  readonly role: string;
  /** E.164, synthetic range only (+2348000000001 to +2348000000099). */
  readonly phoneNumber: string;
  readonly voice: PersonaVoice;
  readonly body: PersonaBody;
  readonly lens: PersonaLens;
  readonly behaviour: PersonaBehaviour;
  readonly goal: Goal;
}

export type PersonaErrorCode = "invalid_persona";

type Fail = Result<never, ErrorValue<PersonaErrorCode>>;
type Obj = Readonly<Record<string, unknown>>;

const NETWORK_LABELS: readonly string[] = ["2G-Weak", "2G-Rural", "3G-Urban"];
const OVERRIDE_KEYS = ["latencyMs", "jitterMs", "dropProbability"] as const;
const REDIAL_TRIGGERS: readonly string[] = ["dropped", "expired", "failed"];
const TOP_LEVEL_KEYS: readonly string[] = [
  "schemaVersion",
  "id",
  "name",
  "role",
  "phoneNumber",
  "voice",
  "body",
  "lens",
  "behaviour",
  "goal",
];

const KEBAB_ID = /^[a-z][a-z0-9-]{0,39}$/;
const LANGUAGE_TAG = /^[a-z]{2,3}$/;
const SNAKE_CASE = /^[a-z]+(?:_[a-z]+)*$/;

const invalid = (field: string, message: string): Fail =>
  err(errorValue("invalid_persona", message, { field }));

const isObject = (value: unknown): value is Obj =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isString = (value: unknown, max: number): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= max;

const isIntegerIn = (value: unknown, min: number, max: number): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;

const distinct = (values: readonly unknown[]): boolean => new Set(values).size === values.length;

/** Validates unknown JSON. Returns the persona or `invalid_persona` with `field` = dotted path of the first bad field. */
export function validatePersona(value: unknown): Result<Persona, ErrorValue<PersonaErrorCode>> {
  if (!isObject(value)) return invalid("persona", "The persona must be a JSON object.");
  const p = value;

  // 1. schemaVersion
  if (p["schemaVersion"] !== PERSONA_SCHEMA_VERSION) {
    return invalid("schemaVersion", "The schemaVersion must be 1.");
  }

  // 2. id, name, role
  if (typeof p["id"] !== "string" || !KEBAB_ID.test(p["id"])) {
    return invalid("id", "The id must be kebab-case, 1 to 40 characters.");
  }
  if (!isString(p["name"], 60)) {
    return invalid("name", "The name must be a non-empty string of at most 60 characters.");
  }
  if (!isString(p["role"], 120)) {
    return invalid("role", "The role must be a non-empty string of at most 120 characters.");
  }

  // 3. phoneNumber
  if (typeof p["phoneNumber"] !== "string" || !isSyntheticPhoneNumber(p["phoneNumber"])) {
    return invalid("phoneNumber", "The phoneNumber is not in the synthetic test range.");
  }

  // 4. voice
  const voice = p["voice"];
  if (!isObject(voice)) return invalid("voice", "The voice must be an object.");
  const languages = voice["languages"];
  if (
    !Array.isArray(languages) ||
    languages.length === 0 ||
    !languages.every((l) => typeof l === "string" && LANGUAGE_TAG.test(l))
  ) {
    return invalid("voice.languages", "The voice languages must be a non-empty list of language tags.");
  }
  if (!isString(voice["register"], Number.MAX_SAFE_INTEGER)) {
    return invalid("voice.register", "The voice register must be a non-empty string.");
  }
  const examples = voice["examples"];
  if (
    !Array.isArray(examples) ||
    examples.length < 1 ||
    examples.length > 5 ||
    !examples.every((e) => isString(e, 160))
  ) {
    return invalid(
      "voice.examples",
      "The voice examples must be 1 to 5 non-empty strings of at most 160 characters.",
    );
  }
  if (!isString(voice["onRedial"], 160)) {
    return invalid(
      "voice.onRedial",
      "The voice onRedial must be a non-empty string of at most 160 characters.",
    );
  }

  // 5 to 7. body
  const body = p["body"];
  if (!isObject(body)) return invalid("body", "The body must be an object.");
  const label = body["network"];
  if (typeof label !== "string" || !NETWORK_LABELS.includes(label)) {
    return invalid("body.network", "The body network must be a built-in network label.");
  }
  const overrides = body["networkOverrides"];
  const mergedOverrides: Partial<Record<(typeof OVERRIDE_KEYS)[number], unknown>> = {};
  if (overrides !== undefined) {
    if (!isObject(overrides)) {
      return invalid("body.networkOverrides", "The body networkOverrides must be an object.");
    }
    for (const key of Object.keys(overrides)) {
      if (!(OVERRIDE_KEYS as readonly string[]).includes(key)) {
        return invalid(
          `body.networkOverrides.${key}`,
          "The networkOverrides key is not one of latencyMs, jitterMs or dropProbability.",
        );
      }
    }
    for (const key of OVERRIDE_KEYS) {
      if (key in overrides) mergedOverrides[key] = overrides[key];
    }
  }
  const baseProfile = BUILT_IN_NETWORK_PROFILES[label as NetworkLabel];
  const network = resolveNetworkProfile({ ...baseProfile, ...mergedOverrides } as NetworkProfile);
  if (!network.ok) {
    return invalid(`body.network.${network.error.field ?? "profile"}`, network.error.message);
  }

  const human = body["human"];
  if (!isObject(human)) return invalid("body.human", "The body human must be an object.");
  const largeText = human["largeTextMode"];
  if (largeText !== undefined && !isObject(largeText)) {
    return invalid("body.human.largeTextMode", "The largeTextMode must be an object.");
  }
  const humanResult = resolveHumanProfile(human as unknown as HumanProfile);
  if (!humanResult.ok) {
    return invalid(`body.human.${humanResult.error.field ?? "profile"}`, humanResult.error.message);
  }

  const protocol = body["protocol"];
  if (protocol !== undefined) {
    if (!isObject(protocol)) return invalid("body.protocol", "The body protocol must be an object.");
    const resolved = resolveConfig(protocol as ProtocolConfigOverrides);
    if (!resolved.ok) {
      return invalid(`body.protocol.${resolved.error.field ?? "config"}`, resolved.error.message);
    }
  }

  // 8. lens
  const lens = p["lens"];
  if (!isObject(lens)) return invalid("lens", "The lens must be an object.");
  const kinds = lens["evidenceKinds"];
  if (
    !Array.isArray(kinds) ||
    kinds.length === 0 ||
    !kinds.every((k) => typeof k === "string" && SNAKE_CASE.test(k)) ||
    !distinct(kinds)
  ) {
    return invalid(
      "lens.evidenceKinds",
      "The lens evidenceKinds must be a non-empty list of distinct snake_case strings.",
    );
  }
  if (!isIntegerIn(lens["menuDepthTolerance"], 1, 20)) {
    return invalid("lens.menuDepthTolerance", "The menuDepthTolerance must be an integer from 1 to 20.");
  }

  // 9. behaviour
  const behaviour = p["behaviour"];
  if (!isObject(behaviour)) return invalid("behaviour", "The behaviour must be an object.");
  const redialOn = behaviour["redialOn"];
  if (
    !Array.isArray(redialOn) ||
    !redialOn.every((r) => typeof r === "string" && REDIAL_TRIGGERS.includes(r)) ||
    !distinct(redialOn)
  ) {
    return invalid(
      "behaviour.redialOn",
      "The behaviour redialOn must be a list of distinct dropped, expired or failed.",
    );
  }
  if (!isIntegerIn(behaviour["maxRedials"], 0, 5)) {
    return invalid("behaviour.maxRedials", "The maxRedials must be an integer from 0 to 5.");
  }

  // 10. goal
  const goal = p["goal"];
  if (!isObject(goal)) return invalid("goal", "The goal must be an object.");
  if (typeof goal["id"] !== "string" || !KEBAB_ID.test(goal["id"])) {
    return invalid("goal.id", "The goal id must be kebab-case, 1 to 40 characters.");
  }
  if (!isString(goal["instruction"], 200)) {
    return invalid(
      "goal.instruction",
      "The goal instruction must be a non-empty string of at most 200 characters.",
    );
  }
  const facts = goal["facts"];
  if (!isObject(facts) || !Object.values(facts).every((f) => typeof f === "string" && f.length <= 40)) {
    return invalid("goal.facts", "The goal facts must be an object of strings of at most 40 characters.");
  }
  const successText = goal["successText"];
  if (!isString(successText, Number.MAX_SAFE_INTEGER) || !isGsm7Text(successText)) {
    return invalid("goal.successText", "The goal successText must be a non-empty GSM-7 string.");
  }

  // Unknown top-level keys, last.
  for (const key of Object.keys(p)) {
    if (!TOP_LEVEL_KEYS.includes(key)) {
      return invalid(key, "The persona has an unknown top-level key.");
    }
  }

  return ok(value as unknown as Persona);
}

/** Builds the phone config for a persona: built-in network label + overrides, human profile, protocol overrides, phone number. */
export function personaPhoneConfig(
  persona: Persona,
  run: { readonly seed: number; readonly serviceCode: string },
): PhoneConfig {
  return {
    seed: run.seed,
    phoneNumber: persona.phoneNumber,
    serviceCode: run.serviceCode,
    network: { ...BUILT_IN_NETWORK_PROFILES[persona.body.network], ...persona.body.networkOverrides },
    human: persona.body.human,
    ...(persona.body.protocol !== undefined ? { protocol: persona.body.protocol } : {}),
  };
}
