# Design Document

## Overview

`@ghost-callers/haunted-bank` (folder `apps/haunted-bank`) is the demo USSD service `*919#` that Ghost Callers haunts. It offers 1. Check balance, 2. Send money and 0. Exit, in two modes: **broken** (8 planted bugs, one per evidence kind) and **fixed** (none).

Three facts shape the design:

1. **The engine is a pure function of its input.** `handleUssdStep` replays every input in `text` from the main menu, takes the ledger and the clock (`nowMs`) as data, and returns the reply, a reported server delay and the next ledger. It holds no session state, does no I/O and never waits. That makes it browser-safe for `apps/web` and makes Properties 1 to 6 cheap to run 100 times each.
2. **The service is a thin Hono shell.** It decodes the form POST with `decodeRequest`, picks the mode per request from `?mode=`, reads and writes one in-memory ledger store per mode, waits `serverDelayMs` with an injectable `sleep`, and writes the reply with `formatReply`. All bank behaviour lives in the engine.
3. **One property suite, two modes.** Each property is defined once, parameterised by mode. It must pass on fixed mode and find a counterexample on broken mode. The results are committed as `apps/haunted-bank/results/pbt-broken-mode.json`, and a drift test keeps that file honest.

Scope: Requirements 1 to 17. Airtime, live LLM callers, evidence ids and the guard are out of scope.

### Decisions

| Decision | Choice | Why |
|---|---|---|
| `duplicateWindowMs` default | **600000 (10 minutes)** | Longer than the 180 s session lifetime assumption plus a few redials, so a drop-and-redial retry is always caught. Short enough that a deliberate second payment of the same amount to the same payee later in the day goes through. |
| `slowDelayMs` default | 11000 | Just past the 10 s reply deadline, so `slow_reply` is a clear measurement. |
| Fixed-mode delay | `fastDelayMs`, default 0, allowed 0 to 1000 | Keeps Requirement 5.5 true by construction and keeps the HTTP property test fast. |
| Idempotency key | `phoneNumber` + recipient account + amount | Requirement 5.8. The debit list doubles as the idempotency record, so there is one source of truth. |
| Where the broken delay applies | The step whose last input is entered on the PIN screen | That is the "slow lookup" moment, after the caller presses send. |
| Screen ids in `Step_Result` | Extra field `screenId` | Lets the test driver and the web demo follow the flow without matching on screen text. Not part of the wire format. |
| Matrix writer | `vitest run --mode pbt-matrix` | Vitest's `--mode` sets `import.meta.env.MODE` ([Vitest PR #2893](https://github.com/vitest-dev/vitest/pull/2893)), so one test file can write the artifact in that mode and check for drift otherwise, with no cross-platform env-var tooling. |
| Engine `EvidenceKind` type | Local union in the engine | `packages/evidence` doesn't exist yet. When it lands, `PLANTED_BUGS` switches to its type. |

### Research notes

- The steering file `ussd-protocol.md` is the source for the request fields, the `CON `/`END ` prefixes, the 182-septet ceiling, the 10 s reply deadline and the 180 s session lifetime assumption.
- Every screen text below was measured with the real `measureScreen` from `packages/protocol` (built `dist/`), and its way back was checked with `detectWayBack`. The counts in the tables are those measured values.
- Hono's `c.text()` sets `Content-Type: text/plain; charset=UTF-8`. `validateResponse` strips parameters before comparing the media type, so it accepts that header.
- Hono's `app.request(path, init)` runs a request in memory with no socket, which is what the HTTP property test and the route tests use.

## Architecture

```mermaid
graph LR
  subgraph "apps/haunted-bank"
    subgraph "engine (pure, browser-safe)"
      E[engine.ts<br/>subpath ./engine] --> STEP[engine/step.ts<br/>handleUssdStep]
      STEP --> SCR[engine/screens.ts]
      STEP --> LED[engine/ledger.ts]
      STEP --> CFG[engine/config.ts]
      SCR --> FMT[engine/format.ts]
    end
    subgraph "service (Node)"
      MAIN[server/main.ts] --> ENV[server/env.ts<br/>loadServiceConfig]
      MAIN --> APP[server/app.ts<br/>createApp]
      APP --> STORE[server/ledger-store.ts<br/>one store per mode]
      APP --> STEP
    end
  end
  P["@ghost-callers/protocol"]
  STEP --> P
  CFG --> P
  APP --> P
  WEB[apps/web] -. "imports only ./engine" .-> E
```

### Package layout

```
apps/haunted-bank/
  package.json            # @ghost-callers/haunted-bank, exports "." and "./engine"
  tsconfig.json           # extends ../../tsconfig.base.json, include ["src"], noEmit
  tsconfig.build.json     # rootDir src, outDir dist, excludes tests + src/testing, customConditions []
  .env.example            # BANK_MODE=, SLOW_DELAY_MS=, PORT=
  results/
    pbt-broken-mode.json  # committed PBT_Matrix_Artifact
  src/
    engine.ts             # subpath entry: re-exports the engine's public surface
    engine/
      types.ts            # BankMode, ScreenId, StepInput, StepResult, LedgerState, ...
      config.ts           # BankConfig, DEFAULT_BANK_CONFIG, resolveBankConfig
      format.ts           # formatNaira
      ledger.ts           # seedLedger, isSyntheticMsisdn, balance lookup, findDuplicate, addDebit
      screens.ts          # screen text builders for both modes
      bugs.ts             # PLANTED_BUGS
      step.ts             # handleUssdStep: replay loop + transition table
    server/
      env.ts              # loadServiceConfig(env)
      ledger-store.ts     # LedgerStore interface, createMemoryLedgerStore
      app.ts              # createApp(options): Hono app
      main.ts             # process entry: env -> config -> serve()
    index.ts              # "." entry: service API + re-export of the engine surface
    testing/              # test-only: arbitraries, transfer driver, property definitions, matrix runner
    *.test.ts             # tests beside the code
```

