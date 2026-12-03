# Design Document

## Overview

`@ghost-callers/phone` (folder `packages/phone`) plays the gateway and the handset at once. It sends Africa's Talking USSD callback requests, simulates a weak network and a human who reads and types at a finite speed, keeps a per-session clock, and records one `StepRecord` for every step. It never judges a reply; `packages/evidence` and `packages/guard` do that later from the recorded measurements.

Four facts shape the design:

1. **The core is a pure function of its input.** `dial`, `sendInput` and `redial` take a `SessionState` (or a `PhoneConfig` to start one) and a `Gateway`, and return a new `SessionState` plus a `StepRecord`. All randomness comes from a `Prng` value carried inside the state; all timing comes from formulas over a `HumanProfile`, a `NetworkProfile` and a `Draw`. Nothing reads `Date.now`, `Math.random`, `setTimeout` or `fetch` directly, so a run from a given seed is bit-for-bit replayable and the logic is safe to import into the browser.
2. **The only network code is one thin adapter.** `gateway.ts` implements `Gateway` with an injected `fetch`, clock and timeout. It is excluded from the "Core_Module" purity rule on purpose and is reached only through a separate `./gateway` subpath export, mirroring how `apps/haunted-bank` keeps its browser-safe engine apart from its Hono shell. `apps/web` must never import this subpath (`security.md`); only the CLI, CI and the MCP server do.
3. **The package reuses the protocol package, it does not re-implement it.** Request encoding (`encodeRequest`), text joining (`serializeText`), response checking (`validateResponse`), screen measurement (`measureReply`), way-back detection (`detectWayBack`), the reply/session timing checks (`checkReplyDeadline`, `checkSessionLifetime`) and the merged screen/timing limits (`resolveConfig`) all come from `@ghost-callers/protocol`. The phone number shape check (`decodeRequest`) is reused too; only the synthetic-range check on top of it is new, because that is a data policy (`security.md`), not a protocol rule.
4. **One rule decides a step's status.** Whatever happens on the wire (a gateway error, an invalid reply, a drop, an expiry before or after sending, an `END`, or a `CON` within the lifetime) maps to exactly one of the five `SessionStatus` values through one function, so every property and every caller of the simulator agrees on what "the session is now closed" means.

Scope: Requirements 1 to 7. Personas, the caller loop, evidence ids, the guard, the Haunted Bank and the web UI are out of scope.

### Decisions

