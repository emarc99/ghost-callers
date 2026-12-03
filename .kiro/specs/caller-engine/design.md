# Design Document: Caller Engine

## Overview

`@ghost-callers/callers` (folder `packages/callers`) is the part of Ghost Callers that plays the caller. It holds the persona schema and the three persona data files, an OpenAI-compatible LLM client, a tolerant normalizer that turns a small model's messy reply into one keypress and one thought, and two entry points:

1. `runVisit(persona, phoneConfig, gateway, llm, options)` runs the observe → decide → act loop on top of `@ghost-callers/phone` (`dial`, `sendInput`, `redial`) and returns a `VisitTrace`: every phone `StepRecord`, each paired with the caller action and thought that produced it.
2. `draftReport(persona, trace, evidenceItems, llm, options)` runs a separate post-visit prompt and returns raw complaints, each with the evidence ids (`E1`, `E3`, ...) the model cited.

The package plays a person and writes down what the person said. It never measures and never judges. Measurements come from `@ghost-callers/phone` (already in every `StepRecord`), evidence ids come from `packages/evidence`, and the haunting-or-whisper verdict comes from `packages/guard` (`guard-principle.md`). `draftReport` copies citations out of the model's text exactly as written: it doesn't drop unknown ids, attach missing ones or check kinds. That is the guard's job.

Five facts shape the design:

1. **Two decoupled entry points, no import of `packages/evidence`.** `runVisit` needs no evidence at all. `draftReport` takes evidence through a minimal structural type defined here (`EvidenceItemLike = { id, kind, summary }`). `packages/evidence` can then depend on `@ghost-callers/callers` for `VisitTrace` (or not), and no import cycle is possible because callers depends only on `@ghost-callers/protocol` and `@ghost-callers/phone`.
2. **The core is deterministic given its collaborators.** `runVisit` and `draftReport` read no clock, no `Math.random`, no environment and no network of their own. All I/O goes through the injected `Gateway` (from phone) and `LlmClient` (defined here). With a scripted gateway and a stub LLM, a visit is bit-for-bit replayable, so tests run offline (`tech.md`).
3. **Persona files are data, the engine has no per-persona branches.** Every difference between Mama Ngozi, Musa and Chidi (network, reading speed, large-text mode, which statuses trigger a redial, voice, goal) is a schema field the engine reads. Adding Tolu later means a new JSON file plus, if needed, a new schema field.
4. **Small-model drift is handled in one place.** `normalizeAction` accepts code fences, `<think>` blocks, prose around the JSON, trailing commas, single quotes, unquoted keys, alias key names, nested objects, numeric inputs and missing thoughts. It returns a typed action or a typed failure and never throws. The report has its own normalizer that shares the JSON-extraction helpers.
5. **Network code and file-system code sit behind subpaths.** The fetch-based LLM client is reached through `@ghost-callers/callers/openai`, and the persona-file loader (which uses `node:fs`) through `@ghost-callers/callers/personas`. The root entry stays free of Node APIs and of `fetch`, mirroring phone's `./gateway` subpath.

Scope: persona schema and files, the LLM client, both normalizers, both prompts, `runVisit` and `draftReport`. Evidence ids, evidence kinds, the guard, report rendering, epitaphs, the CLI and the MCP server are out of scope. Tolu (typos) is a stretch goal and is not designed here.

### Decisions

Every decision below is settled. The user confirmed the four that were open: the input charset, no typo field, no JSON mode, and the review note on Musa's Hausa redial line.

| Decision | Choice | Why |
|---|---|---|
| Language | TypeScript, ESM, `NodeNext` | `tech.md`. Code blocks below are TypeScript. |
| Schema validation | Hand-written `validatePersona(value: unknown)` that reuses phone's `resolveNetworkProfile`, `resolveHumanProfile`, `isSyntheticPhoneNumber` and protocol's `resolveConfig` | No new dependency (`tech.md` "keep it light"), and the checks that already exist in phone and protocol are reused instead of copied. Errors name a dotted field path (`body.human.readingWpm`), never the value. |
| Where the network profile comes from | Persona names a built-in label (`2G-Weak`, `2G-Rural`, `3G-Urban`) plus optional numeric overrides | `nigerian-context.md` fixes the labels; phone's `BUILT_IN_NETWORK_PROFILES` holds the numbers. A persona never names a real operator. |
| `runVisit` signature | Takes a ready `PhoneConfig` next to the `Persona` | Matches the requested signature. `personaPhoneConfig(persona, { seed, serviceCode })` builds the usual one; a test or the eval can pass its own (for example `dropProbability: 1`). |
| Evidence kinds in the lens | Validated by shape only (distinct `snake_case` strings) | The kind list belongs to `packages/evidence/src/kinds.ts` (`structure.md`) and callers must not import it. A test checks the shipped persona files against the ten kinds in `product.md`. |
| Redial rule | Data: `behaviour.redialOn` (subset of `dropped`, `expired`, `failed`) and `behaviour.maxRedials` | Musa redials after a drop, the others don't. No `if (persona.id === "musa")`. The redial is deterministic, not an LLM call, so drop-and-redial behaviour is reproducible and the double-charge path is always exercised. |
| Redial thought | `voice.onRedial` from the persona file | The UI shows a thought beside every keypress, including the redial. A fixed line from the file keeps it in voice without an extra LLM call. |
| Input charset | `^[0-9#]+$` after cleaning | Keypad-safe and GSM-7 safe. `*` is rejected with `input_contains_delimiter`: phone's `serializeText` joins inputs with `*`, so an input containing `*` can't be sent (`ussd-protocol.md`). The charset also stops a model from sending words such as `Yes` where the screen asks for `1`. One consequence: broken mode's bug 4 (letters in the amount) can only be reached by a `#` in the amount, and no shipped lens lists `input_kills_session`. |
| Typo modelling | No typo field in the schema | Tolu (fast, mistypes) is a stretch goal (`product.md`). If Tolu is built, the field arrives with his file; until then an unknown key is rejected like any other. |
| Hanging up | A distinct action `{ kind: "hang_up" }`, no request sent | A USSD user who gives up presses cancel; nothing reaches the service. The trace keeps the thought as `finalThought`. |
| Goal detection | Case-insensitive substring `goal.successText` on a `CON` or `END` screen whose status is `open` or `ended` | Deterministic, and data-driven per goal. The visit stops at the first match. `goal_not_completed` evidence is still produced by `packages/evidence` from the trace, not here. |
| LLM failure mid-visit | Return `ok(trace)` with `outcome: "llm_error"` | The partial trace still holds real measurements the evidence package can use. `runVisit` returns `err` only for invalid options or an invalid phone config. |
| Normalizer retries | One repair prompt by default (`maxDecisionRetries: 1`) | Small models often fix their format when told once. More retries cost latency on CPU for little gain. |
| JSON mode / `response_format` | Not used | Support varies across Gemini, Groq, DeepSeek and Ollama's OpenAI-compatible endpoints. The normalizer is the single answer to format drift. |
| Musa's Hausa redial line | Ship `voice.onRedial` with a native-speaker review note | The line comes from `nigerian-context.md`. It needs a native speaker's review before it appears in the demo or video (see the persona files below). |
| LLM config | `llmConfigFromEnv(env)` takes the env object as an argument | The package never reads `process.env` itself. The CLI or MCP server passes `process.env` (after loading `.env`), and tests pass a plain object. |
| API key handling | Captured in a closure inside `createOpenAiCompatibleClient`; the returned client exposes only `complete` | The key can't end up in a trace, a log line or `JSON.stringify(client)` (`security.md`). |
| Persona files location | `packages/callers/personas/*.json`, loaded with `new URL("../personas/", import.meta.url)` | `structure.md` puts them there. The relative URL resolves to the same folder from `src/` (tests, source condition) and from `dist/` (Node runtime). |

### Research notes

- Read `packages/phone/src/{index,session,config,human,network}.ts` and `packages/protocol/src/{index,result,back,screen}.ts` for the exact APIs reused below. `dial(config: PhoneConfig, gateway)`, `sendInput(state, input, gateway)` and `redial(state, gateway)` all return `Promise<Result<StepOutcome, ErrorValue<SessionErrorCode>>>`; `StepOutcome` is `{ state: SessionState; record: StepRecord }`. `SessionState.status` is `"open" | "ended" | "dropped" | "expired" | "failed"`, and `sendInput` on a closed session returns `session_closed` without changing state.
- Phone's `src/testing/stub-gateway.ts` isn't exported, so this package ships its own scripted gateway in `src/testing/`.
- `apps/haunted-bank/src/engine/screens.ts`: the success reply is `Sent NGN 5,000 to ADA OKAFOR. Thank you.` (fixed) or `Sent NGN 5,000 to ADA OKAFOR with PIN 1234. Thank you.` (broken), so `successText: "Sent NGN 5,000"` matches both. Payee `ADA OKAFOR` is account `0000000001`; the bank accepts any 4-digit PIN; every MSISDN from `+2348000000001` to `+2348000000099` is a registered caller.
- `apps/haunted-bank/src/engine/step.ts`: `1. Check balance` opens a `CON` balance screen in both modes (237 to 242 septets in broken mode), and its `0. Back` returns to the main menu in the same session. Neither balance screen contains `Sent NGN 5,000`, so goal detection doesn't stop there. A balance check followed by a transfer therefore fits in one session.
- OpenAI-compatible chat completions: `POST {baseUrl}/chat/completions` with `{ model, messages, temperature, max_tokens }`; the reply text is `choices[0].message.content`. Ollama serves this at `http://localhost:11434/v1` with no key.