### Package wiring

`package.json`, following `tech.md`:

```json
{
  "name": "@ghost-callers/haunted-bank",
  "type": "module",
  "private": true,
  "exports": {
    ".": {
      "@ghost-callers/source": "./src/index.ts",
      "types": "./dist/index.d.ts",
      "default": "./dist/index.js"
    },
    "./engine": {
      "@ghost-callers/source": "./src/engine.ts",
      "types": "./dist/engine.d.ts",
      "default": "./dist/engine.js"
    }
  },
  "scripts": {
    "typecheck": "tsc --noEmit",
    "build": "tsc -p tsconfig.build.json",
    "start": "node dist/server/main.js",
    "pbt:matrix": "vitest run --root ../.. --mode pbt-matrix apps/haunted-bank/src/matrix.test.ts"
  },
  "dependencies": {
    "@ghost-callers/protocol": "workspace:*",
    "hono": "catalog:",
    "@hono/node-server": "catalog:"
  }
}
```

`hono` and `@hono/node-server` are already in the `catalog:` block of `pnpm-workspace.yaml`. Shared tooling (TypeScript, Vitest, fast-check) stays at the root.

Import rules:

- `src/engine.ts` and `src/engine/**` import only from `./engine/*.js` siblings and `@ghost-callers/protocol`. No `node:*`, no `hono`, no `process`, no `setTimeout`, no `Date.now()`.
- `src/server/**` may import the engine, protocol, `hono`, `@hono/node-server` and Node APIs. Only `server/main.ts` reads `process.env`.
- `src/testing/**` is test-only and is never imported by `src/engine/**` or `src/server/**`.

### Request flow

```mermaid
sequenceDiagram
  participant GW as Gateway / simulator
  participant APP as createApp (Hono)
  participant ST as LedgerStore[mode]
  participant EN as handleUssdStep
  GW->>APP: POST /ussd?mode=fixed (form body)
  APP->>APP: resolve mode (query or default), decodeRequest, isSyntheticMsisdn
  APP->>ST: snapshot()
  APP->>EN: { mode, config, phoneNumber, sessionId, text, nowMs: now(), ledger }
  EN-->>APP: { reply, screenId, serverDelayMs, ledger: next }
  APP->>ST: apply(next)
  APP->>APP: await sleep(serverDelayMs)
  APP-->>GW: 200 text/plain "CON ..." or "END ..."
```

`snapshot()`, `handleUssdStep` and `apply()` run synchronously with no `await` between them, so on Node's single event loop no other request can interleave with a ledger update. The wait happens after `apply`, which satisfies Requirement 8.5 even when a slow broken-mode reply is still pending.

## Components and Interfaces

### Engine entry (`src/engine.ts`)

```ts
export { handleUssdStep } from "./engine/step.js";
export { DEFAULT_BANK_CONFIG, resolveBankConfig } from "./engine/config.js";
export { seedLedger, isSyntheticMsisdn } from "./engine/ledger.js";
export { formatNaira } from "./engine/format.js";
export { PLANTED_BUGS } from "./engine/bugs.js";
export type {
  BankMode, BankConfig, ScreenId, StepInput, StepResult,
  LedgerState, CallerAccount, Payee, Debit, PlantedBug, PlantedBugKind,
} from "./engine/types.js";
```

`src/index.ts` re-exports all of the above plus `createApp`, `loadServiceConfig`, `createMemoryLedgerStore` and their types.

### `handleUssdStep(input: StepInput): StepResult` (`engine/step.ts`)

Algorithm:

1. Look up the caller account for `input.phoneNumber` in `input.ledger.callers`. If there is none, return `END This number is not registered for *919#.` with the ledger unchanged.
2. `inputs = parseText(input.text)`. Start at state `{ screen: "main", stack: [], draft: {}, hint: undefined }`.
3. For each input `k` at index `i`, with `isLast = i === inputs.length - 1`:
   - If the state is already an `END` (an earlier input closed the session), stop and return `END Session already ended. Dial *919# again.` with the ledger unchanged and no debit.
   - Otherwise apply `transition(state, k, ctx)`, where `ctx` carries the mode, config, ledger, caller, `nowMs`, `sessionId` and `isLast`.
4. Render the final state with `screens.ts` and return `{ reply, screenId, serverDelayMs, ledger }`.

Navigation rules, shared by both modes unless the transition table says otherwise:

- A forward move pushes the current screen onto `stack`. `0` pops it (Requirement 2.4). On `main`, `0` returns the exit `END` (Requirement 2.5).
- An input the screen doesn't offer keeps the screen, sets `hint = "Invalid choice. Try again."` and keeps the session open (Requirement 2.7). The hint is cleared by the next input.
- Only `0` is the back key, matching `classifyInput`. `00` is not offered on any fixed screen and is treated as an invalid choice.
- The debit is added only inside the PIN transition and only when `isLast` is true (Requirement 6.4). A PIN followed by more inputs reaches the "Session already ended" branch above, so a replayed or extended text never debits.