| Decision | Choice | Why |
|---|---|---|
| PRNG algorithm | [mulberry32](https://github.com/bryc/code/blob/master/jshash/PRNGs.md#mulberry32) | A 1-line, 32-bit, well-known public-domain generator whose entire state is one `uint32`. Plain-data state and bit-for-bit reproducibility (Requirements 2.5, 2.6) fall out for free; speed and statistical quality are more than enough for simulating network jitter and drop decisions. |
| `sessionId` generation | `` `sid-${seed}-${redialCount}` `` | Deterministic from data already in `SessionState`, so generating one never consumes a `Draw` and never breaks the fixed draw order (Requirement 6.3). Distinct `redialCount` values within one `SessionState` give distinct ids (Requirement 6.8) without needing a clock or a real UUID. |
| Field order for `invalid_human_profile` | `readingWpm`, `keypressSeconds`, `charsPerLine`, `linesPerPage`, `scrollSeconds` | Requirement 4.6 lists the checks in a sentence, not a table; this fixes one order, mirroring the explicit ordered tables for `invalid_network_profile` (3.4) and `invalid_config` (protocol). The two `Large_Text_Mode` fields are only checked when `largeTextMode` is present. |
| Validation order inside `validatePhoneConfig` | Seed → Network_Profile → Human_Profile → Protocol_Config → `serviceCode`/`phoneNumber` shape (via `encodeRequest`/`decodeRequest`) → synthetic MSISDN range | Exactly Requirement 5.1's order, with 5.2's range check appended as the next check on the same pipeline. |
| Dropped-step `serverMs` | always `0` | The reply is discarded (Requirement 6.4), so no duration was actually measured for it; recording `0` keeps the field a non-negative integer without inventing a number. `networkMs` is still recorded, because the attempt leaving the phone is itself simulated network time. |
| Gateway Adapter timeout | `setTimeout` + `AbortController`, both inside `gateway.ts` only | The Adapter_Module is explicitly excluded from the Core_Module purity rule (Requirement 1.3's definition), so it is the one file allowed to use real timers. Tests drive it with `vi.useFakeTimers()` and an injected `fetch` stub, never a real socket (Requirement 7.9). |
| Rounding | `Math.round` everywhere a formula says "rounded to the nearest integer" | Matches the wording exactly and is the one rounding rule used throughout the protocol package and `apps/haunted-bank`. |

### Research notes

- `.kiro/steering/ussd-protocol.md` and `security.md` are the source for the request fields, the `CON `/`END ` prefixes, the reply deadline, the session lifetime assumption and the synthetic phone number range.
- Reading `packages/protocol/src/*.ts` (not just `index.ts`) confirmed the exact exported signatures used below: `resolveConfig(overrides?)` returns `Result<ProtocolConfig, ErrorValue<"invalid_config">>` and validates only `gsm7Septets`, `ucs2Units`, `replyDeadlineMs`, `sessionLifetimeMs`; `checkReplyDeadline`/`checkSessionLifetime` take a plain `durationMs`/`elapsedMs` number and a `ProtocolConfig` and reject a negative, infinite or `NaN` duration with `invalid_duration`; `decodeRequest` validates `serviceCode` against `/^\*\d+(?:\*\d+)*#$/` and `phoneNumber` against the general E.164 shape `/^\+[1-9]\d{7,14}$/` only, leaving the synthetic range to this package; `measureReply`/`detectWayBack`/`validateResponse` are all synchronous and total (never throw).
- [mulberry32](https://github.com/bryc/code/blob/master/jshash/PRNGs.md#mulberry32) (public domain, by bryc) is a widely used single-`uint32`-state generator; this package reimplements its small step function directly rather than adding a dependency, since `tech.md` keeps the dependency list to one workspace package.

## Architecture

```mermaid
graph LR
  subgraph "packages/phone"
    subgraph "core (pure, browser-safe) - entry: src/index.ts"
      PRNG[prng.ts]
      NET[network.ts]
      HUM[human.ts]
      CFG[config.ts] --> PRNG
      CFG --> NET
      CFG --> HUM
      SESS[session.ts] --> CFG
      SESS --> NET
      SESS --> HUM
      SESS --> PRNG
    end
    subgraph "adapter - entry: src/gateway.ts (./gateway subpath)"
      GW[gateway.ts]
    end
    subgraph "test-only"
      STUB[testing/stub-gateway.ts]
      ARB[testing/arbitraries.ts]
    end
  end
  P["@ghost-callers/protocol"]
  CFG --> P
  SESS --> P
  GW --> P
  STUB -. implements Gateway .-> SESS
  CLI["apps/cli, apps/mcp-server, CI"] -->|imports| GW
  WEB["apps/web"] -.never imports.-> GW
  WEB -->|imports| SESS
```

### Package layout

```
packages/phone/
  package.json           # @ghost-callers/phone, exports "." and "./gateway"
  tsconfig.json           # extends ../../tsconfig.base.json, include ["src"], noEmit
  tsconfig.build.json      # rootDir src, outDir dist, excludes tests + src/testing, customConditions []
  src/
    index.ts              # "." entry: re-exports prng, network, human, config, session (no gateway)
    gateway.ts             # "./gateway" entry: the Adapter_Module, the only file that imports fetch
    prng.ts                # Prng, createPrng, nextDraw
    network.ts             # NetworkProfile, BUILT_IN_NETWORK_PROFILES, resolveNetworkProfile
    human.ts               # HumanProfile, LargeTextMode, wordCount/pageCount/readTypeTime, resolveHumanProfile
    config.ts              # PhoneConfig, ValidatedPhoneConfig, isSyntheticPhoneNumber, validatePhoneConfig
    session.ts             # SessionState, StepRecord, Gateway, dial, sendInput, redial
    prng.test.ts
    network.test.ts
    human.test.ts
    config.test.ts
    session.test.ts         # example tests + Properties 9, 10, 11, 13
    session.properties.test.ts  # Properties 12, 14 (required), 15 (required)
    gateway.test.ts
    testing/
      stub-gateway.ts       # Stub_Gateway: a scripted Gateway for tests
      arbitraries.ts        # shared fast-check generators
```

### Package wiring

`package.json`, following `tech.md`:

```json
{
  "name": "@ghost-callers/phone",
  "type": "module",
  "private": true,
  "exports": {
    ".": {
      "@ghost-callers/source": "./src/index.ts",
      "types": "./dist/index.d.ts",
      "default": "./dist/index.js"
    },
    "./gateway": {
      "@ghost-callers/source": "./src/gateway.ts",
      "types": "./dist/gateway.d.ts",
      "default": "./dist/gateway.js"
    }
  },
  "scripts": {
    "typecheck": "tsc --noEmit",
    "build": "tsc -p tsconfig.build.json"
  },
  "dependencies": {
    "@ghost-callers/protocol": "workspace:*"
  }
}
```

Import rules:

- `src/prng.ts`, `src/network.ts`, `src/human.ts`, `src/config.ts` and `src/session.ts` (the Core_Module files) import only ECMAScript built-ins and `@ghost-callers/protocol`. No `node:*`, no `fetch`, no `Date.now`, no `setTimeout`, no `Math.random`, no `process`.
- `src/gateway.ts` (the Adapter_Module) may additionally use `fetch`, `AbortController`, `setTimeout` and `clearTimeout`, all as real globals; it still imports no Node-only API, so it stays usable from a CLI, CI or an MCP server.
- `src/testing/**` is test-only and is never imported by any of the five Core_Module files or by `gateway.ts`.

## Components and Interfaces

### `prng.ts`

```ts
/** Plain-data PRNG state: one unsigned 32-bit integer, round-trips through JSON unchanged. */
export interface Prng {
  readonly state: number;
}

export type PrngErrorCode = "invalid_seed";

/** Creates a Prng from a Seed (an integer from 0 to 4294967295). */
export function createPrng(seed: number): Result<Prng, ErrorValue<PrngErrorCode>>;

/** Advances the Prng by one step: returns the Draw (in [0, 1)) and the next Prng. Never mutates `prng`. */
export function nextDraw(prng: Prng): { readonly draw: number; readonly next: Prng };
```

`nextDraw` is [mulberry32](https://github.com/bryc/code/blob/master/jshash/PRNGs.md#mulberry32)'s step function, written to take and return plain state instead of closing over a mutable variable:

```ts
function step(state: number): { draw: number; next: number } {
  const a = (state + 0x6d2b79f5) | 0;
  let t = Math.imul(a ^ (a >>> 15), 1 | a);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  const draw = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  return { draw, next: a >>> 0 };
}
```

### `network.ts`

```ts
export interface NetworkProfile {
  readonly name: string;
  readonly networkCode: string;    // placeholder, never a real operator's code
  readonly latencyMs: number;      // non-negative integer
  readonly jitterMs: number;       // non-negative integer
  readonly dropProbability: number; // 0 to 1
}

/** Applies to every Built_In_Profiles value: latency/jitter/drop are assumptions, networkCode is a placeholder. */
export interface NetworkProfileMetadata {
  readonly assumption: boolean;
  readonly networkCodeIsPlaceholder: boolean;
}
export const BUILT_IN_NETWORK_PROFILE_METADATA: NetworkProfileMetadata;

export const BUILT_IN_NETWORK_PROFILES: Readonly<Record<"2G-Weak" | "2G-Rural" | "3G-Urban", NetworkProfile>>;

export type NetworkProfileErrorCode = "invalid_network_profile";
export function resolveNetworkProfile(
  profile: NetworkProfile,
): Result<NetworkProfile, ErrorValue<NetworkProfileErrorCode>>;

/** Property 4: networkMs = round(latencyMs + deviation), deviation in [-jitterMs, +jitterMs) from `draw1`, floored at 0. */
export function computeNetworkMs(profile: NetworkProfile, draw: number): number;

/** Property 4: dropped exactly when `draw2 < profile.dropProbability`. */
export function computeDropped(profile: NetworkProfile, draw: number): boolean;
```

`BUILT_IN_NETWORK_PROFILES` (concrete defaults, all labelled assumptions — see `security.md` and `product.md` on synthetic/placeholder data):

| Profile | `latencyMs` | `jitterMs` | `dropProbability` | `networkCode` |
|---|---|---|---|---|
| `2G-Weak` | 1200 | 500 | 0.07 | `GHOST-2GW` |
| `2G-Rural` | 2200 | 900 | 0.15 | `GHOST-2GR` |
| `3G-Urban` | 350 | 120 | 0.01 | `GHOST-3GU` |

This ordering satisfies Requirement 3.1 and `.kiro/steering/nigerian-context.md`: `2G-Rural` has the highest `latencyMs` and `dropProbability`, `2G-Weak` sits between the other two on both, and `3G-Urban` has the lowest of each. Reply deadline (10000 ms) and session lifetime (180000 ms, an assumption) are not repeated here: they come unchanged from `@ghost-callers/protocol`'s `DEFAULT_PROTOCOL_CONFIG` through `resolveConfig`.

### `human.ts`

```ts
export interface LargeTextMode {
  readonly charsPerLine: number;  // positive integer
  readonly linesPerPage: number;  // positive integer
  readonly scrollSeconds: number; // non-negative, finite
}

export interface HumanProfile {
  readonly readingWpm: number;       // positive, finite
  readonly keypressSeconds: number;  // non-negative, finite
  readonly largeTextMode?: LargeTextMode;
}

export type HumanProfileErrorCode = "invalid_human_profile";
export function resolveHumanProfile(
  profile: HumanProfile,
): Result<HumanProfile, ErrorValue<HumanProfileErrorCode>>;

export function wordCount(text: string): number;
export function pageCount(text: string, mode: LargeTextMode): number;
export function readingTime(previousScreenText: string, profile: HumanProfile): number;
export function typingTime(input: string, profile: HumanProfile): number;
export function scrollOverhead(previousScreenText: string, profile: HumanProfile): number;
export function readTypeTime(previousScreenText: string, input: string, profile: HumanProfile): number;
```

- `wordCount`: the number of maximal runs of non-whitespace characters (`text.split(/\s+/).filter(Boolean).length`).
- `pageCount`: split `text` on `\n`; wrap each resulting line at `charsPerLine`, breaking at spaces and splitting any single word longer than `charsPerLine` into `charsPerLine`-sized chunks; `pageCount` is `Math.ceil(totalWrappedLines / linesPerPage)`, at least 1 (an empty `text` still occupies one wrapped line).
- `readingTime` = `Math.round((wordCount(previousScreenText) * 60000) / profile.readingWpm)`.
- `typingTime` = `Math.round(profile.keypressSeconds * 1000 * input.length)`.
- `scrollOverhead` = `Math.round(profile.largeTextMode.scrollSeconds * 1000 * (pageCount(previousScreenText, profile.largeTextMode) - 1))` when `largeTextMode` is present, else `0`.
- `readTypeTime` = `readingTime + typingTime + scrollOverhead`.

### `config.ts`

```ts
export interface PhoneConfig {
  readonly seed: number;
  readonly phoneNumber: string;
  readonly serviceCode: string;
  readonly network: NetworkProfile;
  readonly human: HumanProfile;
  readonly protocol?: ProtocolConfigOverrides; // from @ghost-callers/protocol
}

/** The pieces already resolved once, so session.ts never re-validates them. */
export interface ValidatedPhoneConfig {
  readonly seed: number;                   // the validated Seed, kept for sessionId generation
  readonly phoneNumber: string;
  readonly serviceCode: string;
  readonly network: NetworkProfile;
  readonly human: HumanProfile;
  readonly protocolConfig: ProtocolConfig; // from @ghost-callers/protocol
  readonly prng: Prng;
}

export type PhoneConfigErrorCode =
  | PrngErrorCode
  | NetworkProfileErrorCode
  | HumanProfileErrorCode
  | ConfigErrorCode          // "invalid_config", from resolveConfig
  | RequestDecodeErrorCode   // from decodeRequest: missing_field/duplicate_field/empty_field/invalid_service_code/invalid_phone_number
  | "invalid_msisdn";

/** Exactly the synthetic range from security.md: +2348000000001 to +2348000000099. */
export function isSyntheticPhoneNumber(value: string): boolean;

/**
 * Validates a PhoneConfig in the fixed order: seed, network profile, human
 * profile, protocol config overrides, then serviceCode/phoneNumber shape
 * (built and decoded through encodeRequest/decodeRequest so the protocol
 * package's own regexes are reused, not re-implemented), then the synthetic
 * MSISDN range. Returns the first Error_Value found, or a ValidatedPhoneConfig
 * that carries the validated seed through unchanged as `seed`, next to the
 * Prng created from it.
 */
export function validatePhoneConfig(
  config: PhoneConfig,
): Result<ValidatedPhoneConfig, ErrorValue<PhoneConfigErrorCode>>;
```

`isSyntheticPhoneNumber` uses the same pattern as `apps/haunted-bank`'s `isSyntheticMsisdn`: `/^\+23480000000(0[1-9]|[1-9][0-9])$/`.

### `session.ts`

```ts
export type SessionStatus = "open" | "ended" | "dropped" | "expired" | "failed";

export interface SessionState {
  readonly config: ValidatedPhoneConfig;
  readonly prng: Prng;
  readonly sessionId: string;
  readonly inputs: readonly string[];   // inputs sent so far in the current session
  readonly redialCount: number;
  readonly elapsedSessionMs: number;
  readonly lastScreenText: string;
  readonly status: SessionStatus;
  readonly stepsInSession: number;      // internal: steps taken in the current session so far (menuDepth bookkeeping)
  readonly totalSteps: number;          // internal: steps taken across the whole run (stepIndex bookkeeping)
}

export interface StepRecord {
  readonly stepIndex: number;
  readonly sessionId: string;
  readonly input: string;               // "" for a dial or redial step
  readonly screenText: string;          // "" when no reply was parsed
  readonly replyKind: ReplyKind | null; // null when no reply was parsed
  readonly screen: ScreenMeasurement;   // measureScreen(screenText, protocolConfig); never null
  readonly serverMs: number;
  readonly networkMs: number;
  readonly simulatedReadTypeMs: number;
  readonly elapsedSessionMs: number;
  readonly replyLate: boolean;          // checkReplyDeadline(serverMs, protocolConfig).late
  readonly dropped: boolean;
  readonly wayBack: WayBack;            // detectWayBack(screenText); never null
  readonly menuDepth: number;
  readonly redialCount: number;
  readonly status: SessionStatus;
  readonly error?: ErrorValue;          // present only when status is "failed"
}

export interface GatewayResponse {
  readonly httpReply: HttpReply; // from @ghost-callers/protocol
  readonly serverMs: number;
}

export interface Gateway {
  send(request: UssdRequest): Promise<Result<GatewayResponse, ErrorValue>>;
}

export interface StepOutcome {
  readonly state: SessionState;
  readonly record: StepRecord;
}

export type SessionErrorCode = PhoneConfigErrorCode | "input_contains_delimiter" | "session_closed";

/** Validates the config (Requirements 5.1, 5.2) and sends the first (empty-text) request. */
export function dial(
  config: PhoneConfig,
  gateway: Gateway,
): Promise<Result<StepOutcome, ErrorValue<SessionErrorCode>>>;

/** Sends one more input in an open session, or rejects without changing `state`. */
export function sendInput(
  state: SessionState,
  input: string,
  gateway: Gateway,
): Promise<Result<StepOutcome, ErrorValue<SessionErrorCode>>>;

/** Starts a brand-new session (new sessionId, empty text, elapsedSessionMs reset, redialCount + 1). */
export function redial(
  state: SessionState,
  gateway: Gateway,
): Promise<Result<StepOutcome, ErrorValue<SessionErrorCode>>>;
```

All three delegate to one internal `runStep(state, kind, input, gateway)`. The algorithm, shared by every step:

1. **Guard clauses** (`sendInput` only): if `state.status !== "open"`, return `session_closed`, `state` unchanged. Else compute `nextInputs = [...state.inputs, input]` and call `serializeText(nextInputs)`; if it errs (`input_contains_delimiter`), return that error, `state` unchanged.
2. **New session id**: for `dial`/`redial`, `sessionId = sid-${config.seed}-${redialCount}` (`config` is the `ValidatedPhoneConfig`, whose `seed` field holds the validated Seed) with the session's current `redialCount` (0 for the first dial, incremented first for a redial); for `sendInput`, `sessionId = state.sessionId` unchanged.
3. **`simulatedReadTypeMs`**: `0` for `dial`/`redial`; `readTypeTime(state.lastScreenText, input, human)` for `sendInput`.
4. **Pre-send expiry check** (Requirement 6.5): `prospective = (kind === "sendInput" ? state.elapsedSessionMs : 0) + simulatedReadTypeMs`. If `prospective > protocolConfig.sessionLifetimeMs`, record the step with `status: "expired"`, `serverMs: 0`, `networkMs: 0`, `elapsedSessionMs: prospective`, no `Draw`s taken and no `gateway.send` call; close the session (`status` becomes the session's new status too).
5. **Otherwise, take the two Draws in order** (Requirement 6.3): `draw1` via `nextDraw` → `networkMs = computeNetworkMs(network, draw1)`; `draw2` via `nextDraw` on the resulting `Prng` → `dropped = computeDropped(network, draw2)`.
6. **Build and send the request**: `{ sessionId, serviceCode: config.serviceCode, phoneNumber: config.phoneNumber, networkCode: network.networkCode, text: serializeText(...).value }`, where `text` is `""` for `dial`/`redial` and the serialized `nextInputs` for `sendInput`. Call `gateway.send(request)` unconditionally (even when `dropped`, so the attempt is simulated).
7. **Interpret the result** in two parts: one clock update shared by every post-send branch, then the status mapping.
   - **a. Pick `serverMs`:**
     - `0` when `dropped` is `true` (the reply is discarded, so no duration is attributed to it), whatever the Gateway returned.
     - `0` when `gateway.send` returned an error (or threw), because no `GatewayResponse` exists.
     - Otherwise the `GatewayResponse`'s `serverMs`. This includes the case where `validateResponse(httpReply)` later fails: a response did arrive, so its measured duration is kept.
   - **b. Advance the clock once, before branching:** `elapsedSessionMs = previousElapsedMs + simulatedReadTypeMs + networkMs + serverMs`, where `previousElapsedMs` is `state.elapsedSessionMs` for `sendInput` and `0` for `dial`/`redial` (the same base as Step 4). Every post-send branch below records this value; none recomputes it.
   - **c. Map the status, in order:**
     - `dropped` is `true` → `status: "dropped"`, `screenText: ""`; close the session. The Gateway's actual return value (success or error) is ignored.
     - `gateway.send` returned an error, or `validateResponse(httpReply)` returned an error → `status: "failed"`, `error` set to that `ErrorValue`, `screenText: ""`; close the session.
     - Otherwise, if `checkSessionLifetime(elapsedSessionMs, protocolConfig).expired`, `status: "expired"`; else if `reply.kind === "END"`, `status: "ended"`; else `status: "open"`. Both `"expired"` and `"ended"` close the session; `"open"` keeps it open, sets `lastScreenText = reply.screenText` and `inputs = nextInputs`.
   - Because Step 4's pre-send expiry also records `previousElapsedMs + simulatedReadTypeMs` with `networkMs` and `serverMs` both `0`, every step on every branch (`open`, `ended`, `expired` before or after sending, `dropped`, `failed`) satisfies `elapsedSessionMs = previousElapsedMs + simulatedReadTypeMs + networkMs + serverMs` with all three addends non-negative. This is what guarantees Property 14 (the session clock only moves forward) on every branch, not only on a normal reply.
8. **Fill in the rest of the record** uniformly, whatever branch was taken: `screen = measureScreen(screenText, protocolConfig)`, `wayBack = detectWayBack(screenText)`, `replyLate = checkReplyDeadline(serverMs, protocolConfig).late`, `menuDepth`/`stepIndex` from the bookkeeping counters (§ Data Models), `redialCount` from the session.

### `gateway.ts` (Adapter_Module)

```ts
export interface FetchResponseLike {
  readonly status: number;
  readonly headers: { get(name: string): string | null };
  text(): Promise<string>;
}
export type FetchLike = (
  url: string,
  init: { method: "POST"; headers: Record<string, string>; body: string; signal: AbortSignal },
) => Promise<FetchResponseLike>;

export interface GatewayAdapterOptions {
  readonly url: string;
  readonly fetch: FetchLike;     // injected; this is the only module that may be given a real fetch
  readonly now: () => number;    // injected millisecond clock
  readonly timeoutMs: number;
}

export type GatewayAdapterErrorCode = "invalid_url" | "unreachable" | "timeout";

export function createGatewayAdapter(
  options: GatewayAdapterOptions,
): Result<Gateway, ErrorValue<"invalid_url">>;
```

`createGatewayAdapter` parses `options.url` with the global `URL` constructor and checks `protocol` is `http:` or `https:`; anything else (relative, unparsable, `ftp:`, ...) is `invalid_url` with `field: "url"`. On success it returns a `Gateway` whose `send`:

1. Builds the body with `encodeRequest(request)` and POSTs it with header `Content-Type: application/x-www-form-urlencoded`, racing an `AbortController` timed out at `timeoutMs` via `setTimeout`.
2. On a thrown error from `fetch` itself (not an abort), returns `err(errorValue("unreachable", "The request could not reach the callback URL."))`.
3. On an abort, returns `err(errorValue("timeout", "The request was not answered within the configured timeout."))`.
4. On a response, reads `status`, `headers.get("Content-Type")` and `await text()`, measures `serverMs = Math.max(0, Math.round(options.now() - startedAtMs))`, clears the timeout, and returns `ok({ httpReply: { status, contentType, body }, serverMs })` — unchanged, whatever the status or body, leaving all judgement to `session.ts`.

Every error message is one of the three fixed strings above; none of them is built from `options.url`, a header, the body or `error.message` (Requirement 7.7).

## Data Models

```mermaid
classDiagram
  class Prng { +state: number }
  class NetworkProfile { +name +networkCode +latencyMs +jitterMs +dropProbability }
  class HumanProfile { +readingWpm +keypressSeconds +largeTextMode? }
  class LargeTextMode { +charsPerLine +linesPerPage +scrollSeconds }
  class PhoneConfig { +seed +phoneNumber +serviceCode +network +human +protocol? }
  class ValidatedPhoneConfig { +seed +phoneNumber +serviceCode +network +human +protocolConfig +prng }
  class SessionState { +config +prng +sessionId +inputs +redialCount +elapsedSessionMs +lastScreenText +status +stepsInSession +totalSteps }
  class StepRecord { +stepIndex +sessionId +input +screenText +replyKind +screen +serverMs +networkMs +simulatedReadTypeMs +elapsedSessionMs +replyLate +dropped +wayBack +menuDepth +redialCount +status +error? }
  class GatewayResponse { +httpReply +serverMs }
  HumanProfile --> LargeTextMode
  PhoneConfig --> NetworkProfile
  PhoneConfig --> HumanProfile
  ValidatedPhoneConfig --> NetworkProfile
  ValidatedPhoneConfig --> HumanProfile
  ValidatedPhoneConfig --> Prng
  SessionState --> ValidatedPhoneConfig
  SessionState --> Prng
```

All five of these types (plus `Gateway`/`GatewayResponse`) are plain data: no class instances, no functions, no `undefined` in a value that is ever serialized. `SessionState.stepsInSession` and `.totalSteps` are implementation-internal counters (not named in the requirements glossary) that make `StepRecord.menuDepth` and `.stepIndex` simple field reads rather than something a caller has to recompute.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Seeded draws are deterministic, bounded and JSON-safe

For all seeds and counts `n` from 0 to 200, two `Prng`s created from the same seed produce deep-equal sequences of `n` draws, every draw is in the range from 0 up to but not including 1, `nextDraw` never mutates the `Prng` value it was given, and every produced `Prng` state survives `JSON.parse(JSON.stringify(state))` unchanged.

**Validates: Requirements 2.1, 2.2, 2.4, 2.5, 2.6**

### Property 2: Invalid seeds are rejected

For all numbers that are not integers from 0 to 4294967295, `createPrng` returns the error `invalid_seed` with `field` set to `"seed"`.

**Validates: Requirements 2.3**

### Property 3: Network profile validation accepts good data and names the first bad field

For all `NetworkProfile`s, `resolveNetworkProfile` returns the profile unchanged when `name`, `networkCode`, `latencyMs`, `jitterMs` and `dropProbability` all pass their checks, and otherwise returns `invalid_network_profile` naming the first of these five fields, checked in that order, that fails.

**Validates: Requirements 3.3, 3.4**

### Property 4: Simulated network timing and drop decisions follow the profile

For all `NetworkProfile`s and draws, the computed `networkMs` equals `latencyMs` plus a deviation from `-jitterMs` to `+jitterMs` derived from the first draw, rounded to an integer and never negative, and the step is marked dropped exactly when the second draw is less than `dropProbability` — including at the boundaries `dropProbability` 0 (never dropped) and 1 (always dropped).

**Validates: Requirements 3.5, 3.6, 3.7, 3.8**

### Property 5: Human profile validation accepts good data and names the first bad field

For all `HumanProfile`s, `resolveHumanProfile` returns the profile unchanged when `readingWpm`, `keypressSeconds`, `charsPerLine`, `linesPerPage` and `scrollSeconds` (the last two checked only when `largeTextMode` is present) all pass their checks, and otherwise returns `invalid_human_profile` naming the first of these fields, checked in that order, that fails.

**Validates: Requirements 4.6**

### Property 6: Read_Type_Time matches the timing formula and is never negative

For all valid `HumanProfile`s and screen texts, `readTypeTime` equals `readingTime` plus `typingTime` plus `scrollOverhead` computed by the stated formulas (`scrollOverhead` is 0 without `largeTextMode`), and the result is always a non-negative integer.

**Validates: Requirements 4.1, 4.2, 4.3, 4.4, 4.5, 4.7**

### Property 7: Large-text mode never reads and types faster

For all valid `HumanProfile`s with `largeTextMode` and all screen texts, `readTypeTime` is greater than or equal to `readTypeTime` of the same profile with `largeTextMode` removed.

**Validates: Requirements 4.8**

### Property 8: Phone config validation checks pieces in order

For all `PhoneConfig`s with at most one invalid piece among the seed, the network profile, the human profile, the protocol config overrides and the phone number's synthetic range, `validatePhoneConfig` returns the error from whichever of these five pieces is first, in that order, to be invalid, and returns a `ValidatedPhoneConfig` when all five are valid.

**Validates: Requirements 5.1, 5.2**

### Property 9: Dialling and sending input build the right request

For all valid `PhoneConfig`s and input scripts, `dial` sends a `UssdRequest` with an empty `text` and the configured `networkCode`, and each later `sendInput` sends a `UssdRequest` whose `text` is `serializeText` of the inputs sent so far in that session and whose `sessionId` matches the dial step's.

**Validates: Requirements 5.3, 5.4**

### Property 10: Every step record is complete, plain-JSON bookkeeping

For all valid `PhoneConfig`s and scripts run against a `Stub_Gateway`, every produced `StepRecord` has exactly the fields listed in Requirement 5.6, survives a JSON round trip unchanged with no `undefined`, `NaN` or function value, has `simulatedReadTypeMs` equal to 0 for a dial or redial step and to `readTypeTime` otherwise, and has `menuDepth` equal to that step's position within its current session.

**Validates: Requirements 5.6, 5.7, 5.8, 6.1**

### Property 11: A bad input or a closed session is rejected without changing state

For all `SessionState`s and inputs, `sendInput` returns `input_contains_delimiter` and leaves the `SessionState` deep-equal to before the call when the input contains `*`, and returns `session_closed` and leaves the `SessionState` unchanged when the session's status is not `open`.

**Validates: Requirements 5.9, 5.10**

### Property 12: The session status always matches what happened on the wire

For all valid `PhoneConfig`s and scripts run against a `Stub_Gateway` that can be scripted to return an error, an invalid `HttpReply`, a `CON` reply, an `END` reply, or be flagged to drop or to exceed the session lifetime before or after the reply: the resulting status is `failed` with an `error` field exactly when the gateway failed or the reply was invalid; `dropped`, with `screenText` `""`, exactly when that step was flagged dropped; `expired`, with `serverMs` and `networkMs` both 0 and no call reaching the gateway, exactly when the lifetime was already exceeded before sending; `expired` exactly when the lifetime is exceeded once the reply is received; `ended` exactly on a valid `END` reply within the lifetime; and `open` otherwise. Every one of these statuses closes the session except `open`.

**Validates: Requirements 5.11, 5.12, 6.4, 6.5, 6.6**

### Property 13: Redialling starts a fresh session

For all `SessionState`s, `redial` returns a state with a new `sessionId`, no inputs, `elapsedSessionMs` 0 and `redialCount` one more than before; and for all sequences of redials from the same starting `SessionState`, every `sessionId` produced is distinct from every one produced before it, while the `sessionId` stays the same across any non-redial steps taken in between.

**Validates: Requirements 6.7, 6.8**

### Property 14: The session clock only moves forward

For all valid `PhoneConfig`s, input scripts and `Stub_Gateway` responses (including errors, invalid `HttpReply`s, forced drops and over-the-lifetime delays), the `elapsedSessionMs` values of the `StepRecord`s within one session are non-decreasing in step order, and each equals the previous value (0 for a dial or redial step) plus that step's `simulatedReadTypeMs`, `networkMs` and `serverMs`, whatever the step's status: `open`, `ended`, `expired` (before or after sending), `dropped` or `failed`.

**Validates: Requirements 6.2, 6.9**

### Property 15: Replaying the same script from the same seed is exact

For all valid `PhoneConfig`s, input scripts and `Stub_Gateway` responses, running the script twice from the same `PhoneConfig` and the same seed produces deep-equal lists of `StepRecord`s and deep-equal final `SessionState`s.

**Validates: Requirements 6.10**

### Property 16: The adapter accepts only absolute http(s) URLs

For all strings, creating a Gateway Adapter with that string as the callback URL succeeds exactly when the string parses as an absolute `http:` or `https:` URL, and otherwise returns `invalid_url` with `field` set to `"url"`.

**Validates: Requirements 7.1**

### Property 17: The adapter sends the encoded request and reports the response unchanged

For all `UssdRequest`s, injected fetch responses (any status and body, valid or not) and clock readings, the Gateway Adapter POSTs `encodeRequest(request)` with `Content-Type: application/x-www-form-urlencoded`, and returns a `GatewayResponse` whose `HttpReply` holds exactly the stubbed status, `Content-Type` and body and whose `serverMs` is the non-negative difference of the two clock readings — whatever the response's validity.

**Validates: Requirements 7.2, 7.3, 7.6**

### Property 18: Adapter error messages never leak request or response content

For all callback URLs, thrown fetch errors and timeout scenarios, every `ErrorValue` message the Gateway Adapter returns is one of its fixed strings and never contains the callback URL, a header value, a body, or the thrown error's message.

**Validates: Requirements 7.7**

## Error Handling

- Every function that can fail returns `Result<T, ErrorValue<Code>>` from `@ghost-callers/protocol`; nothing in this package throws for a bad input, and every `Result`-returning function is total.
- Error messages are fixed strings naming only the failing check or field, matching the rule already followed throughout `@ghost-callers/protocol`: a message never repeats a supplied seed, profile value, phone number, URL, header or body (Requirements 7.7; general principle carried from `packages/protocol/src/result.ts`).
- `validatePhoneConfig` and `runStep` never throw even when the injected `Gateway` throws synchronously; a `Gateway.send` call is always wrapped so a thrown error becomes `Promise.reject`, which `dial`/`sendInput`/`redial` treat the same as a gateway-returned `err(...)` (status `"failed"`).
- `createGatewayAdapter`'s `Gateway.send` never rejects: `fetch` throwing, the abort firing, or an HTTP error status are all turned into a `Result`, so a caller of `session.ts` never needs a `try`/`catch`.
- Full error code inventory: `invalid_seed` (`prng.ts`), `invalid_network_profile` (`network.ts`), `invalid_human_profile` (`human.ts`), `invalid_config` (reused from `@ghost-callers/protocol`), `missing_field`/`duplicate_field`/`empty_field`/`invalid_service_code`/`invalid_phone_number` (reused from `decodeRequest`), `invalid_msisdn` (`config.ts`), `input_contains_delimiter` (reused from `serializeText`), `session_closed` (`session.ts`), `invalid_url`/`unreachable`/`timeout` (`gateway.ts`).

## Testing Strategy

**Dual approach.** Unit/example tests cover specific scenarios, boundaries and the items in Requirements 1, 3, 5, 6 and 7 that are static facts or single failure modes rather than universal properties (listed below). Property tests (Properties 1 to 18 above) cover every acceptance criterion that states or implies a "for all". Every property test uses [fast-check](https://github.com/dubzzz/fast-check) (already a root devDependency per `tech.md`), a fixed seed and `numRuns: 100` at minimum, and is tagged with a comment in the format:

```ts
// Feature: simulated-phone, Property 14: The session clock only moves forward
```

**Shared generators** (`src/testing/arbitraries.ts`): `arbSeed`, `arbValidNetworkProfile`/`arbBrokenNetworkProfile` (exactly one bad field), `arbValidHumanProfile`/`arbBrokenHumanProfile`, `arbPhoneConfig`, `arbScreenText`, `arbInput` (never containing `*`), `arbScript` (a list of inputs, optionally ending the modelled session), and `arbStubbedScript`, which pairs a script with a `Stub_Gateway` response for each step (a `CON`, an `END`, an error, an invalid `HttpReply`, or a flag to force a drop or an over-the-lifetime delay) so Property 12 can exercise every branch of the status rule from one generator.

**`src/testing/stub-gateway.ts`**: `createStubGateway(responses: readonly StubbedResponse[]): Gateway` returns each scripted `GatewayResponse` or `ErrorValue` in order; it is the only `Gateway` the test suite ever uses (Requirement 7.9), and `src/gateway.ts`'s own tests use an injected `FetchLike` stub instead, never a real socket.

**Unit/example tests** (not properties, per the prework above):

| Area | Test | Requirements |
|---|---|---|
| Package shape | `index.ts` exports nothing from `src/testing/`; every file outside `gateway.ts` and `testing/` imports only ECMAScript built-ins and `@ghost-callers/protocol` (a short static source scan, mirroring `apps/haunted-bank`'s `purity.test.ts`) | 1.2, 1.3 |
| Built-in network profiles | `BUILT_IN_NETWORK_PROFILES` ordering (`2G-Rural` highest latency/drop, `2G-Weak` middle, `3G-Urban` lowest) and metadata | 3.1, 3.2 |
| Protocol function reuse | one scripted happy-path session and one with an invalid `HttpReply`, asserting `measureReply`, `detectWayBack` and `validateResponse` are the values actually used to build the record | 5.5 |
| Draw order | one fixed seed, one scripted step, asserting the first `Draw` produces the expected `networkMs` and the second the expected `dropped` | 6.3 |
| Gateway Adapter failures | injected `fetch` that rejects synchronously → `unreachable`; injected `fetch` plus `vi.useFakeTimers()` that never resolves before `timeoutMs` → `timeout` | 7.4, 7.5 |
| Gateway Adapter purity | `gateway.ts` reads no `process.env` and takes the URL only from `options.url` | 7.8 |

**Commands**: `pnpm vitest run packages/phone` runs every test in this package; `pnpm typecheck` and `pnpm build` (`tsc -p packages/phone/tsconfig.build.json`, called by the root scripts) must also pass. All tests run offline and deterministically — no network, no real timers outside the two Gateway Adapter failure tests (which use `vi.useFakeTimers()`, not a real clock), no `Math.random`.