## Architecture

```mermaid
graph LR
  subgraph "packages/callers"
    subgraph "core (no Node APIs, no fetch) - entry: src/index.ts"
      SCHEMA[schema.ts]
      LLM[llm.ts types]
      JSONX[json-extract.ts]
      NORM[normalize.ts] --> JSONX
      RNORM[normalize-report.ts] --> JSONX
      PROMPTS[prompts.ts] --> SCHEMA
      VISIT[visit.ts] --> SCHEMA
      VISIT --> PROMPTS
      VISIT --> NORM
      VISIT --> LLM
      REPORT[report.ts] --> PROMPTS
      REPORT --> RNORM
      REPORT --> LLM
    end
    subgraph "adapters"
      OPENAI["openai.ts (./openai)"] --> LLM
      PLOAD["personas.ts (./personas)"] --> SCHEMA
    end
    FILES[(personas/*.json)]
    PLOAD -. reads .-> FILES
    subgraph "test-only"
      STUBL[testing/stub-llm.ts]
      STUBG[testing/stub-gateway.ts]
      ARB[testing/arbitraries.ts]
    end
  end
  PHONE["@ghost-callers/phone"]
  PROTO["@ghost-callers/protocol"]
  SCHEMA --> PHONE
  SCHEMA --> PROTO
  VISIT --> PHONE
  JSONX --> PROTO
  EVID["packages/evidence (future)"] -. may import VisitTrace .-> VISIT
  CLI["apps/cli, apps/mcp-server, eval"] --> VISIT
  CLI --> REPORT
  CLI --> OPENAI
  CLI --> PLOAD
```

`packages/evidence` sits downstream: it reads `VisitTrace` and produces evidence items. `packages/guard` reads `DraftReport.complaints` plus those evidence items. Neither is imported here.

### Package layout

```
packages/callers/
  package.json            # @ghost-callers/callers; exports ".", "./openai", "./personas"
  tsconfig.json            # extends ../../tsconfig.base.json, include ["src"], noEmit
  tsconfig.build.json       # rootDir src, outDir dist, excludes tests + src/testing, customConditions []
  .env.example              # GHOST_LLM_BASE_URL=, GHOST_LLM_MODEL=, GHOST_LLM_API_KEY=, GHOST_LLM_TIMEOUT_MS=
  personas/
    mama-ngozi.json
    musa.json
    chidi.json
  src/
    index.ts               # "." entry: schema, llm types, normalizers, prompts, visit, report
    schema.ts              # Persona types, validatePersona, personaPhoneConfig
    llm.ts                 # ChatMessage, LlmRequest, LlmResponse, LlmClient, LlmErrorCode (types only)
    json-extract.ts         # stripNoise, findJsonCandidates, lenientParse, lookupAlias
    normalize.ts            # CallerAction, normalizeAction
    normalize-report.ts      # RawComplaint, normalizeReport
    prompts.ts              # buildDecisionMessages, buildRepairMessage, buildReportMessages
    visit.ts                # VisitOptions, TraceStep, VisitTrace, resolveVisitOptions, runVisit
    report.ts               # EvidenceItemLike, ReportOptions, DraftReport, draftReport
    openai.ts               # "./openai": LlmConfig, llmConfigFromEnv, createOpenAiCompatibleClient
    personas.ts             # "./personas": PERSONAS_DIR, loadPersonas
    schema.test.ts
    personas.test.ts
    normalize.test.ts
    normalize-report.test.ts
    visit.test.ts
    report.test.ts
    openai.test.ts
    testing/
      stub-llm.ts            # scripted LlmClient that records requests
      stub-gateway.ts         # function-backed Gateway (screen per text)
      fixtures.ts             # a valid test persona, sample screens
      arbitraries.ts          # fast-check generators (drifted replies, any text)
```

### Package wiring

```json
{
  "name": "@ghost-callers/callers",
  "version": "0.0.0",
  "private": true,
  "license": "MIT",
  "type": "module",
  "exports": {
    ".": {
      "@ghost-callers/source": "./src/index.ts",
      "types": "./dist/index.d.ts",
      "default": "./dist/index.js"
    },
    "./openai": {
      "@ghost-callers/source": "./src/openai.ts",
      "types": "./dist/openai.d.ts",
      "default": "./dist/openai.js"
    },
    "./personas": {
      "@ghost-callers/source": "./src/personas.ts",
      "types": "./dist/personas.d.ts",
      "default": "./dist/personas.js"
    }
  },
  "scripts": {
    "typecheck": "tsc --noEmit",
    "build": "tsc -p tsconfig.build.json"
  },
  "dependencies": {
    "@ghost-callers/protocol": "workspace:*",
    "@ghost-callers/phone": "workspace:*"
  }
}
```

No external dependency is added, so the `catalog:` block is unchanged. `vitest`, `fast-check` and `@types/node` come from the root devDependencies.

Import rules:

- Core files (`schema.ts`, `llm.ts`, `json-extract.ts`, `normalize.ts`, `normalize-report.ts`, `prompts.ts`, `visit.ts`, `report.ts`) import only ECMAScript built-ins, `@ghost-callers/protocol` and `@ghost-callers/phone` (root entry, never `./gateway`). No `node:*`, `fetch`, `process`, `Date.now`, `setTimeout` or `Math.random`.
- `openai.ts` may use `AbortController`, `setTimeout`, `clearTimeout` and an injected `fetch`. It reads no `process.env`.
- `personas.ts` may use `node:fs/promises`.
- Nothing imports `@ghost-callers/evidence` or `@ghost-callers/guard`. Runtime source never imports `src/testing/**`.

## Sequence Diagrams

### One visit

```mermaid
sequenceDiagram
  participant Run as runVisit
  participant Phone as phone (dial/sendInput/redial)
  participant GW as Gateway
  participant LLM as LlmClient
  participant N as normalizeAction

  Run->>Phone: dial(phoneConfig, gateway)
  Phone->>GW: send(text "")
  GW-->>Phone: CON main menu
  Phone-->>Run: { state, record }  (TraceStep: dial)
  loop while records < maxSteps and session open and goal not seen
    Run->>LLM: complete(buildDecisionMessages(persona, goal, trace, screen))
    LLM-->>Run: raw text
    Run->>N: normalizeAction(raw)
    alt normalized
      N-->>Run: { kind: input, input, thought }
      Run->>Phone: sendInput(state, input, gateway)
      Phone->>GW: send(text "2*0000000001...")
      GW-->>Phone: reply / error
      Phone-->>Run: { state, record }  (TraceStep: input + thought)
    else format failure (retries left)
      Run->>LLM: complete(messages + buildRepairMessage())
    else hang_up
      Run-->>Run: outcome hung_up, finalThought
    end
    opt status in persona.behaviour.redialOn and redials < maxRedials
      Run->>Phone: redial(state, gateway)
      Phone-->>Run: { state, record }  (TraceStep: redial + voice.onRedial)
    end
  end
  Run-->>Run: VisitTrace { steps, outcome, goalReached, ... }
```

### Report drafting (after evidence exists)

```mermaid
sequenceDiagram
  participant Caller as CLI / eval
  participant Ev as packages/evidence
  participant Rep as draftReport
  participant LLM as LlmClient
  participant G as packages/guard

  Caller->>Ev: measure(trace)
  Ev-->>Caller: evidence items [{ id: E1, kind, summary }, ...]
  Caller->>Rep: draftReport(persona, trace, items, llm)
  Rep->>LLM: complete(buildReportMessages(...))
  LLM-->>Rep: raw text
  Rep-->>Caller: DraftReport { complaints: [{ text, kind, cites: [E3] }], raw }
  Caller->>G: classify(complaints, items)
  G-->>Caller: hauntings + whispers
```

## Components and Interfaces

### `schema.ts`