Transition table (fixed mode):

| Screen | Input | Next |
|---|---|---|
| `main` | `1` | `balance` |
| `main` | `2` | `recipient` |
| `main` | `0` | `END` exit |
| `balance` | `1` | `offers` |
| `balance` / `offers` | `0` | back |
| `recipient` | a payee account number | `amount` (draft.recipient set) |
| `recipient` | other, not `0` | `recipient`, hint `Account not found` |
| `amount` | digits only, value 1 to balance | `confirm` (draft.amount set) |
| `amount` | digits only, value 0 | `amount`, hint `Enter an amount of at least NGN 1` |
| `amount` | digits only, value over balance | `amount`, hint `Insufficient funds` |
| `amount` | any non-digit character | `amount_numbers_only` re-ask (a `CON`) |
| `confirm` | `1` | `pin` |
| `confirm` | `2` | `END` cancelled |
| `pin` | exactly 4 ASCII digits | complete transfer (below) |
| `pin` | other, not `0` | `pin`, hint `Enter 4 digits` |

Amount parsing: an input matching `/^[0-9]+$/` is a number. Leading zeros are dropped. More than 15 digits is treated as over the balance, so `Number` never loses precision on a value that matters.

Completing a transfer in fixed mode (`isLast` true):

1. If `findDuplicate(ledger, phone, recipient, amount, nowMs, duplicateWindowMs)` finds a debit, return the same success `END` text that debit produced and leave the ledger unchanged (Requirement 5.8).
2. Else if the balance is now below the amount, return `END Insufficient funds. No money was sent.`
3. Else `addDebit` and return `END Sent NGN 5,000 to ADA OKAFOR. Thank you.`

Broken-mode differences (each one a planted bug, everything else as fixed, Requirement 4.10):

| Bug | Kind | Change from fixed |
|---|---|---|
| 1 | `over_length` | `balance` renders the long marketing text (242 septets at `NGN 50,000`). |
| 2 | `deep_menu` | `main` + `2` goes to `select_bank` → `select_branch` → `account_type` → `recipient` → `amount` → `pin`. Six screens. |
| 3 | `no_way_back` | `select_bank` offers neither `0` nor `00`. `0` there is an invalid choice. |
| 4 | `input_kills_session` | A non-digit character on `amount` returns `END Error. Session ended.` |
| 5 | `slow_reply` | When the last input is entered on `pin`, `serverDelayMs = slowDelayMs`. |
| 6 | `unclear_confirmation` | There is no `confirm` screen. A valid `amount` goes straight to `pin`, and `0` on `pin` goes back to `amount`. The payee name first appears in the success reply. |
| 7 | `pin_exposed` | Success reply: `Sent NGN 5,000 to ADA OKAFOR with PIN 1234. Thank you.` |
| 8 | `double_charge` | No duplicate check and no "Last transfer" line. Every completed PIN step adds a debit. |

`serverDelayMs` is `config.fastDelayMs` for every other step in both modes.

### Screen texts (`engine/screens.ts`)

All texts are GSM-7 (no `₦`, no smart quotes, no dashes other than `-`). Counts are septets after the `CON `/`END ` prefix, measured with `measureScreen`. Way back is `detectWayBack(text).offersWayBack`. `\n` separates lines. Worst-case values use the longest payee name (`TUNDE BALOGUN`, 13 characters) and the largest amount (`NGN 50,000`).

Fixed mode:

| Screen id | Kind | Text | Septets | Way back |
|---|---|---|---|---|
| `main` | CON | `Welcome to *919# Bank\n1. Check balance\n2. Send money\n0. Exit` | 60 | yes |
| `main` (after a transfer) | CON | `Welcome to *919# Bank\nLast transfer: NGN 50,000 to TUNDE BALOGUN, successful\n1. Check balance\n2. Send money\n0. Exit` | 115 | yes |
| `main` (after a transfer, with hint) | CON | `Invalid choice. Try again.\n` + the line above | 142 (fixed-mode maximum) | yes |
| `balance` | CON | `Balance: NGN 50,000\n1. Offers\n0. Back` | 37 | yes |
| `offers` | CON | `Offer: Save with Target Savings and earn 10% a year. Ask at any branch.\n0. Back` | 79 | yes |
| `recipient` | CON | `Enter recipient account number (10 digits)\n0. Back` | 50 | yes |
| `recipient` (hint) | CON | `Account not found\nEnter recipient account number (10 digits)\n0. Back` | 68 | yes |
| `amount` | CON | `Enter amount in naira\n0. Back` | 29 | yes |
| `amount` (hint) | CON | `Insufficient funds\nEnter amount in naira\n0. Back` | 48 | yes |
| `amount_numbers_only` | CON | `Enter amount in numbers only\n0. Back` | 36 | yes |
| `confirm` | CON | `Send NGN 5,000 to ADA OKAFOR?\n1. Yes\n2. No\n0. Back` | 50 (54 worst case) | yes |
| `pin` | CON | `Enter your 4-digit PIN\n0. Back` | 30 | yes |
| `pin` (hint) | CON | `Enter 4 digits\nEnter your 4-digit PIN\n0. Back` | 45 | yes |
| `end` success | END | `Sent NGN 50,000 to TUNDE BALOGUN. Thank you.` | 44 | n/a |
| `end` exit | END | `Thank you for using *919# Bank. Goodbye.` | 40 | n/a |
| `end` cancelled | END | `Transfer cancelled. No money was sent.` | 38 | n/a |
| `end` replay | END | `Session already ended. Dial *919# again.` | 40 | n/a |

A hint is one line plus `\n` placed above the screen. The longest hint line is `Enter an amount of at least NGN 1` (33 septets, 63 with the amount screen), and the longest fixed screen of all is the hinted main menu at 142 septets, well inside 182.

`amount_numbers_only` is a render variant of `amount` (same screen id `amount` in `Step_Result`); it is listed separately only to show its text.

Broken mode (screens not listed match fixed mode):

| Screen id | Kind | Text | Septets | Way back |
|---|---|---|---|---|
| `balance` | CON | `Your balance is NGN 50,000.\nGREAT NEWS! Get 20% bonus on every recharge this festive season. Open a Target Savings plan today and earn 10% a year. Win a free phone in our weekly draw. Terms apply. Visit any branch. Dial now.\n1. Offers\n0. Back` | 242 (237 at `NGN 0`) | yes |
| `select_bank` | CON | `Select bank\n1. First Demo Bank\n2. Second Demo Bank\n3. Third Demo Bank` | 69 | **no** |
| `select_branch` | CON | `Select branch\n1. Lagos Main\n2. Abuja Central\n3. Kano Market\n0. Back` | 67 | yes |
| `account_type` | CON | `Select account type\n1. Savings\n2. Current\n0. Back` | 49 | yes |
| `end` killed | END | `Error. Session ended.` | 21 | n/a |
| `end` success | END | `Sent NGN 50,000 to TUNDE BALOGUN with PIN 1234. Thank you.` | 58 | n/a |

The broken balance stays in 237 to 242 septets for every balance from `NGN 0` to `NGN 50,000`, inside the 230 to 250 range of Requirement 4.1. The range applies to the balance screen without a hint.

### `PLANTED_BUGS` (`engine/bugs.ts`)

```ts
export const PLANTED_BUGS: readonly PlantedBug[] = Object.freeze([
  { id: 1, kind: "over_length", summary: "Balance screen carries about 240 septets of marketing text" },
  { id: 2, kind: "deep_menu", summary: "Send money takes 6 screens" },
  { id: 3, kind: "no_way_back", summary: "Select bank offers no 0 or 00" },
  { id: 4, kind: "input_kills_session", summary: "Letters in the amount end the session" },
  { id: 5, kind: "slow_reply", summary: "PIN step reports slowDelayMs" },
  { id: 6, kind: "unclear_confirmation", summary: "PIN is asked before the payee name is shown" },
  { id: 7, kind: "pin_exposed", summary: "Success reply echoes the PIN" },
  { id: 8, kind: "double_charge", summary: "A repeated transfer debits again" },
]);
```

### Config (`engine/config.ts`)

```ts
export const DEFAULT_BANK_CONFIG: BankConfig; // protocol defaults + the values below, frozen
export function resolveBankConfig(
  overrides?: BankConfigOverrides,
): Result<BankConfig, ErrorValue<"invalid_config">>;
```

`resolveBankConfig` passes the screen and timing fields to `resolveConfig` from `@ghost-callers/protocol` and returns its error unchanged when it fails (Requirement 7.1). It then checks its own fields in a fixed order and names the first invalid one in `field`, never the value: `slowDelayMs` (positive integer, default 11000), `fastDelayMs` (integer 0 to 1000, default 0), `duplicateWindowMs` (positive integer, default 600000), `startingBalanceNaira` (positive integer, default 50000). It is pure; the engine receives the resolved object in `StepInput` and reads no environment (Requirement 7.7).

### Ledger helpers (`engine/ledger.ts`)

```ts
export function seedLedger(config: BankConfig): LedgerState;
export function isSyntheticMsisdn(value: string): boolean; // /^\+23480000000(0[1-9]|[1-9][0-9])$/
export function findDuplicate(ledger, phoneNumber, recipient, amountNaira, nowMs, windowMs): Debit | undefined;
export function addDebit(ledger, debit: Omit<Debit, "id">): LedgerState; // returns a new object
```

`seedLedger` creates one caller account per synthetic MSISDN `+2348000000001` to `+2348000000099`, with account number `00000010NN` (for `+23480000000NN`) and `startingBalanceNaira`, plus three payees: `0000000001 ADA OKAFOR`, `0000000002 TUNDE BALOGUN`, `0000000003 HAUWA SANI` (all invented). Caller accounts are not payees. `findDuplicate` returns the latest debit with the same key where `nowMs - debit.atMs < windowMs`; a negative difference (clock went backwards) also counts as a duplicate, which errs toward not charging twice. `addDebit` assigns id `D<n>` with `n = debits.length + 1`, subtracts the amount from the caller's balance and never mutates its input.

### `formatNaira(amount: number): string` (`engine/format.ts`)