```ts
import type { HumanProfile, NetworkProfile, PhoneConfig } from "@ghost-callers/phone";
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
  readonly networkOverrides?: Partial<Pick<NetworkProfile, "latencyMs" | "jitterMs" | "dropProbability">>;
  readonly human: HumanProfile;               // reused from phone, incl. optional largeTextMode
  readonly protocol?: ProtocolConfigOverrides; // screen limits / session lifetime for this caller's network
}

export interface PersonaLens {
  /** Evidence kinds that apply to this caller (distinct snake_case strings). */
  readonly evidenceKinds: readonly string[];
  /** Screens the caller tolerates before a menu feels too deep. Positive integer. */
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

/** Validates unknown JSON. Returns the persona or `invalid_persona` with `field` = dotted path of the first bad field. */
export function validatePersona(value: unknown): Result<Persona, ErrorValue<PersonaErrorCode>>;

/** Builds the phone config for a persona: built-in network label + overrides, human profile, protocol overrides, phone number. */
export function personaPhoneConfig(
  persona: Persona,
  run: { readonly seed: number; readonly serviceCode: string },
): PhoneConfig;
```

**Validation order** (first failure wins; `field` is the path, the message never contains the value):

1. `schemaVersion` equals `1`.
2. `id` matches `/^[a-z][a-z0-9-]{0,39}$/`; `name`, `role` are non-empty strings of at most 60 and 120 characters.
3. `phoneNumber` passes `isSyntheticPhoneNumber` (phone).
4. `voice.languages` non-empty array of `/^[a-z]{2,3}$/` strings; `voice.register` non-empty; `voice.examples` 1 to 5 non-empty strings of at most 160 characters; `voice.onRedial` non-empty, at most 160 characters.
5. `body.network` is one of the three labels; each present `networkOverrides` key is one of the three allowed; the merged profile passes `resolveNetworkProfile` (its error's `field` is prefixed `body.network.`).
6. `body.human` passes `resolveHumanProfile` (field prefixed `body.human.`).
7. `body.protocol`, when present, passes `resolveConfig` (field prefixed `body.protocol.`).
8. `lens.evidenceKinds` non-empty array of distinct `/^[a-z]+(?:_[a-z]+)*$/` strings; `lens.menuDepthTolerance` integer from 1 to 20.
9. `behaviour.redialOn` array of distinct `RedialTrigger`s; `behaviour.maxRedials` integer from 0 to 5.
10. `goal.id` kebab-case; `goal.instruction` non-empty, at most 200 characters; `goal.facts` an object whose values are all strings of at most 40 characters; `goal.successText` non-empty and `isGsm7Text` (protocol).

Unknown top-level keys are rejected (`field` = the key) so a typo in a persona file can't silently fall back to a default.

### `llm.ts` (types only)

```ts
export interface ChatMessage {
  readonly role: "system" | "user" | "assistant";
  readonly content: string;
}

export interface LlmRequest {
  readonly messages: readonly ChatMessage[];
  readonly temperature: number;
  readonly maxTokens: number;
}

export interface LlmResponse {
  readonly text: string;
}

export type LlmErrorCode = "llm_unreachable" | "llm_timeout" | "llm_http_error" | "llm_bad_response";

/** Anything that answers a chat request. Tests use a stub; the CLI uses the OpenAI-compatible client. */
export interface LlmClient {
  complete(request: LlmRequest): Promise<Result<LlmResponse, ErrorValue<LlmErrorCode>>>;
}
```

### `json-extract.ts` (shared by both normalizers)

```ts
export type Repair =
  | "stripped_think" | "stripped_fence" | "extracted_from_prose"
  | "trailing_comma" | "single_quotes" | "unquoted_keys" | "python_literals"
  | "alias_key" | "nested_object" | "numeric_input" | "array_input" | "cleaned_input"
  | "regex_fallback" | "bare_input" | "missing_thought" | "truncated_thought";

/** Removes <think>...</think> blocks (also an unclosed trailing one) and ``` fences, keeping fence contents. */
export function stripNoise(raw: string): { readonly text: string; readonly repairs: readonly Repair[] };

/** Balanced top-level {...} and [...] substrings in order of appearance. Tracks "-strings and escapes. */
export function findJsonCandidates(text: string): readonly string[];

/** JSON.parse, then cumulative repairs: trailing commas → single quotes (only if no `"` present) → unquoted keys → True/False/None. */
export function lenientParse(candidate: string): { readonly value: unknown; readonly repairs: readonly Repair[] } | undefined;

/** Case-insensitive lookup ignoring non-alphanumerics ("Key_Press" → "keypress"); first alias present wins. */
export function lookupAlias(
  obj: Readonly<Record<string, unknown>>,
  aliases: readonly string[],
): { readonly key: string; readonly value: unknown } | undefined;
```

### `normalize.ts`

```ts
export type CallerAction =
  | { readonly kind: "input"; readonly input: string; readonly thought: string | null }
  | { readonly kind: "hang_up"; readonly thought: string | null };

export interface NormalizeLimits {
  readonly maxInputLength: number;   // default 20
  readonly maxThoughtLength: number; // default 200 (code points)
}

export type NormalizeErrorCode =
  | "empty_response"           // nothing but whitespace/noise
  | "no_action"                // no input or hang-up found anywhere
  | "input_not_keypad"         // found an input, but it isn't digits/#
  | "input_contains_delimiter" // found an input containing *
  | "input_too_long";

export interface NormalizedAction {
  readonly action: CallerAction;
  readonly repairs: readonly Repair[];
}

/** Total: returns a result for every string and never throws. */
export function normalizeAction(
  raw: string,
  limits: NormalizeLimits,
): Result<NormalizedAction, ErrorValue<NormalizeErrorCode>>;

export const INPUT_ALIASES: readonly string[];   // input, key, keys, keypress, press, choice, option, selection, select, answer, digit, digits, number, reply, entry, value
export const THOUGHT_ALIASES: readonly string[]; // thought, thoughts, think, thinking, reason, reasoning, rationale, comment, note, monologue, feeling, say
export const NEST_KEYS: readonly string[];       // action, response, result, output, decision, next
```

### `normalize-report.ts`

```ts
export interface RawComplaint {
  /** "C1", "C2", ... in order. */
  readonly id: string;
  /** The complaint in the caller's voice, trimmed, at most maxComplaintLength code points. */
  readonly text: string;
  /** What the model said it's about, lowercased and trimmed; null if it named nothing. Not checked here. */
  readonly kind: string | null;
  /** Evidence ids exactly as the model wrote them (uppercased, deduplicated, first-seen order). Not checked here. */
  readonly cites: readonly string[];
}

export interface NormalizedReport {
  readonly summary: string | null;
  readonly complaints: readonly RawComplaint[];
  readonly repairs: readonly Repair[];
}

/** Total: never throws, never errs. An unreadable reply gives zero complaints and the repair "regex_fallback". */
export function normalizeReport(
  raw: string,
  limits: { readonly maxComplaints: number; readonly maxComplaintLength: number },
): NormalizedReport;
```

Aliases: complaints `complaints, issues, problems, hauntings, findings, items`; text `text, complaint, description, message, issue, detail, details`; kind `kind, type, category, evidencekind`; cites `cites, cite, evidence, evidenceids, ids, citations, refs, references`; summary `summary, overall, verdict`.

### `prompts.ts`

```ts
export function buildDecisionMessages(input: {
  readonly persona: Persona;
  readonly goal: Goal;
  readonly history: readonly TraceStep[];
  readonly historyTurns: number;
}): readonly ChatMessage[];

/** The one user message appended when normalizeAction failed. */
export function buildRepairMessage(error: ErrorValue<NormalizeErrorCode>): ChatMessage;

export function buildReportMessages(input: {
  readonly persona: Persona;
  readonly trace: VisitTrace;
  readonly evidence: readonly EvidenceItemLike[];
  readonly maxTraceSteps: number;
}): readonly ChatMessage[];
```

Decision system prompt (built only from persona fields, so no persona has its own code):

```
You are {name}, {role}. You are using a basic feature phone to dial a USSD service.
Goal: {goal.instruction}
What you know: {facts as "key: value" lines}
How you think: {voice.register}. Languages: {voice.languages}. Examples of your thoughts:
- {voice.examples[i]}
Rules:
- Read the screen. Choose the keys you press next. Press only digits or #.
- Write one short first-person thought in your own voice. You are a capable adult; if the menu is confusing, say what confuses you.
- If you want to stop trying, use "hang_up" as the input.
Answer with one JSON object and nothing else:
{"thought": "<one short sentence>", "input": "<keys>"}
```

Each turn's user message is `Screen:\n{screenText}` (with a one-line note before it after a redial: `The network dropped. You dialled again.`). Prior turns are replayed as user (screen) / assistant (the normalized action re-serialized as clean JSON, never the raw text), limited to the last `historyTurns` input steps, so small models see clean examples of the format.

Report system prompt:

```
You are {name}, {role}. You just tried to: {goal.instruction}. Outcome: {outcome}.
Here is what happened, step by step: {condensed trace: "#i you pressed X (you thought: ...) -> screen: ... [status]"}
Measurements the phone recorded (cite them by id):
{for each item: "{id} {kind}: {summary}"}
Write your complaints about this service in your own voice ({voice.register}).
- Each complaint names the measurement kind it is about and cites the ids that show it.
- If something bothered you but no measurement shows it, still say it, with "cites": [].
- Only cite ids from the list above.
Answer with one JSON object and nothing else:
{"summary": "<one sentence>", "complaints": [{"kind": "<kind>", "text": "<one sentence>", "cites": ["E1"]}]}
```

The prompt asks for honesty about unmeasured complaints on purpose: they become whispers with a reason, which the report shows greyed out (`guard-principle.md`).

### `visit.ts`

```ts
export interface VisitOptions {
  readonly maxSteps: number;           // phone steps incl. dial and redials; integer 1..60, default 20
  readonly maxDecisionRetries: number; // integer 0..3, default 1
  readonly historyTurns: number;       // integer 0..20, default 6
  readonly temperature: number;        // 0..2, default 0.2
  readonly maxTokens: number;          // integer 16..2048, default 200
  readonly maxInputLength: number;     // integer 1..64, default 20
  readonly maxThoughtLength: number;   // integer 20..500, default 200
  readonly goal?: Goal;                // overrides persona.goal
}
export const DEFAULT_VISIT_OPTIONS: VisitOptions;
export function resolveVisitOptions(
  overrides?: Partial<VisitOptions>,
): Result<VisitOptions, ErrorValue<"invalid_visit_options">>;

export type CallerStepAction =
  | { readonly kind: "dial" }
  | { readonly kind: "redial" }
  | { readonly kind: "input"; readonly input: string };

export interface DecisionMeta {
  readonly llmCalls: number;           // 1 + retries used
  readonly repairs: readonly Repair[];
}

export interface TraceStep {
  readonly action: CallerStepAction;
  readonly thought: string | null;      // null on dial; voice.onRedial on redial
  readonly decision: DecisionMeta | null; // null on dial/redial
  readonly record: StepRecord;          // unchanged from @ghost-callers/phone
}

export interface DecisionFailure {
  readonly afterStepIndex: number;
  readonly error: ErrorValue<NormalizeErrorCode>;
  /** The model's raw text, first 500 code points, for eval drift statistics. */
  readonly rawExcerpt: string;
}

export type VisitOutcome =
  | "goal_reached" | "hung_up" | "ended" | "dropped" | "expired" | "failed"
  | "budget_exhausted" | "decision_failed" | "llm_error" | "phone_rejected";

export interface VisitTrace {
  readonly personaId: string;
  readonly goal: Goal;
  readonly seed: number;
  readonly serviceCode: string;
  readonly phoneNumber: string;
  readonly steps: readonly TraceStep[];
  readonly outcome: VisitOutcome;
  readonly goalReached: boolean;
  readonly redials: number;
  readonly llmCalls: number;
  readonly finalThought: string | null;  // set on hung_up
  readonly decisionFailures: readonly DecisionFailure[];
  readonly error?: ErrorValue;           // present only on llm_error / phone_rejected
}

export type VisitErrorCode = "invalid_visit_options" | SessionErrorCode;

export function runVisit(
  persona: Persona,
  phoneConfig: PhoneConfig,
  gateway: Gateway,
  llm: LlmClient,
  options?: Partial<VisitOptions>,
): Promise<Result<VisitTrace, ErrorValue<VisitErrorCode>>>;
```

### `report.ts`

```ts
/** The minimum the evidence package must provide. Its real type only has to be assignable to this. */
export interface EvidenceItemLike {
  readonly id: string;      // "E1", "E2", ...
  readonly kind: string;    // e.g. "over_length"
  readonly summary: string; // e.g. "balance screen 241 chars, limit 182"
}

export interface ReportOptions {
  readonly temperature: number;        // default 0.2
  readonly maxTokens: number;          // integer 64..4096, default 700
  readonly maxComplaints: number;      // integer 1..20, default 10
  readonly maxComplaintLength: number; // integer 40..600, default 300
  readonly maxTraceSteps: number;      // integer 1..60, default 24 (most recent steps in the prompt)
  readonly maxRawChars: number;        // integer 200..20000, default 4000
}
export const DEFAULT_REPORT_OPTIONS: ReportOptions;

export interface DraftReport {
  readonly personaId: string;
  readonly summary: string | null;
  readonly complaints: readonly RawComplaint[];
  readonly repairs: readonly Repair[];
  /** The model's raw reply (first maxRawChars code points), committed with eval runs so the offline scorer can re-normalize. */
  readonly raw: string;
}

export function draftReport(
  persona: Persona,
  trace: VisitTrace,
  evidenceItems: readonly EvidenceItemLike[],
  llm: LlmClient,
  options?: Partial<ReportOptions>,
): Promise<Result<DraftReport, ErrorValue<LlmErrorCode | "invalid_report_options">>>;
```

### `openai.ts` (`./openai` subpath)

```ts
export interface LlmConfig {
  readonly baseUrl: string;   // absolute http(s), e.g. http://localhost:11434/v1
  readonly model: string;
  readonly apiKey?: string;   // omitted for Ollama
  readonly timeoutMs: number; // default 60000
}

/** Env variable names; the only place they are written. */
export const LLM_ENV = {
  baseUrl: "GHOST_LLM_BASE_URL",
  model: "GHOST_LLM_MODEL",
  apiKey: "GHOST_LLM_API_KEY",
  timeoutMs: "GHOST_LLM_TIMEOUT_MS",
} as const;

export function llmConfigFromEnv(
  env: Readonly<Record<string, string | undefined>>,
): Result<LlmConfig, ErrorValue<"missing_llm_env" | "invalid_llm_env">>; // field = the variable NAME

export type FetchLike = (
  url: string,
  init: { method: "POST"; headers: Record<string, string>; body: string; signal: AbortSignal },
) => Promise<{ readonly status: number; json(): Promise<unknown> }>;

export function createOpenAiCompatibleClient(
  config: LlmConfig,
  deps: { readonly fetch: FetchLike },
): LlmClient;
```

### `personas.ts` (`./personas` subpath)

```ts
/** packages/callers/personas/, resolved the same way from src/ and dist/. */
export const PERSONAS_DIR: URL; // new URL("../personas/", import.meta.url)

export interface PersonaLoadError {
  readonly file: string; // e.g. "musa.json"
  readonly error: ErrorValue<"persona_unreadable" | "persona_bad_json" | "invalid_persona" | "persona_id_mismatch">;
}

/** Reads every *.json in `dir` sorted by name, parses, validates, and checks id === file stem. */
export function loadPersonas(dir?: URL): Promise<Result<readonly Persona[], PersonaLoadError>>;
```

## Data Models

```mermaid
classDiagram
  class Persona { +schemaVersion +id +name +role +phoneNumber +voice +body +lens +behaviour +goal }
  class PersonaVoice { +languages +register +examples +onRedial }
  class PersonaBody { +network +networkOverrides? +human +protocol? }
  class PersonaLens { +evidenceKinds +menuDepthTolerance }
  class PersonaBehaviour { +redialOn +maxRedials }
  class Goal { +id +instruction +facts +successText }
  class VisitTrace { +personaId +goal +seed +serviceCode +phoneNumber +steps +outcome +goalReached +redials +llmCalls +finalThought +decisionFailures +error? }
  class TraceStep { +action +thought +decision +record }
  class StepRecord { phone package }
  class DraftReport { +personaId +summary +complaints +repairs +raw }
  class RawComplaint { +id +text +kind +cites }
  class EvidenceItemLike { +id +kind +summary }
  Persona --> PersonaVoice
  Persona --> PersonaBody
  Persona --> PersonaLens
  Persona --> PersonaBehaviour
  Persona --> Goal
  VisitTrace --> TraceStep
  TraceStep --> StepRecord
  DraftReport --> RawComplaint
  RawComplaint ..> EvidenceItemLike : cites ids (unchecked)
```

Every type above is plain JSON data: no class instances, no functions, no `undefined` values (optional fields are omitted, not set to `undefined`). A `VisitTrace` or `DraftReport` survives `JSON.parse(JSON.stringify(x))` unchanged, so eval runs can be committed and replayed in the web demo.

### The three persona files

All three share one goal (`send-5000`, with the same `facts` and `successText`) so the eval compares like with like. Mama Ngozi's `goal.instruction` adds a balance check first, so at least one caller visits `1. Check balance`, broken mode's `over_length` screen, before the transfer. Every number is an assumption, tuned for the demo, and the network numbers come from phone's built-in labels.

| Field | `mama-ngozi.json` | `musa.json` | `chidi.json` |
|---|---|---|---|
| `name` / `role` | Mama Ngozi / Trader who runs a stall in a busy market | Musa / Driver who works long routes between cities | Chidi / Retired teacher who is partially sighted |
| `phoneNumber` | `+2348000000001` | `+2348000000002` | `+2348000000003` |
| `voice.languages` | `["pcm", "en"]` | `["ha", "en"]` | `["en"]` |
| `voice.register` | Nigerian Pidgin, practical, brief | Hausa-first; reads menu words in plain English | Careful, formal English |
| `body.network` | `2G-Weak` | `2G-Rural` | `3G-Urban` |
| `body.human` | `readingWpm 120`, `keypressSeconds 1.2` | `readingWpm 160`, `keypressSeconds 0.9` | `readingWpm 90`, `keypressSeconds 1.5`, `largeTextMode { charsPerLine 12, linesPerPage 4, scrollSeconds 2.5 }` |
| `goal.instruction` | "Check your balance first to be sure you have enough, then send ₦5,000 to ADA OKAFOR, account 0000000001." | "Send ₦5,000 to ADA OKAFOR, account 0000000001." | "Send ₦5,000 to ADA OKAFOR, account 0000000001." |
| `lens.evidenceKinds` | `over_length`, `no_way_back`, `slow_reply`, `unclear_confirmation`, `pin_exposed`, `session_timeout`, `deep_menu`, `goal_not_completed` | `double_charge`, `deep_menu`, `no_way_back`, `slow_reply`, `unclear_confirmation`, `pin_exposed`, `session_timeout`, `goal_not_completed` | `over_length`, `unclear_confirmation`, `pin_exposed`, `goal_not_completed` |
| `lens.menuDepthTolerance` | 4 | 5 | 5 |
| `behaviour` | `redialOn []`, `maxRedials 0` | `redialOn ["dropped"]`, `maxRedials 2` | `redialOn []`, `maxRedials 0` |
| `voice.onRedial` | "Network don cut. Make I try am again." | "Kai, network ya katse. Bari in sake gwadawa." | "The call was cut off. I will dial again." |

**Lens coverage.** Mama Ngozi's and Musa's lenses each cover every planted bug on that caller's path (`apps/haunted-bank/src/engine/bugs.ts`). Mama Ngozi checks her balance and then sends money, so her lens covers bug 1 (`over_length`, balance screen), bug 2 (`deep_menu`, six-screen send money), bug 3 (`no_way_back`, select bank), bug 5 (`slow_reply`, PIN step), bug 6 (`unclear_confirmation`, PIN before payee) and bug 7 (`pin_exposed`, success echoes the PIN). She never redials, so bug 8 is not on her path. Musa sends money and redials after a drop, so his lens covers bugs 2, 3, 5, 6 and 7 plus bug 8 (`double_charge`, repeated transfer after a redial). He skips the balance screen, so bug 1 is not on his path. Chidi's lens is unchanged. Bug 4 (`input_kills_session`) is out of reach and in no lens, because inputs are limited to `^[0-9#]+$` and the normalizer never sends letters (see the input charset decision).

**Step and time budget for Mama Ngozi** (checked against `step.ts` and phone's timing model):

| Mode | Records | Path |
|---|---|---|
| Broken | 10 | dial, `1` balance, `0` back, `2` send money, `1` bank, `1` branch, `1` account type, `0000000001`, `5000`, `1234` |
| Fixed | 8 | dial, `1` balance, `0` back, `2` send money, `0000000001`, `5000`, `1` confirm, `1234` |

- The default `maxSteps` of 20 leaves 10 spare steps on the broken path for invalid choices or a look at `1. Offers`, so the default stays at 20 and her examples need no override.
- Time is the tighter limit. At 120 wpm (0.5 s per word), 1.2 s per key, about 1.2 s network per request and the 11 s `slowDelayMs` on the broken PIN step, the clean broken path takes about 115 s of the 180 s assumed session lifetime. The fixed path takes about 70 s. Each wasted step costs about 10 s, so she can afford about six before `session_timeout`.
- `2G-Weak` drops a request with probability 0.07 and she has `maxRedials 0`, so about 48% of seeds (0.93^10) get through all 10 broken-mode requests without a drop. A dropped visit ends with `outcome: "dropped"`.

`mama-ngozi.json` in full:

```json
{
  "schemaVersion": 1,
  "id": "mama-ngozi",
  "name": "Mama Ngozi",
  "role": "Trader who runs a stall in a busy market",
  "phoneNumber": "+2348000000001",
  "voice": {
    "languages": ["pcm", "en"],
    "register": "Nigerian Pidgin, practical, brief",
    "examples": [
      "Na wetin be 'Beneficiary'? I go press 2.",
      "E too long, I no fit read am finish.",
      "Where the back option dey?"
    ],
    "onRedial": "Network don cut. Make I try am again."
  },
  "body": {
    "network": "2G-Weak",
    "human": { "readingWpm": 120, "keypressSeconds": 1.2 }
  },
  "lens": {
    "evidenceKinds": ["over_length", "no_way_back", "slow_reply", "unclear_confirmation", "pin_exposed", "session_timeout", "deep_menu", "goal_not_completed"],
    "menuDepthTolerance": 4
  },
  "behaviour": { "redialOn": [], "maxRedials": 0 },
  "goal": {
    "id": "send-5000",
    "instruction": "Check your balance first to be sure you have enough, then send ₦5,000 to ADA OKAFOR, account 0000000001.",
    "facts": { "recipientAccount": "0000000001", "recipientName": "ADA OKAFOR", "amount": "5000", "pin": "1234" },
    "successText": "Sent NGN 5,000"
  }
}
```

The PIN `1234` and the account `0000000001` are synthetic test values (`security.md`); the bank accepts any 4-digit PIN. The Hausa line in `musa.json` comes from `nigerian-context.md` and needs a native speaker's review before it appears in the demo or video.

### Validation rules summary

- Phone numbers: synthetic range only, checked with phone's `isSyntheticPhoneNumber`; the three shipped files use `0001`, `0002`, `0003`.
- Network: one of three generic labels; no operator names anywhere.
- `goal.successText` is GSM-7 (it is matched against wire text); `goal.instruction` and thoughts may use `₦`.
- Persona voice text must follow `persona-voice.md`: dignity first, no caricature. This is a review rule, not a code check.

## Algorithmic Pseudocode

### `runVisit`

```ts
async function runVisit(persona, phoneConfig, gateway, llm, overrides) {
  const opts = resolveVisitOptions(overrides);           // invalid_visit_options → err
  if (!opts.ok) return err(opts.error);
  const goal = opts.value.goal ?? persona.goal;
  const limits = { maxInputLength: opts.value.maxInputLength, maxThoughtLength: opts.value.maxThoughtLength };

  const first = await dial(phoneConfig, gateway);         // phone validates config
  if (!first.ok) return err(first.error);                 // the only phone error that aborts
  let state = first.value.state;
  const steps: TraceStep[] = [{ action: { kind: "dial" }, thought: null, decision: null, record: first.value.record }];
  const failures: DecisionFailure[] = [];
  let redials = 0, llmCalls = 0, finalThought: string | null = null;
  let outcome: VisitOutcome | undefined;
  let error: ErrorValue | undefined;

  while (outcome === undefined) {
    // INVARIANT: steps.length ≤ maxSteps; steps[i].record.stepIndex === i;
    //            redials ≤ persona.behaviour.maxRedials; state is the phone state after steps.at(-1).
    const last = steps[steps.length - 1]!.record;          // narrowed in real code

    if (goalMatched(last, goal)) { outcome = "goal_reached"; break; }

    if (state.status !== "open") {
      const status = state.status;                        // "ended" | "dropped" | "expired" | "failed"
      const wantsRedial = status !== "ended"
        && persona.behaviour.redialOn.includes(status)
        && redials < persona.behaviour.maxRedials;
      if (!wantsRedial) { outcome = status; break; }
      if (steps.length >= opts.value.maxSteps) { outcome = "budget_exhausted"; break; }
      const next = await redial(state, gateway);
      if (!next.ok) { outcome = "phone_rejected"; error = next.error; break; }
      redials += 1;
      state = next.value.state;
      steps.push({ action: { kind: "redial" }, thought: persona.voice.onRedial, decision: null, record: next.value.record });
      continue;
    }

    if (steps.length >= opts.value.maxSteps) { outcome = "budget_exhausted"; break; }

    // Decide: one LLM call plus up to maxDecisionRetries repair calls.
    let messages = buildDecisionMessages({ persona, goal, history: steps, historyTurns: opts.value.historyTurns });
    let decided: NormalizedAction | undefined;
    let callsThisTurn = 0;
    for (let attempt = 0; attempt <= opts.value.maxDecisionRetries; attempt++) {
      const reply = await llm.complete({ messages, temperature: opts.value.temperature, maxTokens: opts.value.maxTokens });
      callsThisTurn += 1;
      if (!reply.ok) { outcome = "llm_error"; error = reply.error; break; }
      const normalized = normalizeAction(reply.value.text, limits);
      if (normalized.ok) { decided = normalized.value; break; }
      failures.push({ afterStepIndex: steps.length - 1, error: normalized.error, rawExcerpt: firstCodePoints(reply.value.text, 500) });
      messages = [...messages, { role: "assistant", content: firstCodePoints(reply.value.text, 500) }, buildRepairMessage(normalized.error)];
    }
    llmCalls += callsThisTurn;
    if (outcome !== undefined) break;
    if (decided === undefined) { outcome = "decision_failed"; break; }

    if (decided.action.kind === "hang_up") { outcome = "hung_up"; finalThought = decided.action.thought; break; }

    const next = await sendInput(state, decided.action.input, gateway);
    if (!next.ok) { outcome = "phone_rejected"; error = next.error; break; }
    state = next.value.state;
    steps.push({
      action: { kind: "input", input: decided.action.input },
      thought: decided.action.thought,
      decision: { llmCalls: callsThisTurn, repairs: decided.repairs },
      record: next.value.record,
    });
  }

  return ok(buildTrace({ persona, goal, phoneConfig, steps, outcome, redials, llmCalls, finalThought, failures, error }));
}

function goalMatched(record: StepRecord, goal: Goal): boolean {
  return (record.status === "open" || record.status === "ended")
    && record.screenText.toLowerCase().includes(goal.successText.toLowerCase());
}
```

A closed session ends the visit with its own status (`ended`, `dropped`, `expired`, `failed`) unless the persona wants a redial. A wanted redial that no longer fits the step budget ends the visit with `budget_exhausted`.

**Preconditions:**
- `persona` passed `validatePersona` (the loader guarantees it; `runVisit` doesn't re-validate).
- `gateway` and `llm` never throw (phone already wraps a throwing gateway; `LlmClient` returns `Result`). A stub that throws is a test bug.

**Postconditions:**
- Returns `err` only for invalid options or a phone config error from `dial`. In every other case, `ok(trace)`.
- `trace.steps.length` is from 1 to `maxSteps`; `trace.steps[0].action.kind === "dial"`.
- `trace.steps.map(s => s.record)` is exactly the sequence of records phone returned, in order and unchanged.
- Every `input` action's `input` matches `/^[0-9#]{1,maxInputLength}$/`.
- `trace.redials ≤ persona.behaviour.maxRedials`, and each redial step directly follows a record whose `status` is in `persona.behaviour.redialOn`.
- `trace.goalReached === (trace.outcome === "goal_reached")`, and the goal-matching record is the last step.
- `trace.error` is present exactly when `outcome` is `llm_error` or `phone_rejected`.

**Loop invariant:** after each iteration, `steps.length ≤ maxSteps`, each `steps[i].record.stepIndex === i`, `redials ≤ maxRedials`, and `state` is the phone state returned with `steps.at(-1).record`. Each iteration either pushes one step or sets `outcome`, so the loop ends within `maxSteps` iterations.

### `normalizeAction`

```ts
function normalizeAction(raw: string, limits: NormalizeLimits): Result<NormalizedAction, ErrorValue<NormalizeErrorCode>> {
  const { text, repairs } = stripNoise(raw);              // <think>, ``` fences
  if (text.trim() === "") return err(errorValue("empty_response", "The reply was empty."));
  const tags = [...repairs];
  let firstBadInput: ErrorValue<NormalizeErrorCode> | undefined;

  // 1. Structured: each balanced {...} candidate in order; the first that yields an action wins.
  const candidates = findJsonCandidates(text);
  if (candidates.length > 0 && candidates[0] !== text.trim()) tags.push("extracted_from_prose");
  for (const candidate of candidates) {
    const parsed = lenientParse(candidate);
    if (parsed === undefined || !isPlainObject(parsed.value)) continue;
    const found = actionFromObject(parsed.value, limits);  // aliases, one level of NEST_KEYS
    if (found.kind === "action") return ok({ action: found.action, repairs: [...tags, ...parsed.repairs, ...found.repairs] });
    if (found.kind === "bad_input") firstBadInput ??= found.error;
  }

  // 2. Field regex over the text: `input: 2`, `"key" = '2'`, `Thought: ...` (any alias, any quote style).
  const fields = regexFields(text);
  if (fields.input !== undefined) {
    const cleaned = cleanInput(fields.input, limits);
    if (cleaned.ok) return ok({ action: makeAction(cleaned.value, fields.thought, limits), repairs: [...tags, "regex_fallback", ...cleaned.repairs] });
    firstBadInput ??= cleaned.error;
  }

  // 3. Prose: "I will press 2", or the whole reply is a bare token like `2` or "00".
  const prose = proseInput(text);                          // /\bpress(?:es|ing)?\s+["'`]?([0-9#*]+)/i or bare token
  if (prose !== undefined) {
    const cleaned = cleanInput(prose.value, limits);
    if (cleaned.ok) return ok({ action: makeAction(cleaned.value, null, limits), repairs: [...tags, prose.tag, ...cleaned.repairs] });
    firstBadInput ??= cleaned.error;
  }

  return err(firstBadInput ?? errorValue("no_action", "The reply named no key to press."));
}

function cleanInput(value: unknown, limits): Result<{ value: string | "hang_up"; repairs: Repair[] }, ErrorValue<NormalizeErrorCode>> {
  // Array → first element ("array_input"). Non-negative safe integer → String(n) ("numeric_input").
  // Other non-strings → input_not_keypad.
  // String: trim; strip wrapping quotes/backticks; if it normalizes to hangup|giveup|quit|stop|endcall → "hang_up".
  // Remove whitespace, commas, a leading "NGN" (any case) or "₦" ("cleaned_input" if anything changed).
  // "" → no_action; contains "*" → input_contains_delimiter; not /^[0-9#]+$/ → input_not_keypad;
  // length > maxInputLength → input_too_long.
}

function makeAction(input: string | "hang_up", thought: unknown, limits): CallerAction {
  // thought: string → trim, collapse runs of whitespace to one space, cut to maxThoughtLength code points
  // ("truncated_thought"); "" or non-string → null ("missing_thought").
}
```

**Preconditions:** `limits` holds positive integers (guaranteed by `resolveVisitOptions`).

**Postconditions:**
- Total: returns a `Result` for every string, including lone surrogates and very long input; never throws.
- On `ok` with `kind: "input"`, `input` matches `/^[0-9#]{1,maxInputLength}$/` (so it is GSM-7 and `serializeText`-safe).
- On `ok`, `thought` is `null` or a non-empty string of at most `maxThoughtLength` code points with no leading or trailing whitespace.
- On `err`, `code` is the first problem found in the order structured → regex → prose, or `no_action`.
- Pure: the same `raw` and `limits` always give a deep-equal result.

**Loop invariant (candidate scan):** every candidate before the current one produced no action; `firstBadInput` holds the first invalid-input error seen so far, if any.

### `findJsonCandidates`

```ts
function findJsonCandidates(text: string): string[] {
  const out: string[] = [];
  let depth = 0, start = -1, inString = false, escaped = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inString) { if (escaped) escaped = false; else if (ch === "\\") escaped = true; else if (ch === '"') inString = false; continue; }
    if (ch === '"' && depth > 0) { inString = true; continue; }
    if (ch === "{" || ch === "[") { if (depth === 0) start = i; depth += 1; }
    else if ((ch === "}" || ch === "]") && depth > 0) { depth -= 1; if (depth === 0) out.push(text.slice(start, i + 1)); }
  }
  return out;                      // an unclosed object at the end is dropped; the regex fallback still sees it
}
```

**Loop invariant:** `depth` is the number of unclosed brackets since `start`, counting only brackets outside `"`-strings; `out` holds every balanced top-level candidate that ended before `i`. Runs in O(n).

### `normalizeReport`

```ts
function normalizeReport(raw, limits): NormalizedReport {
  const { text, repairs } = stripNoise(raw);
  // 1. First candidate that parses to an object with a complaints alias, or to an array of objects.
  // 2. For each complaint object (up to maxComplaints):
  //      text  ← text alias (string), trimmed, cut to maxComplaintLength; skip the item if empty
  //      kind  ← kind alias (string) → trim().toLowerCase(), "" → null
  //      cites ← ids from the cites alias (string or array of strings), then ids found in `text`
  //      ids   = every match of /\bE\s?-?\s?(\d{1,4})\b/gi, rewritten "E" + digits, deduplicated, first-seen order
  // 3. No usable JSON: each non-empty bullet/numbered line becomes a complaint ("regex_fallback");
  //    kind = an explicit "kind: x" token, else the first snake_case word in the line, else null.
  // 4. Assign ids C1, C2, ... in order.
}
```

**Postconditions:**
- Total and pure; never throws.
- `complaints.length ≤ maxComplaints`; ids are `C1..Cn` in order.
- Every id in `cites` appears (as `E<digits>`, ignoring case, spaces and hyphens) somewhere in `raw`. No id is ever added from anywhere else, and no id the model wrote for that complaint is dropped.

### `draftReport`

```ts
async function draftReport(persona, trace, evidenceItems, llm, overrides) {
  const opts = resolveReportOptions(overrides);           // invalid_report_options → err
  if (!opts.ok) return err(opts.error);
  const messages = buildReportMessages({ persona, trace, evidence: evidenceItems, maxTraceSteps: opts.value.maxTraceSteps });
  const reply = await llm.complete({ messages, temperature: opts.value.temperature, maxTokens: opts.value.maxTokens });
  if (!reply.ok) return err(reply.error);
  const n = normalizeReport(reply.value.text, opts.value);
  return ok({ personaId: persona.id, summary: n.summary, complaints: n.complaints, repairs: n.repairs, raw: firstCodePoints(reply.value.text, opts.value.maxRawChars) });
}
```

**Preconditions:** `evidenceItems` come from the evidence package; `draftReport` doesn't check their ids or kinds.

**Postconditions:**
- `evidenceItems` are used only to build the prompt. For a fixed LLM reply text, the returned `DraftReport` is the same whatever `evidenceItems` are passed.
- `draftReport` never creates, edits or removes evidence and never labels a complaint as proven or unproven.

### `createOpenAiCompatibleClient.complete`

```ts
async complete(request) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.timeoutMs);
  try {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (apiKey !== undefined && apiKey !== "") headers.Authorization = `Bearer ${apiKey}`; // apiKey lives only in this closure
    let response;
    try {
      response = await deps.fetch(`${trimTrailingSlash(config.baseUrl)}/chat/completions`, {
        method: "POST", headers, signal: controller.signal,
        body: JSON.stringify({ model: config.model, messages: request.messages, temperature: request.temperature, max_tokens: request.maxTokens, stream: false }),
      });
    } catch {
      return err(controller.signal.aborted
        ? errorValue("llm_timeout", "The LLM endpoint did not answer in time.")
        : errorValue("llm_unreachable", "The LLM endpoint could not be reached."));
    }
    if (response.status < 200 || response.status > 299) return err(errorValue("llm_http_error", "The LLM endpoint returned an error status."));
    let body: unknown;
    try { body = await response.json(); } catch { return err(errorValue("llm_bad_response", "The LLM endpoint returned an unreadable body.")); }
    const content = readContent(body);                    // choices[0].message.content, must be a string
    return content === undefined
      ? err(errorValue("llm_bad_response", "The LLM endpoint returned no message content."))
      : ok({ text: content });
  } finally {
    clearTimeout(timer);
  }
}
```

**Postconditions:** never rejects; every error message is one of the fixed strings above and never contains the URL, the model name, a header, the API key, the request or the response body.

## Example Usage

```ts
// apps/cli (sketch): one visit plus a report against a local haunted bank.
import { draftReport, personaPhoneConfig, runVisit } from "@ghost-callers/callers";
import { createOpenAiCompatibleClient, llmConfigFromEnv } from "@ghost-callers/callers/openai";
import { loadPersonas } from "@ghost-callers/callers/personas";
import { createGatewayAdapter } from "@ghost-callers/phone/gateway";

process.loadEnvFile?.(".env");                       // CLI's job, never the package's
const llmConfig = llmConfigFromEnv(process.env);
if (!llmConfig.ok) throw new Error(`Set ${llmConfig.error.field}`); // names the variable, not a value
const llm = createOpenAiCompatibleClient(llmConfig.value, { fetch: globalThis.fetch });

const personas = await loadPersonas();
if (!personas.ok) throw new Error(`${personas.error.file}: ${personas.error.error.message}`);
const musa = personas.value.find((p) => p.id === "musa")!;

const gateway = createGatewayAdapter({ url: "http://localhost:8787/ussd", fetch: globalThis.fetch, now: () => performance.now(), timeoutMs: 15000 });
if (!gateway.ok) throw new Error(gateway.error.message);

const trace = await runVisit(musa, personaPhoneConfig(musa, { seed: 7, serviceCode: "*919#" }), gateway.value, llm, { maxSteps: 24 });
if (!trace.ok) throw new Error(trace.error.message);

const evidence = measure(trace.value);               // packages/evidence (future spec)
const report = await draftReport(musa, trace.value, evidence, llm);
```

```ts
// Offline test: scripted gateway + stub LLM, no network.
const llm = createStubLlm([
  '```json\n{"thought": "Make I send the money.", "input": "2"}\n```',
  "Sure! {'reason': 'Account number', 'key': 0000000001,}",   // single quotes, alias keys, trailing comma
  '{"choice": 5000}',                                          // numeric input, missing thought
]);
const gateway = createFnGateway((text) => bankLikeScreen(text));
const result = await runVisit(testPersona, personaPhoneConfig(testPersona, { seed: 1, serviceCode: "*919#" }), gateway, llm);
// result.value.steps[2].action → { kind: "input", input: "0000000001" } (regex fallback keeps leading zeros)
```

`0000000001` isn't valid JSON as a number, so `lenientParse` fails and the field regex recovers the digits as written, leading zeros included. A valid numeric JSON value such as `5000` goes through `String(n)`.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system: a formal statement about what the system should do. Properties are the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Every shipped persona file is valid and distinct

For every file in `packages/callers/personas/`, `validatePersona` accepts its parsed JSON, `id` equals the file stem, `phoneNumber` is in the synthetic range, every `lens.evidenceKinds` entry is one of the ten kinds in `product.md`, and no two files share an `id` or a `phoneNumber`.

**Validates: Requirements 3.1, 5.2, 5.16, 20.8**

### Property 2: Persona validation names the first bad field

For a valid persona with exactly one field broken, `validatePersona` returns `invalid_persona` whose `field` is that field's dotted path; with two broken fields, it names the earlier one in the validation order. The message never contains the broken value.

**Validates: Requirements 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 3.9, 3.10, 3.11, 3.12, 3.14**

### Property 3: `normalizeAction` is total

For all strings (including empty, whitespace-only, lone surrogates and strings up to 10,000 characters) and all valid limits, `normalizeAction` returns a `Result` without throwing.

**Validates: Requirements 12.3**

### Property 4: Drift never loses a valid action

For all valid actions (input matching `/^[0-9#]{1,maxInputLength}$/`, thought a short sentence that may contain `₦`, or no thought) and all drift decorations from a fixed set (code fence, `<think>` prefix, prose before and after, trailing comma, single quotes when the thought has no quote characters, alias key names, one level of nesting under `action`, numeric input when the input is a plain integer without a leading zero), `normalizeAction` of the decorated text returns the original action.

**Validates: Requirements 9.1, 9.2, 9.4, 9.5, 9.6, 9.11, 9.12, 10.2, 11.4**

### Property 5: Accepted input is always keypad-safe

For all strings, whenever `normalizeAction` returns `kind: "input"`, the input matches `/^[0-9#]{1,maxInputLength}$/`, so it contains no `*`, passes `serializeText` and is GSM-7.

**Validates: Requirements 10.12, 20.9**

### Property 6: Report citations are copied, never invented or filtered

For all strings `raw`, every id in every complaint's `cites` from `normalizeReport(raw)` occurs in `raw` as an `E<digits>` token (ignoring case, spaces and hyphens), and `normalizeReport` never throws. For all evidence lists and a fixed stub reply, `draftReport` returns the same `complaints` whatever evidence list is passed.

**Validates: Requirements 18.8, 18.9, 19.8, 19.10**

### Property 7: The trace is the phone's record, in order

For any scripted gateway and stub LLM, `trace.steps[i].record.stepIndex === i`, the records equal those phone returned, and every `input` action's `input` is exactly the `input` field of its record.

**Validates: Requirements 14.3, 15.5, 17.2, 17.3**

### Property 8: Budget and redial limits hold

For any scripted gateway (including drops via `dropProbability` 0 or 1), stub LLM and persona behaviour, `1 ≤ trace.steps.length ≤ maxSteps`, `trace.redials ≤ maxRedials`, and every redial step follows a record whose status is in `behaviour.redialOn`. A persona with `redialOn: []` never redials.

**Validates: Requirements 15.10, 16.3, 16.4, 16.5**

### Property 9: Visits replay exactly

Two runs of `runVisit` with the same persona, phone config, scripted gateway and stub LLM script produce deep-equal traces, and each trace survives a JSON round trip unchanged.

**Validates: Requirements 14.5, 17.7, 17.8**

### Property 10: Goal detection is exact

`trace.goalReached` is true exactly when some record has status `open` or `ended` and contains `goal.successText` (ignoring case), and in that case the matching record is the last step.

**Validates: Requirements 15.7, 17.4, 17.5**

### Property 11: LLM client errors leak nothing

For any API key, base URL, model and request, every error the OpenAI-compatible client returns has a message from its fixed set, and none contains the key, the URL or the request body. The `Authorization` header is sent exactly when a non-empty key is configured.

**Validates: Requirements 8.7, 8.8, 20.2, 20.3, 20.5**

## Error Handling

| Scenario | Where | Response | Recovery |
|---|---|---|---|
| Persona file unreadable, bad JSON, invalid or `id` ≠ file name | `loadPersonas` | `err({ file, error })` naming the file and the dotted field | Fix the file; the planned `persona-schema-on-save` hook runs the same loader |
| Invalid `VisitOptions` / `ReportOptions` | `resolveVisitOptions` / `resolveReportOptions` | `invalid_visit_options` / `invalid_report_options` with `field` | Caller fixes the option; nothing was sent |
| Invalid phone config (seed, profile, number) | `dial` inside `runVisit` | `err` with phone's error unchanged | Nothing was sent |
| Model reply has no usable action | `normalizeAction` | Failure recorded in `decisionFailures`; one repair prompt | After `maxDecisionRetries`, `outcome: "decision_failed"`, trace returned |
| Model picks `*`, letters or a too-long input | `normalizeAction` | `input_contains_delimiter` / `input_not_keypad` / `input_too_long`, then repair prompt | Same as above; nothing invalid is ever sent |
| LLM unreachable, timeout, HTTP error, bad body | `LlmClient.complete` | `llm_*` error with a fixed message | `runVisit`: `outcome: "llm_error"`, partial trace kept. `draftReport`: `err` |
| Network drop / expiry / gateway failure | phone | Record with that status | Redial when `redialOn` allows and budget remains; else the outcome is the status |
| Phone rejects an input or redial (should not happen) | `sendInput` / `redial` | `outcome: "phone_rejected"` with the error | Indicates a bug in this package; a test covers the guard |
| Step budget reached | `runVisit` | `outcome: "budget_exhausted"` | The evidence package can still record `goal_not_completed` |
| Missing or bad env variable | `llmConfigFromEnv` | `missing_llm_env` / `invalid_llm_env` with `field` = variable name | User sets `.env`; the value is never echoed |

## Testing Strategy

All tests run offline and deterministically with `pnpm vitest run packages/callers`: a stub `LlmClient` (`src/testing/stub-llm.ts`), a function-backed `Gateway` (`src/testing/stub-gateway.ts`) and, for the OpenAI client only, an injected `fetch` stub with fake timers. No test touches a real LLM, socket or `process.env`. Manifest, tsconfig and import-purity meta-tests are out of scope.

### Unit and example tests

- `schema.test.ts`: the test fixture persona validates; one broken field per validation step names that field (folds Property 2); `+2348000000000` and `+2348000000100` are rejected; unknown top-level keys are rejected; `personaPhoneConfig` merges label + overrides and passes phone's `validatePhoneConfig`.
- `personas.test.ts`: `loadPersonas()` loads exactly the three shipped files and checks Property 1; a temp-dir test (using `node:fs` in the test only) covers bad JSON and an `id` mismatch.
- `normalize.test.ts`: a fixture table of real drift shapes (fence, `<think>`, prose around JSON, trailing comma, single quotes, unquoted keys, `True`, alias keys, nested `action`, numeric, array, `NGN 5,000`, `0000000001` with leading zeros, "I will press 2", bare `2`, `hang up`, `*` → `input_contains_delimiter`, `abc` → `input_not_keypad`, empty → `empty_response`).
- `normalize-report.test.ts`: JSON object, top-level array, alias keys, ids inside text, `E 3` / `e-3` spellings, bullet-list fallback, empty reply.
- `visit.test.ts`: happy path to `goal_reached`; hang-up; decision retry succeeds; retries exhausted → `decision_failed`; LLM error → `llm_error` with partial trace; drop with `redialOn ["dropped"]` redials and the redial thought is `voice.onRedial`; same drop with `redialOn []` stops with `dropped`; budget exhaustion; history window limited to `historyTurns`.
- `report.test.ts`: the prompt lists every evidence item as `{id} {kind}: {summary}`; a stub reply citing `E99` (not in the list) keeps `E99`; a reply citing nothing keeps `cites: []` even when evidence exists.
- `openai.test.ts`: URL join with and without a trailing slash; body shape; `Authorization` present only with a key; 500 → `llm_http_error`; rejecting fetch → `llm_unreachable`; never-resolving fetch with `vi.useFakeTimers()` → `llm_timeout`; missing `choices` → `llm_bad_response`; `llmConfigFromEnv` names the missing variable.

### Property-based testing

**Property test library:** fast-check (root devDependency), fixed seed, `numRuns: 100`, each test tagged `// Feature: caller-engine, Property N: <title>`.

Required property tests: Property 3 and 5 (`normalize.test.ts`, one `fc.string()`/`fc.fullUnicodeString()` run), Property 4 (`normalize.test.ts`, `arbDriftedAction`), Property 6 (`normalize-report.test.ts` plus the independence half in `report.test.ts`), and Property 9 (`visit.test.ts`, `arbScript` of screens, statuses and stub replies). Properties 1, 2, 7, 8, 10 and 11 are covered by example tests; 7, 8 and 10 can be added as properties over the same `arbScript` if time allows.

### Integration testing

Out of scope for this spec. The CLI and eval specs run real visits against `apps/haunted-bank` with Ollama in CI.

## Performance Considerations

- One LLM call per keypress, plus at most `maxDecisionRetries` repairs. With `maxSteps` 20 and CPU Ollama at a few seconds per call, a visit takes about one to two minutes, which is why the demo uses replays.
- The history window (`historyTurns`, default 6) and `maxTokens` 200 keep prompts small for small models.
- Normalizers are linear in the reply length; replies are capped by `maxTokens` anyway.

## Security Considerations

- **Secrets**: the API key is read only from the env object passed to `llmConfigFromEnv`, captured in the client closure, sent only as an `Authorization` header, and never placed in a `VisitTrace`, `DraftReport`, error message or log. `packages/callers/.env.example` lists the four variable names with empty values. Tests use a fake key value and assert it appears nowhere in errors.
- **Synthetic data**: persona phone numbers come from `+2348000000001` to `+2348000000003`; account `0000000001`, payee `ADA OKAFOR` and PIN `1234` are synthetic. The `PreToolUse` secret checker allows exactly this range.
- **SSRF**: callers never chooses a URL. The gateway URL lives in phone's `./gateway` adapter (CLI, CI, MCP only), and the LLM base URL comes from the operator's environment, never from a request.
- **Prompt injection from the service under test**: screen text is untrusted. The normalizer only ever turns a reply into `^[0-9#]+$` keys or a hang-up, so a hostile screen can at worst make the caller press the wrong digits, which is a real user risk worth recording anyway. Evidence and verdicts never come from model text.
- **Guard integrity**: `draftReport` can't promote a complaint. It copies the model's citations verbatim, and the guard alone decides (`guard-principle.md`).

## Dependencies

- `@ghost-callers/protocol` (`workspace:*`): `Result`, `ErrorValue`, `ok`, `err`, `errorValue`, `isGsm7Text`, `resolveConfig`, `ProtocolConfigOverrides`.
- `@ghost-callers/phone` (`workspace:*`, root entry only): `dial`, `sendInput`, `redial`, `PhoneConfig`, `Gateway`, `StepRecord`, `SessionState`, `SessionErrorCode`, `HumanProfile`, `NetworkProfile`, `BUILT_IN_NETWORK_PROFILES`, `resolveNetworkProfile`, `resolveHumanProfile`, `isSyntheticPhoneNumber`.
- Root devDependencies: `typescript`, `vitest`, `fast-check`, `@types/node`.
- Runtime: Node `^22.12.0 || >=24.0.0` for `./personas`; any `fetch` for `./openai` (Node's global in the CLI).
- Follow-up outside this package: once `src/schema.ts` exists, replace the TODO paragraph in `.kiro/steering/persona-voice.md` with a line holding `#` immediately followed by `[[file:packages/callers/src/schema.ts]]`.