Returns `NGN ` plus the whole-naira amount with `,` every three digits: `NGN 0`, `NGN 5,000`, `NGN 50,000`. It builds the separators by hand rather than with `Intl.NumberFormat`, so the output never depends on the runtime's locale data and never contains a non-breaking space (Requirements 6.6, 10.2).

### Ledger store (`server/ledger-store.ts`)

```ts
export interface LedgerStore {
  snapshot(): LedgerState;
  apply(next: LedgerState): void;
  reset(): void;
}
export function createMemoryLedgerStore(seed: LedgerState): LedgerStore;
```

`reset()` restores the seed object it was created with. `snapshot()` returns the current object; the engine never mutates it, so no copy is needed.

### Service config (`server/env.ts`)

```ts
export interface ServiceConfig {
  readonly defaultMode: BankMode;   // BANK_MODE: "broken" | "fixed", default "fixed"
  readonly production: boolean;     // NODE_ENV === "production"
  readonly port: number;            // PORT: integer 1-65535, default 3919
  readonly bank: BankConfig;        // SLOW_DELAY_MS -> slowDelayMs, rest from defaults
}
export function loadServiceConfig(
  env: Readonly<Record<string, string | undefined>>,
): Result<ServiceConfig, ErrorValue<"invalid_env">>;
```

An empty or absent variable takes the default. An invalid value returns `invalid_env` with `field` set to the variable name and a message such as `BANK_MODE must be broken or fixed.`, never the value (Requirement 7.5). `main.ts` throws an `Error` with that message when the result fails, so the process exits non-zero at startup.

### HTTP app (`server/app.ts`)

```ts
export interface AppOptions {
  readonly defaultMode: BankMode;
  readonly production: boolean;
  readonly bank: BankConfig;
  readonly now?: () => number;                 // default Date.now
  readonly sleep?: (ms: number) => Promise<void>; // default setTimeout-based
  readonly stores?: Readonly<Record<BankMode, LedgerStore>>; // default: two fresh memory stores
}
export function createApp(options: AppOptions): Hono;
```

Routes:

| Route | Production | Behaviour |
|---|---|---|
| `POST /ussd` | always | Mode from `?mode=` (`broken`/`fixed`) or `defaultMode`. Invalid mode: 200, `END Invalid mode. Use broken or fixed.`, no store touched. Body decoded with `decodeRequest`; a decode error or a non-synthetic `phoneNumber` gives 200, `END Invalid request.` Otherwise the flow in the sequence diagram. Reply with `c.text(formatReply(reply), 200)`. |
| `GET /__test/ledger` | not registered | No `mode`: `{ "broken": LedgerState, "fixed": LedgerState }`. Valid `mode`: that store's state. Invalid `mode`: 400 `{ "error": "The mode parameter must be broken or fixed." }`. |
| `POST /__test/reset` | not registered | Resets both stores to the seed, 200 `{ "reset": true }`. |

The test routes are added inside `if (!options.production)`, so in production they don't exist and Hono's default 404 answers (Requirements 9.3, 9.4). No middleware logs requests; `main.ts` logs one fixed line, `Haunted Bank *919# is listening.`, which contains no header and no environment value (Requirement 8.6).

`server/main.ts`:

```ts
const config = loadServiceConfig(process.env);
if (!config.ok) throw new Error(config.error.message);
serve({ fetch: createApp({ ...config.value }).fetch, port: config.value.port });
console.log("Haunted Bank *919# is listening.");
```

### Test support (`src/testing/`, test-only)

- `arbitraries.ts`: `arbPayeeAccount` (one of the three seeded payees), `arbAmount` (1 to 25000), `arbPin` (`fc.stringMatching(/^[0-9]{4}$/)`), `arbPinPair` (two distinct PINs), `arbCaller` (a synthetic MSISDN), `arbWalkInput` (menu keys `0`-`3`, `00`, payee accounts, amounts, PINs, letters, empty and long strings), `arbRawText` (`fc.string()` including `*`), `arbScript` (below).
- `driver.ts`: `driveTransfer(mode, config, plan)` runs a transfer through the engine by `screenId`: `main` → `2`, `select_bank`/`select_branch`/`account_type` → `1`, `recipient` → plan.recipient, `amount` → plan.amount, `confirm` → `1`, `pin` → plan.pin. It stops at `END` or after 12 steps and returns the trace (`{ inputs, result }[]`) and the final ledger. The same driver works in both modes because it reads `screenId`, not text.
- A **script** is one of `{ kind: "walk", caller, inputs }`, `{ kind: "raw", caller, text }` or `{ kind: "transfer", plan, repeats, gapsMs }`. `runScript(mode, config, script)` executes it against the engine from `seedLedger(config)`, starting each repeat as a new session with a new `sessionId` and empty `text`, and returns every step's input and result.
- `properties.ts`: `PROPERTY_DEFS`, one entry per property with `{ number, title, evidenceKind, build(mode) }`. `build` returns a fast-check property (sync or async). The test files and the matrix runner both use these definitions, so the property code is the same for both modes (Requirement 17.1).
- `matrix.ts`: `runMatrix(seed, numRuns)` runs `fc.check` for every definition on both modes and returns the artifact object.

## Data Models

```ts
// engine/types.ts
import type { ProtocolConfig, UssdReply } from "@ghost-callers/protocol";

export type BankMode = "broken" | "fixed";

export type ScreenId =
  | "main" | "balance" | "offers"
  | "select_bank" | "select_branch" | "account_type"   // broken mode only
  | "recipient" | "amount" | "confirm" | "pin"          // confirm: fixed mode only
  | "end";

export interface BankConfig extends ProtocolConfig {
  readonly slowDelayMs: number;          // default 11000
  readonly fastDelayMs: number;          // default 0, 0..1000
  readonly duplicateWindowMs: number;    // default 600000
  readonly startingBalanceNaira: number; // default 50000
}
export type BankConfigOverrides = Partial<BankConfig>;

export interface CallerAccount {
  readonly accountNumber: string; // "0000001001" .. "0000001099"
  readonly balanceNaira: number;
}

export interface Payee {
  readonly accountNumber: string; // "0000000001" .. "0000000003"
  readonly name: string;          // invented, uppercase, GSM-7
}

export interface Debit {
  readonly id: string;               // "D1", "D2", ... unique within one ledger
  readonly phoneNumber: string;      // Synthetic_Msisdn
  readonly recipientAccount: string;
  readonly amountNaira: number;      // whole naira
  readonly atMs: number;             // nowMs of the completing step
  readonly sessionId: string;
}

export interface LedgerState {
  readonly callers: Readonly<Record<string, CallerAccount>>; // keyed by phoneNumber
  readonly payees: readonly Payee[];
  readonly debits: readonly Debit[]; // also the idempotency record in fixed mode
}

export interface StepInput {
  readonly mode: BankMode;
  readonly config: BankConfig;
  readonly phoneNumber: string;
  readonly sessionId: string;
  readonly text: string;
  readonly nowMs: number;
  readonly ledger: LedgerState;
}

export interface StepResult {
  readonly reply: UssdReply;
  readonly screenId: ScreenId;
  readonly serverDelayMs: number;
  readonly ledger: LedgerState; // the same object as input.ledger when nothing changed
}

export type PlantedBugKind =
  | "over_length" | "deep_menu" | "no_way_back" | "input_kills_session"
  | "slow_reply" | "unclear_confirmation" | "pin_exposed" | "double_charge";

export interface PlantedBug {
  readonly id: number;
  readonly kind: PlantedBugKind;
  readonly summary: string;
}
```

All engine data is plain JSON-safe values (strings, numbers, arrays, records), so `GET /__test/ledger` can return it with `c.json` and the web demo can hold it in React state.

### PBT matrix artifact (`apps/haunted-bank/results/pbt-broken-mode.json`)

```json
{
  "schemaVersion": 1,
  "seed": 919,
  "numRuns": 100,
  "properties": [
    {
      "property": 1,
      "title": "Fixed-mode screens fit the limit",
      "evidenceKind": "over_length",
      "fixed": "passed",
      "broken": "failed",
      "seed": 919,
      "numRuns": 100,
      "counterexample": "walk +2348000000001 [\"1\"]: balance is 242 septets, limit 182"
    }
  ],
  "failingPropertyCount": 6,
  "notCaughtByPbt": ["deep_menu", "input_kills_session"]
}
```

- `properties` has exactly one entry per property, 1 to 6, in order. Property 6 has one entry; `broken` is `"failed"` when either sub-check (a or b) fails (Requirement 17.10).
- `counterexample` is `null` when broken mode passes. Otherwise it is a summary written by `summarizeScript` (caller, inputs or plan, and the violated measurement), cut to at most 200 characters. It holds only synthetic MSISDNs, invented payee names and generated PINs (Requirement 17.6).
- `notCaughtByPbt` lists every kind in `PLANTED_BUGS` that no failing property maps to. Expected value: `deep_menu` and `input_kills_session`, because no property counts send-flow screens and an `END` on bad input is still a valid reply.
- Property-to-kind mapping: 1 `over_length`, 2 `no_way_back`, 3 `slow_reply`, 4 `unclear_confirmation`, 5 `double_charge`, 6 `pin_exposed`.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

Every property below is written once in `src/testing/properties.ts` and parameterised by `mode`. On fixed mode it must hold. On broken mode the same code must find a counterexample; the expected failure is listed under each property. "Script" means a value from `arbScript` run by `runScript` (see Test support): a random walk, a raw `text` string, or a driven transfer with optional redials. All properties use `DEFAULT_BANK_CONFIG` and start from `seedLedger(DEFAULT_BANK_CONFIG)`.

### Property 1: Screens fit the limit

*For any* script, every reply it produces (both `CON` and `END`) has `measureReply(reply, config).encoding === "gsm7"` and `measureReply(reply, config).length <= config.gsm7Septets`.

Broken mode: fails on the walk `["1"]`, whose balance screen measures 242 septets. Maps to `over_length`.

**Validates: Requirements 5.1, 5.9, 10.1, 11.1**

### Property 2: Every CON screen offers a way back

*For any* script and any step in it whose reply is `CON`, `detectWayBack(reply.screenText).offersWayBack` is true, and calling `handleUssdStep` with the same input plus `0` appended to `text` returns a reply for which `parseReply(formatReply(reply)).ok` is true.

Broken mode: fails on the walk `["2"]`, whose `select_bank` screen offers neither `0` nor `00`. Maps to `no_way_back`.

**Validates: Requirements 2.6, 5.3, 12.1, 12.2**

### Property 3: Valid, fast replies over HTTP

*For any* script (including raw `text` strings with arbitrary characters, empty inputs and extra `*`), posting each of its requests to a fresh `createApp` at `POST /ussd?mode=<mode>` through `app.request` returns a response that `validateResponse` accepts (status 200, `text/plain`, body starting `CON ` or `END `), and every delay the app passes to its injected `sleep` is at most 2000 ms.

The app gets an injected `now` (fixed clock) and a `sleep` that records the requested milliseconds and resolves at once, so the test never waits. A thrown engine error surfaces as a 500, which `validateResponse` rejects, so this one test also checks that the engine is total.

Broken mode: fails on a driven transfer, whose PIN step requests `slowDelayMs` (11000). Maps to `slow_reply`.

**Validates: Requirements 1.6, 8.1, 8.2, 13.1, 13.2, 13.3**

### Property 4: Amount and payee shown right before the PIN prompt

*For any* driven transfer plan (payee, amount, PIN) that reaches a step with `screenId === "pin"`, the reply of the step immediately before the first such step contains `formatNaira(plan.amount)` and the payee's name.

Broken mode: fails on every transfer, because the step before the PIN prompt is the amount screen and no reply before the PIN shows the payee name. Maps to `unclear_confirmation`.

**Validates: Requirements 5.6, 14.1**

### Property 5: One debit per transfer, however many redials

*For any* driven transfer plan with an amount from 1 to 25000 and any 1 to 3 repeats of the same transfer in new sessions, each starting at a `nowMs` offset with total elapsed time below `duplicateWindowMs`, the final ledger holds exactly one debit whose `phoneNumber`, `recipientAccount` and `amountNaira` match the plan, and the caller's balance equals `startingBalanceNaira - plan.amount`.

Broken mode: fails with one repeat, which records a second debit. Maps to `double_charge`.

**Validates: Requirements 3.10, 5.8, 6.3, 15.1, 15.2**

### Property 6: The PIN never reaches the screen

Two sub-checks, run as two property tests and recorded as one matrix entry that fails when either fails.

**6a, non-interference.** *For any* driven transfer plan and any two distinct 4-digit PINs, running the plan once with each PIN (same mode, config, caller, payee, amount, `nowMs`, `sessionId` and starting ledger) produces the same sequence of replies, compared with deep equality, including the reply to the PIN step.

**6b, no literal echo.** *For any* driven transfer plan whose 4-digit PIN is not a substring of `formatNaira(plan.amount)`, of the formatted starting or final balance, of the caller's account number or of the payee's account number, no reply in the session contains the PIN as a substring.

Broken mode: both fail on any transfer, because the success reply is `Sent ... with PIN <pin>. Thank you.` Maps to `pin_exposed`.

**Validates: Requirements 5.7, 16.1, 16.2, 17.9, 17.10**

### Expected matrix outcome

| Property | Kind | Fixed | Broken |
|---|---|---|---|
| 1 | `over_length` | passed | failed |
| 2 | `no_way_back` | passed | failed |
| 3 | `slow_reply` | passed | failed |
| 4 | `unclear_confirmation` | passed | failed |
| 5 | `double_charge` | passed | failed |
| 6 | `pin_exposed` | passed | failed |

`failingPropertyCount` is 6. `notCaughtByPbt` is `["deep_menu", "input_kills_session"]`. These two are the bugs left for the AI callers to find, which is the point of the "PBT vs Ghost Callers" matrix.

## Error Handling

| Situation | Where | Behaviour |
|---|---|---|
| Caller phone not in the ledger | engine | `END This number is not registered for *919#.` Ledger unchanged. |
| Input after the session already ended in `text` | engine | `END Session already ended. Dial *919# again.` No debit. |
| Option the screen doesn't offer | engine | Re-show the screen with a one-line hint, stay `CON`. |
| Unknown payee, amount over balance, amount 0, PIN not 4 digits | engine | Re-ask with `Account not found`, `Insufficient funds`, `Enter an amount of at least NGN 1`, `Enter 4 digits`. |
| Non-digit amount | engine | Fixed: `CON Enter amount in numbers only`. Broken: `END Error. Session ended.` (planted bug 4). |
| Balance dropped below the amount between confirm and PIN | engine | `END Insufficient funds. No money was sent.` No debit. |
| Body fails `decodeRequest` or `phoneNumber` is not synthetic | service | 200, `END Invalid request.` The message names no field value. Store unchanged. |
| `?mode=` on `/ussd` is not `broken` or `fixed` | service | 200, `END Invalid mode. Use broken or fixed.` Neither store touched. |
| `?mode=` on `/__test/ledger` is invalid | service | 400, `{ "error": "The mode parameter must be broken or fixed." }` |
| Test route requested in production | service | Route not registered, Hono's 404. |
| Invalid `BANK_MODE`, `SLOW_DELAY_MS`, `PORT` | `loadServiceConfig` / `main.ts` | `invalid_env` error naming the variable; `main.ts` throws at startup. The value is never in the message. |
| Invalid `BankConfig` override | `resolveBankConfig` | `invalid_config` naming the field, from `resolveConfig` for protocol fields. |
| Unexpected exception in a handler | service | Not caught on purpose: Hono returns 500, and Property 3 fails on it. No stack or env is put in the body. |

The engine never throws for a resolved `BankConfig` and a ledger built by `seedLedger`/`addDebit`. All replies, including error replies, are GSM-7 and inside 182 septets.

## Testing Strategy

PBT fits the engine well: it is a pure function with a large input space (any sequence of inputs, any amount, any PIN, any number of redials). The HTTP layer is tested through Hono's in-memory `app.request`, with no socket and no real timers. Every test runs offline and deterministically under `pnpm vitest run apps/haunted-bank`; no network, no LLM, no clock (Requirement 17.8).

### Property tests

- Library: fast-check (root devDependency, `catalog:`), no custom PBT code.
- Seed `919` and `numRuns: 100` for every property, from one constant `PBT_PARAMS` in `src/testing/properties.ts`.
- `src/properties.test.ts` loops over `PROPERTY_DEFS`. For each property it runs two tests from the same definition:
  - `Property N holds on fixed mode`: `fc.assert(def.build("fixed"), PBT_PARAMS)`.
  - `Property N finds a counterexample on broken mode`: `expect((await fc.check(def.build("broken"), PBT_PARAMS)).failed).toBe(true)` (Requirement 17.3).
  - Property 6 has two definitions (6a, 6b), each with both tests (Requirement 17.9).
- Each test carries a tag comment: `// Feature: haunted-bank, Property 1: Screens fit the limit`.

### Matrix artifact and drift test (`src/matrix.test.ts`)

- Writer: `it.runIf(import.meta.env.MODE === "pbt-matrix")` calls `runMatrix(919, 100)` and writes `results/pbt-broken-mode.json` with two-space JSON and a trailing newline. Run it with `pnpm --filter @ghost-callers/haunted-bank pbt:matrix` (or `pnpm vitest run --mode pbt-matrix apps/haunted-bank/src/matrix.test.ts` from the root). The file references `vite/client` types for `import.meta.env`.
- Drift test (every other run): runs `runMatrix(919, 100)` and, for each property, compares `fixed` and `broken` with the committed file, failing with `Property N differs from results/pbt-broken-mode.json` (Requirement 17.7). It also compares `failingPropertyCount` and `notCaughtByPbt`, and asserts every MSISDN-shaped string in the file passes `isSyntheticMsisdn` (Requirement 17.6). Counterexample text is not compared, so a fast-check upgrade that shrinks differently doesn't break the build; the results are what the write-up depends on.

### Example tests

Kept few and focused on behaviour the properties don't pin down:

- `engine/step.test.ts`, fixed mode: empty `text` gives the main menu; balance `NGN 50,000` with Offers; offers screen; `0` goes back from balance, offers and PIN; `0` on main ends; invalid option hint; the happy-path transfer shows the exact confirmation text, debits once and ends with the payee name; `Account not found`; `Insufficient funds`; `Enter 4 digits`; letters on amount re-ask; four send-flow screens; the main menu shows the `Last transfer` line after a transfer; replaying the completing `text` with an extra input or without the PIN adds no debit; calling twice with the same input gives deep-equal results.
- `engine/step.test.ts`, broken mode: balance is 230 to 250 septets and `gsm7`; six send-flow screens in the order bank, branch, account type, account, amount, PIN; `select_bank` has no way back; letters on amount give `END`; PIN step reports `slowDelayMs`; no reply before the PIN contains the payee name; success contains the PIN; a repeat in a new session debits twice; every reply of a driven transfer is `gsm7`.
- `engine/bugs.test.ts`: `PLANTED_BUGS` has 8 entries and 8 distinct kinds.
- `engine/ledger.test.ts`: every seeded phone passes `isSyntheticMsisdn`, every account number is 10 digits, payee names are the three invented ones; `isSyntheticMsisdn` accepts `+2348000000001` and `+2348000000099` and rejects `+2348000000000`, `+2348000000100` and a non-synthetic shape.
- `engine/format.test.ts`: `formatNaira` for 0, 5, 5000, 50000 and 1234567.
- `engine/purity.test.ts`: reads the files under `src/engine/` and `src/engine.ts` and checks that every import specifier is relative or `@ghost-callers/protocol`, and that no file mentions `process`, `setTimeout` or `Date.now` (Requirements 1.3, 7.7).
- `engine/config.test.ts`: defaults (`slowDelayMs` 11000, `duplicateWindowMs` 600000, screen limits equal to `resolveConfig()`), and one invalid override per field naming the field.
- `server/env.test.ts`: defaults when unset; each invalid variable fails naming the variable and not containing the supplied value.
- `server/app.test.ts`, with injected `now` and recording `sleep`: `?mode=` selects the mode and its absence uses `defaultMode`; an invalid `?mode=` gives the `END` and leaves both stores unchanged; a broken-mode debit leaves the fixed store unchanged and the reverse; missing field and non-synthetic phone give `END Invalid request.`; the PIN step in broken mode passes 11000 to `sleep`; debits persist across sessions; `GET /__test/ledger` with no mode, a valid mode and an invalid mode (400 naming `mode`); `POST /__test/reset` resets both stores; with `production: true` both test routes return 404 whatever the other options (Requirements 9.3, 9.4, and the test `security.md` requires).

### Out of scope for tests

No meta-tests of `package.json` exports, the two-tsconfig layout or the fast-check generators themselves. Those are checked by `pnpm typecheck`, `pnpm build` and the web build. `.env.example` (Requirement 7.6) and the single log line (Requirement 8.6) are checked in review.
