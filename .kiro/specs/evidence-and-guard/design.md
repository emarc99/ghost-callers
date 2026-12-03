# Design Document: Evidence and Guard

## Overview

This spec turns a finished visit into proven hauntings. It adds three pure, browser-safe packages and one command-line app, each a thin layer over the types that already exist in `@ghost-callers/callers`, `@ghost-callers/phone`, `@ghost-callers/protocol` and `apps/haunted-bank`.

1. **`@ghost-callers/evidence`** (`packages/evidence`) measures a `VisitTrace` and the bank's test ledger and numbers each finding `E1`, `E2`, ... as an immutable, JSON-safe receipt. It is the only code allowed to create evidence.
2. **`@ghost-callers/guard`** (`packages/guard`) applies the five-row rule table of `guard-principle.md` to each complaint the caller wrote and returns a `haunting` or a `whisper` with the row that decided it and the exact reason text.
3. **`@ghost-callers/report`** (`packages/report`) builds the JSON `RunReport`, the tombstone epitaph or the `LINE EXORCISED · 0 HAUNTINGS` stamp, and the Markdown bug receipt behind the demo's `Copy Bug Receipt` button.
4. **`@ghost-callers/cli`** (`apps/cli`) runs `ghost-callers haunt <url>`: visit, ledger diff, evidence, report draft, guard, `RunReport`, and an exit code CI can read.

The split follows the core principle (`product.md`, `guard-principle.md`): the LLM plays the caller and writes complaints, the simulator measures everything, and deterministic code decides which complaints are proven. The evidence collector and the guard never call an LLM, a network, a clock or a random source. The CLI is the only part that touches the network, so the web demo can import the scoring code and the eval can re-run it offline.

### Design principles

- **Pure and browser-safe scoring.** `evidence`, `guard` and `report` use only ECMAScript built-ins and the root entries of workspace packages. No `node:*`, `fetch`, `process`, `Date.now`, `setTimeout`, `Math.random` or DOM API appears in their runtime files (Req 1.5, 1.6). `apps/web` can import all three.
- **One source of every number.** Limits come from the `StepRecord` (`screen.limit`, `replyLate`, `status`) and the persona `Lens` (`menuDepthTolerance`), never from a constant inside the collector (Req 3.8). The collector holds no screen, timing or depth limit of its own.
- **Only the simulator creates evidence.** Ids are unique within a run. `draftReport` copies the model's citations verbatim; nothing the model writes can add, edit or remove an evidence item (`guard-principle.md`).
- **Service-agnostic measurement.** Every reader (`Path_Depth`, `detectWayBack`, `classifyInput`, PIN prompt detection) works from screen text and the Africa's Talking `0`/`00` convention, not from `*919#` wording, so Ghost Callers can haunt any compatible callback URL.
- **JSON all the way down.** Every value the collector, guard and report return is plain JSON data (no class, function, `undefined`, `NaN` or `Infinity`) and survives `JSON.parse(JSON.stringify(x))` unchanged, so a committed run can be re-scored offline and replayed in the browser.

Scope: the four packages above. Out of scope (per the requirements introduction): the eval harness and its offline scorer script, `apps/web`, the MCP server, the CI workflow, hooks, Tolu, and every property test other than Guard Soundness.

### Settled decisions

All eight decisions recorded in `requirements.md` are approved and applied here. The notable ones for the design:

| Decision | Choice |
|---|---|
| Menu depth | `deep_menu` uses a service-agnostic navigation-stack `Path_Depth` (below), not `StepRecord.menuDepth`, so a balance check and the step back from it do not inflate a transfer's depth. Broken send-money scores 6, fixed scores 4. |
| Persona `recipientName` fact | All three persona files gain `goal.facts.recipientName = "ADA OKAFOR"`; `personas.test.ts` and caller-engine Req 5.9 change to match (an implementation task, not new scope). `unclear_confirmation` needs it. |
| Inconclusive outcomes | `decision_failed`, `llm_error` and `phone_rejected` record no `goal_not_completed`, end the report as `inconclusive`, and make the CLI exit 1. |
| Ledger diff | The CLI reads the ledger before and after the visit and passes the collector only the new debits; the collector further keeps only this caller's debits from this visit's sessions. |
| PIN masking | The PIN fact shows as `****` in evidence summaries, epitaphs and bug receipts; the `RunReport` keeps the raw trace (holding the synthetic test PIN) so offline re-scoring works. |
| Exit codes | 0 completed, 3 proven hauntings with `--fail-on-haunting`, 2 usage/config errors (incl. missing LLM env), 1 run failure; a run failure outranks a haunting. |
| Gateway timeout | 30000 ms, longer than the 10 s reply deadline, so an 11 s reply is measured as `slow_reply` and not failed as a timeout. `--seed` defaults to 1, `--service-code` to `*919#`. |

### Research notes (upstream APIs reused by name)

- **`@ghost-callers/callers`** (`visit.ts`, `report.ts`, `schema.ts`): `VisitTrace` (`personaId`, `goal`, `seed`, `serviceCode`, `phoneNumber`, `steps`, `outcome`, `goalReached`, `redials`, `llmCalls`, `finalThought`, `decisionFailures`, optional `error`), `TraceStep` (`action`, `thought`, `decision`, `record`), `VisitOutcome` (the ten string values), `Persona`/`PersonaLens` (`evidenceKinds`, `menuDepthTolerance`), `Goal` (`id`, `instruction`, `facts`, `successText`), `DraftReport` (`personaId`, `summary`, `complaints`, `repairs`, `raw`), `RawComplaint` (`id`, `text`, `kind: string | null`, `cites: readonly string[]`). `draftReport` already takes `EvidenceItemLike = { id, kind, summary }`, so the real `EvidenceItem` is assignable to it with no import cycle.
- **`@ghost-callers/phone`** (`session.ts`, `config.ts`, `gateway.ts`): `StepRecord` (`stepIndex`, `sessionId`, `input`, `screenText`, `replyKind: "CON" | "END" | null`, `screen: ScreenMeasurement`, `serverMs`, `elapsedSessionMs`, `replyLate`, `wayBack`, `menuDepth`, `status`, optional `error`), `PhoneConfig`, `validatePhoneConfig`, `isSyntheticPhoneNumber`; `createGatewayAdapter` behind `@ghost-callers/phone/gateway`.
- **`@ghost-callers/protocol`** (`screen.ts`, `back.ts`): `ScreenMeasurement` (`encoding: "gsm7" | "ucs2"`, `length`, `limit`, `overLimit`, `nonGsm7`), `classifyInput(input): "back" | "exit" | "none"` (`"0"` is back, `"00"` is exit, nothing else), `detectWayBack(text): { back, exit, offersWayBack }`, `Result`/`ErrorValue`/`ok`/`err`/`errorValue`.
- **`apps/haunted-bank`** (`engine/types.ts`, `engine/ledger.ts`, `server/app.ts`): `Debit` (`id`, `phoneNumber`, `recipientAccount`, `amountNaira`, `atMs`, `sessionId`), `LedgerState` (`callers`, `payees`, `debits`); `GET /__test/ledger?mode=<mode>` returns the mode's `LedgerState` and exists only outside production. The CLI depends on the bank only as a devDependency (for tests).
- **`@ghost-callers/callers/openai`**: `llmConfigFromEnv(env)`, `createOpenAiCompatibleClient(config, { fetch })`, `LLM_ENV`. **`@ghost-callers/callers/personas`**: `loadPersonas(dir?)`.

## Architecture

```mermaid
graph LR
  PROTO["@ghost-callers/protocol"]
  PHONE["@ghost-callers/phone"]
  CALLERS["@ghost-callers/callers"]
  BANK["apps/haunted-bank (types/ledger)"]

  subgraph pure["pure, browser-safe"]
    EVID["@ghost-callers/evidence<br/>kinds + collectEvidence"]
    GUARD["@ghost-callers/guard<br/>applyGuard (5-row table)"]
    REPORT["@ghost-callers/report<br/>buildReport, epitaphs, bug receipt"]
  end

  CLI["apps/cli<br/>ghost-callers haunt &lt;url&gt;"]
  WEB["apps/web (future)"]

  EVID --> PROTO
  EVID --> PHONE
  EVID --> CALLERS
  GUARD --> EVID
  REPORT --> PROTO
  REPORT --> PHONE
  REPORT --> CALLERS
  REPORT --> EVID
  REPORT --> GUARD
  CLI --> CALLERS
  CLI --> PHONE
  CLI --> EVID
  CLI --> GUARD
  CLI --> REPORT
  CLI -. devDependency .-> BANK
  WEB -. imports scoring .-> EVID
  WEB -. imports scoring .-> REPORT
```

Dependency direction never reverses: packages never import from apps; `evidence` depends only on `protocol`, `phone` and `callers`; `guard` depends only on `evidence`; `report` depends on those five; the CLI depends on all of them plus the subpath adapters, and lists the bank only as a devDependency (Req 1.1–1.4).

### CLI run pipeline

```mermaid
sequenceDiagram
  participant Bin as bin (process values)
  participant Cli as runCli (injected deps)
  participant GW as gateway adapter
  participant Visit as runVisit
  participant Led as ledger GET x2
  participant Ev as collectEvidence
  participant Draft as draftReport
  participant G as applyGuard
  participant Rep as buildReport

  Bin->>Cli: argv, env, fetch, clock, loadPersonas, writeFile, stdout, stderr
  Cli->>Cli: parse args; llmConfigFromEnv; validatePhoneConfig  (usage error -> exit 2)
  Cli->>Led: GET ledger-url (before)   [only with --ledger-url]
  Cli->>Visit: runVisit(persona, phoneConfig, gateway, llm)
  Cli->>Led: GET ledger-url (after)
  Cli->>Cli: snapshot = debits in after not in before
  Cli->>Ev: collectEvidence(trace, persona, snapshot?)
  Cli->>Draft: draftReport(persona, trace, evidence, llm)
  Cli->>G: applyGuard(draft.complaints, evidence)
  Cli->>Rep: buildReport({ persona, phoneConfig, target, trace, ledgerDebits, evidence, draft, verdicts })
  Rep-->>Cli: RunReport (+ Ending)
  Cli->>Cli: print summary; write --out; choose exit code (0 / 3 / 1)
```

### Package layout and wiring

Each package follows `tech.md`: `exports` lists `@ghost-callers/source` → `./src/*.ts`, then `types` → `./dist/*.d.ts`, then `default` → `./dist/*.js`; `tsconfig.json` extends the base with `noEmit`, `tsconfig.build.json` sets `rootDir: src`, `outDir: dist`, `customConditions: []` and excludes tests and `src/testing`; scripts are `"typecheck": "tsc --noEmit"` and `"build": "tsc -p tsconfig.build.json"`. No external dependency is added, so the `catalog:` block stays unchanged (Req 1.7, 1.8). NodeNext means every relative import carries a `.js` extension; type-only symbols use `import type`.

```
packages/evidence/
  package.json          # @ghost-callers/evidence; deps: protocol, phone, callers (workspace:*)
  src/index.ts          # re-exports kinds + types + collectEvidence
  src/kinds.ts          # EVIDENCE_KINDS, EvidenceKind, isEvidenceKind
  src/types.ts          # EvidenceItem union, LedgerSnapshot, LedgerDebit
  src/measure.ts        # pathDepth, screenLabel, pinMask, wireAmount, offeredOptions, acceptedInput, standaloneDigitRun
  src/collect.ts        # collectEvidence
  src/kinds.test.ts  src/collect.test.ts
packages/guard/
  package.json          # @ghost-callers/guard; deps: evidence (workspace:*)
  src/index.ts  src/types.ts  src/guard.ts
  src/testing/arbitraries.ts   # fast-check generators for Guard Soundness only
  src/guard.test.ts
packages/report/
  package.json          # @ghost-callers/report; deps: protocol, phone, callers, evidence, guard
  src/index.ts  src/types.ts  src/report.ts  src/endings.ts  src/receipt.ts
  src/report.test.ts  src/receipt.test.ts
apps/cli/
  package.json          # @ghost-callers/cli; bin ghost-callers -> dist/bin.js; devDep haunted-bank
  src/index.ts          # exports runCli + types (no process values)
  src/args.ts           # parseArgs
  src/cli.ts            # runCli(deps): the full pipeline, returns an exit code
  src/bin.ts            # #!/usr/bin/env node; reads .env, passes process values, calls runCli
  src/cli.test.ts  src/args.test.ts
```

Example `package.json` for `@ghost-callers/evidence` (the others follow the same shape):

```json
{
  "name": "@ghost-callers/evidence",
  "version": "0.0.0",
  "private": true,
  "license": "MIT",
  "type": "module",
  "exports": {
    ".": {
      "@ghost-callers/source": "./src/index.ts",
      "types": "./dist/index.d.ts",
      "default": "./dist/index.js"
    }
  },
  "scripts": { "typecheck": "tsc --noEmit", "build": "tsc -p tsconfig.build.json" },
  "dependencies": {
    "@ghost-callers/protocol": "workspace:*",
    "@ghost-callers/phone": "workspace:*",
    "@ghost-callers/callers": "workspace:*"
  }
}
```

The CLI `package.json` adds `"bin": { "ghost-callers": "./dist/bin.js" }` and a `"build": "tsc -p tsconfig.build.json"` that emits `dist/bin.js`; `bin.ts` begins with `#!/usr/bin/env node`. Node runs it with no `--conditions` flag, loading built `dist/` of each dependency (Req 1.4).

## Components and Interfaces

### `@ghost-callers/evidence`

#### `kinds.ts`

```ts
export const EVIDENCE_KINDS = [
  "over_length", "slow_reply", "session_timeout", "deep_menu", "no_way_back",
  "input_kills_session", "unclear_confirmation", "pin_exposed", "double_charge",
  "goal_not_completed",
] as const;

export type EvidenceKind = (typeof EVIDENCE_KINDS)[number];

/** True for exactly the ten kinds above, false for every other string. */
export function isEvidenceKind(value: string): value is EvidenceKind;
```

`EVIDENCE_KINDS` is the single ordered list; the collector's sort and the guard's kind mapping both read it, so they cannot disagree (Req 2).

#### `types.ts`

```ts
import type { Encoding } from "@ghost-callers/protocol";
import type { EvidenceKind } from "./kinds.js";

/** One synthetic debit, shaped so the bank's Debit is assignable to it (Req 8.1). */
export interface LedgerDebit {
  readonly id: string;
  readonly phoneNumber: string;
  readonly recipientAccount: string;
  readonly amountNaira: number;
  readonly sessionId: string;
}
/** The bank's LedgerState for one mode is assignable to this (extra fields ignored). */
export interface LedgerSnapshot { readonly debits: readonly LedgerDebit[]; }

interface EvidenceBase {
  readonly id: string;            // "E1", "E2", ...
  readonly kind: EvidenceKind;
  readonly stepIndex: number;     // Anchor_Step
  readonly sessionId: string;
  readonly summary: string;       // fixed text + StepRecord values, PIN-masked
}

export type EvidenceItem =
  | (EvidenceBase & { readonly kind: "over_length"; readonly length: number; readonly limit: number; readonly encoding: Encoding })
  | (EvidenceBase & { readonly kind: "no_way_back" })
  | (EvidenceBase & { readonly kind: "slow_reply"; readonly serverMs: number })
  | (EvidenceBase & { readonly kind: "session_timeout"; readonly elapsedSessionMs: number })
  | (EvidenceBase & { readonly kind: "deep_menu"; readonly depth: number; readonly tolerance: number })
  | (EvidenceBase & { readonly kind: "input_kills_session"; readonly previousStepIndex: number })
  | (EvidenceBase & { readonly kind: "unclear_confirmation"; readonly amountShown: boolean; readonly recipientShown: boolean })
  | (EvidenceBase & { readonly kind: "pin_exposed" })
  | (EvidenceBase & { readonly kind: "double_charge"; readonly debits: readonly LedgerDebit[] })
  | (EvidenceBase & { readonly kind: "goal_not_completed"; readonly outcome: string });
```

Every `EvidenceItem` carries the base fields plus the measured values its kind lists in Requirements 4–8 (Req 2.2, 3.2). The union's `kind` discriminant lets the guard and the report narrow safely.

#### `collect.ts`

```ts
import type { Persona, VisitTrace } from "@ghost-callers/callers";
import type { EvidenceItem, LedgerSnapshot } from "./types.js";

/** The one entry point. Deterministic, pure, total: returns a frozen list for every input, never throws. */
export function collectEvidence(
  trace: VisitTrace,
  persona: Persona,
  ledgerSnapshot?: LedgerSnapshot,
): readonly EvidenceItem[];
```

`collectEvidence` reads only the trace's `steps`, `goal`, `phoneNumber` and `outcome`, the persona's `lens`, and the snapshot. It never reads a thought, `decision`, `finalThought`, `decisionFailures` or any draft (Req 3.3). The algorithm:

1. **Lens filter.** Keep only kinds listed in `persona.lens.evidenceKinds`; ignore lens entries that are not Evidence_Kinds (Req 3.4). A kind not in the lens is never measured, even when the data would show it.
2. **Per-record findings** over `trace.steps` in order, each finding tagged with its Anchor_Step index, its session, and a discovery counter:
   - `over_length` when `record.screen.overLimit` (Req 4.1); `no_way_back` when `replyKind === "CON"` and `!record.wayBack.offersWayBack` (Req 4.2); both deduplicated so repeated identical screens record the finding only at the first step (Req 4.3).
   - `slow_reply` when `record.replyLate` (Req 5.1); `session_timeout` when `record.status === "expired"`, taking the label from the previous step when the expired screen text is empty (Req 5.2, 5.3).
   - `input_kills_session` when an input step's record has `replyKind === "END"`, is not a Goal_Match, and its input is not an Accepted_Input for the previous screen (Req 6.3).
   - `pin_exposed` at each distinct `screenText`, at or after the first input step whose input equals the PIN fact, whose text holds the PIN as a Standalone_Digit_Run (Req 7.4, 7.5).
3. **Per-session findings**:
   - `deep_menu`: compute `Path_Depth` per session (below); when any record's depth exceeds `lens.menuDepthTolerance`, record one item anchored at the session's first exceeding step, holding the session's highest depth and the tolerance (Req 6.1, 6.2).
   - `unclear_confirmation`: at the session's first PIN_Prompt, when no screen up to and including it is Amount_Shown or none is Recipient_Shown; skipped when the goal lacks an `amount` fact or lacks both `recipientName` and `recipientAccount` (Req 7.2, 7.3).
4. **Visit-level findings**:
   - `double_charge`: group Visit_Debits (snapshot debits whose `phoneNumber` equals the trace's and whose `sessionId` is some step's session) by `recipientAccount` + `amountNaira`; a group of two or more records one item anchored at the last step (Req 8.2–8.4). No snapshot means no item.
   - `goal_not_completed`: when `outcome` is neither `goal_reached` nor an inconclusive outcome (`decision_failed`, `llm_error`, `phone_rejected`), anchored at the last step (Req 8.5, 8.6).
5. **Order and ids** (Req 3.5): sort by Anchor_Step index, then by position in `EVIDENCE_KINDS`, then by discovery order; assign `E1`, `E2`, ... in that order.
6. **Freeze** the list and every item, nested values included, with `Object.freeze` (Req 3.6). The result is deep-equal for equal inputs and survives a JSON round trip (Req 3.7).

Summaries are built from fixed text filled with `StepRecord` values, Screen_Labels and Wire_Amounts, quote no caller input, and pass through the PIN_Mask (Req 3.9). For example `over_length` → `step 1 screen 'Your balance is NGN 50,000.' is 241 septets, limit 182`.

#### `measure.ts` (internal helpers, service-agnostic)

```ts
export function screenLabel(text: string, pin: string | undefined): string;   // first non-empty line, trim, 40 code points, PIN-masked, or "(blank)"
export function pinMask(text: string, pin: string | undefined): string;        // replace each Standalone_Digit_Run of pin with "****"
export function wireAmount(naira: number): string;                             // "NGN 5,000" (reuses the bank's grouping rule)
export function offeredOptions(text: string): readonly string[];               // leading 1-2 digit option of each "N." / "N)" / "N:" line
export function isSelectionScreen(text: string): boolean;                        // has an Offered_Option other than 0 and 00
export function isAcceptedInput(prevScreen: string, input: string): boolean;     // Offered_Option, or classifyInput back/exit; else digits-only on a non-selection CON screen
export function holdsStandaloneDigitRun(text: string, digits: string): boolean;  // digits with no ASCII digit directly adjacent
export function pathDepths(sessionRecords: readonly StepRecord[]): readonly number[]; // Path_Depth per CON record
```

### Path_Depth (navigation stack, service-agnostic)

`StepRecord.menuDepth` counts every step of a session, so Mama Ngozi's balance check plus the step back from it would push her fixed-mode transfer to depth 6 and wrongly exceed her tolerance of 4. `deep_menu` uses `Path_Depth` instead: a navigation stack of screen texts, driven by the Africa's Talking `0`/`00` back convention (via the Protocol_Package's `classifyInput`) rather than any `*919#` wording, so it works on any compatible service.

For each session, over its Step_Records with `replyKind === "CON"` in step order, keep a `path` of screen texts. The first such record is the **Root_Screen**; `path` starts as `[Root_Screen]`, depth 0. For each later CON record with screen text `t` and the input `in` that produced it (`record.input`), the **first** matching rule updates the path:

1. **Reset** — `t === Root_Screen`: set `path = [Root_Screen]` (the dial / main menu reappeared).
2. **Re-show** — `t` re-renders the path's last text `top`: `t === top`, or `t` ends with a line break then `top`, or `top` ends with a line break then `t` (the same screen re-shown after invalid input or with one added or removed hint line). Leave `path` unchanged.
3. **Revisit / multi-level back** — `t` already appears on the path at index `k`: cut `path` to `path.slice(0, k + 1)`.
4. **Back** — `classifyInput(in)` is `back` or `exit` (`in` is `"0"` or `"00"`): remove the last text when `path.length > 1`.
5. **Forward** — otherwise append `t`.

`Path_Depth(record) = path.length - 1`. Rule 3 handles a back step that lands on a recognised earlier screen (its text is already on the stack); rule 4 is the service-agnostic fallback when the returned screen's text is not recognised. Records whose `replyKind` is `END` or `null` get no Path_Depth and never anchor `deep_menu`. The algorithm is pure, deterministic and O(n·d) in the session's steps.

**Worked traces against the real bank** (`apps/haunted-bank/src/engine/screens.ts`, `step.ts`, `bugs.ts`). `Root` is the dial's main screen `Welcome to *919# Bank\n1. Check balance\n2. Send money\n0. Exit`.

Broken-mode send money, Mama Ngozi (balance check first), tolerance 4:

| Step | Input | Screen (CON) | Rule | path depth |
|---|---|---|---|---|
| dial | — | main (Root) | start | 0 |
| 1 | `1` | broken balance | 5 forward | 1 |
| 2 | `0` | main (= Root) | 1 reset | 0 |
| 3 | `2` | select bank | 5 forward | 1 |
| 4 | `1` | select branch | 5 forward | 2 |
| 5 | `1` | account type | 5 forward | 3 |
| 6 | `1` | recipient | 5 forward | 4 |
| 7 | `0000000001` | amount | 5 forward | 5 |
| 8 | `5000` | PIN (no confirm, bug 6) | 5 forward | **6** |
| 9 | `1234` | END success (bug 7) | — | (no depth) |

Highest depth 6 > tolerance 4 → one `deep_menu` item (depth 6, tolerance 4), anchored at step 8 (the first step whose depth exceeds 4). Bug 2 (`deep_menu`) is proven.

Fixed-mode send money, Mama Ngozi (balance check first), tolerance 4:

| Step | Input | Screen (CON) | Rule | path depth |
|---|---|---|---|---|
| dial | — | main (Root) | start | 0 |
| 1 | `1` | balance | 5 forward | 1 |
| 2 | `0` | main (= Root) | 1 reset | 0 |
| 3 | `2` | recipient | 5 forward | 1 |
| 4 | `0000000001` | amount | 5 forward | 2 |
| 5 | `5000` | confirm | 5 forward | 3 |
| 6 | `1` | PIN | 5 forward | **4** |
| 7 | `1234` | END success | — | (no depth) |

Highest depth 4 = tolerance 4 (not exceeded) → no `deep_menu`. The balance detour does not inflate the transfer because returning to the main menu resets the stack (rule 1).

Rule 3 in action (an extra `1. Offers` detour under balance, then back): `[main, balance, offers]` at depth 2; pressing `0` returns to the balance screen, whose text is already on the stack at index 1, so the path cuts to `[main, balance]`, depth 1. The offers screen does not leave a permanent level.

### `@ghost-callers/guard`

#### `types.ts`

```ts
import type { EvidenceItem } from "@ghost-callers/evidence";

/** Structural; the callers package's RawComplaint is assignable to this. */
export interface Complaint {
  readonly id: string;
  readonly text: string;
  readonly kind: string | null;
  readonly cites: readonly string[];
}

export type Rule = 1 | 2 | 3 | 4 | 5;

export interface Haunting {
  readonly complaint: Complaint;
  readonly verdict: "haunting";
  readonly rule: 5;
  readonly evidence: readonly EvidenceItem[];  // attached, in cite order, unchanged
}
export interface Whisper {
  readonly complaint: Complaint;
  readonly verdict: "whisper";
  readonly rule: 1 | 2 | 3 | 4;
  readonly reason: string;
}
export type Verdict = Haunting | Whisper;
```

#### `guard.ts`

```ts
import { EVIDENCE_KINDS, isEvidenceKind } from "@ghost-callers/evidence";
import type { EvidenceItem } from "@ghost-callers/evidence";
import type { Complaint, Verdict } from "./types.js";

/** One Verdict per complaint, in order. Pure: no LLM, network, randomness or clock; reads only cites and kind, never text. */
export function applyGuard(
  complaints: readonly Complaint[],
  evidence: readonly EvidenceItem[],
): readonly Verdict[];
```

For each complaint, the guard checks the five rows in order and the first match decides (Req 9.1, 9.2, `guard-principle.md`). It looks at all cited ids together, so one valid citation outweighs any unknown or wrong-kind ids beside it.

| Row | Condition | Verdict | Reason text |
|---|---|---|---|
| 1 | `cites` is empty | whisper | `cites no measurement` |
| 2 | no cited id is a Measured_Id | whisper | `cites {ids}, which was never measured` (one) / `... were never measured` (several) |
| 3 | Claimed_Kind is null or not an Evidence_Kind | whisper | `'{Kind_Label}' isn't measurable` |
| 4 | no Measured_Id has `kind === Claimed_Kind` | whisper | `cites {items}, which doesn't show {Claimed_Kind}` (one) / `... don't show ...` (several) |
| 5 | some Measured_Id has `kind === Claimed_Kind` | **haunting** | — (every matching item attached in cite order) |

- **Measured_Id**: a cited id equal to the `id` of some item in `evidence`.
- **Claimed_Kind**: `complaint.kind` lowercased with each run of non-`[a-z0-9]` replaced by `_` and leading/trailing `_` removed; null when `kind` is null or the result is empty.
- **Kind_Label**: the Claimed_Kind with `_` replaced by spaces, or `unspecified` when null.
- Every reason lists ids in cite order, each id once (Req 9.8). Rows 2 and 4 list the relevant cited ids (`{ids}` the never-measured ids; `{items}` each matching-but-wrong-kind Measured_Id as `{id} ({kind})`).

**Kind mapping (Req 9.9).** The guard holds an exhaustiveness guard so adding a kind to `kinds.ts` without updating the guard fails the typecheck:

```ts
// `satisfies` forces every EvidenceKind to appear; a new kind in kinds.ts breaks the build here.
const PROVABLE_BY_SAME_KIND = {
  over_length: true, slow_reply: true, session_timeout: true, deep_menu: true,
  no_way_back: true, input_kills_session: true, unclear_confirmation: true,
  pin_exposed: true, double_charge: true, goal_not_completed: true,
} as const satisfies Record<EvidenceKind, true>;
```

Matching itself compares `item.kind === claimedKind` after confirming `isEvidenceKind(claimedKind)`, so each Claimed_Kind is proven only by items of that same kind. The guard mutates nothing, creates no evidence, gives every whisper a non-empty reason, returns a verdict for every complaint, and returns deep-equal verdicts for deep-equal inputs (Req 10.1–10.4).

### `@ghost-callers/report`

#### `types.ts`

```ts
import type { PhoneConfig } from "@ghost-callers/phone";
import type { Persona, VisitTrace, DraftReport } from "@ghost-callers/callers";
import type { EvidenceItem, LedgerDebit } from "@ghost-callers/evidence";
import type { Verdict } from "@ghost-callers/guard";

export interface RunTarget { readonly serviceCode: string; readonly url: string; readonly mode: "broken" | "fixed" | null; }

export type Ending =
  | { readonly kind: "tombstone"; readonly epitaph: string }
  | { readonly kind: "exorcised"; readonly stamp: string; readonly restLine: string }
  | { readonly kind: "inconclusive"; readonly line: string };

export interface RunReport {
  readonly schemaVersion: 1;
  readonly persona: Persona;
  readonly phoneConfig: PhoneConfig;
  readonly target: RunTarget;
  readonly trace: VisitTrace;             // raw, holds the synthetic test PIN
  readonly ledgerDebits: readonly LedgerDebit[] | null;
  readonly evidence: readonly EvidenceItem[];
  readonly draft: DraftReport;            // includes raw
  readonly verdicts: readonly Verdict[];
  readonly hauntings: number;
  readonly whispers: number;
  readonly goalReached: boolean;
  readonly outcome: string;
  readonly ending: Ending;
}

export interface ReportInput {
  readonly persona: Persona;
  readonly phoneConfig: PhoneConfig;
  readonly target: RunTarget;
  readonly trace: VisitTrace;
  readonly ledgerSnapshot: { readonly debits: readonly LedgerDebit[] } | null;
  readonly evidence: readonly EvidenceItem[];
  readonly draft: DraftReport;
  readonly verdicts: readonly Verdict[];
}
```

#### `report.ts`, `endings.ts`, `receipt.ts`

```ts
export function buildReport(input: ReportInput): RunReport;                       // report.ts
export function formatBugReceiptMarkdown(haunting: Haunting, trace: VisitTrace): string; // receipt.ts
```

- **`buildReport`** (Req 11): counts hauntings and whispers from the verdicts, sets `ledgerDebits` to the snapshot's debits or null, computes the Ending, and returns plain JSON with no `undefined`/`NaN`/`Infinity`/function (Req 11.2–11.4). It uses no clock, randomness or I/O and writes no timestamp (Req 11.7). It holds no API key, LLM base URL or model, no header, and no userinfo/query/fragment of the callback URL (Req 11.8) — the `target.url` the CLI passes is already origin + path only. Because the collector and guard are pure over JSON-safe inputs, re-running them on a report read back from JSON reproduces `evidence` and `verdicts` (Req 11.5, 11.6).
- **Endings** (`endings.ts`, Req 12):
  - At least one haunting → `tombstone` with an Epitaph.
  - No haunting and a non-inconclusive outcome → `exorcised`, stamp `LINE EXORCISED · 0 HAUNTINGS`, rest line `Transfer cleared. This caller rests in peace.` when the goal was reached and the goal has an `amount` fact, else `This caller rests in peace.`
  - No haunting and an inconclusive outcome → `inconclusive`, line `This run was inconclusive. No verdict.`
  - Epitaph: `Here lies {persona.name}, who {goal clause} but {cause clause}.`, passed through the PIN_Mask. Goal clause: `sent {₦amount}` / `tried to send {₦amount}` with an `amount` fact, else `reached the goal` / `tried to reach the goal`. Cause clause: when the goal was not reached, the fixed phrase for the outcome plus ` at '{Screen_Label}'` from the last non-empty screen text; when the goal was reached or the outcome is inconclusive, the fixed phrase for the first haunting's Claimed_Kind. `{₦amount}` is `₦` + comma thousands, no space or kobo. Example: `Here lies Mama Ngozi, who tried to send ₦5,000 but timed out at 'Enter your 4-digit PIN'.`
  - Two fixed phrase tables keyed exhaustively (via `satisfies`), none mocking the caller (`persona-voice.md`):

    | VisitOutcome | phrase | | EvidenceKind | phrase |
    |---|---|---|---|---|
    | expired | timed out | | over_length | was buried in text |
    | dropped | lost the line | | slow_reply | was left waiting |
    | ended | reached a dead end | | session_timeout | timed out |
    | hung_up | gave up | | deep_menu | got lost in the menus |
    | budget_exhausted | got lost in the menus | | no_way_back | found no way back |
    | failed | met a broken service | | input_kills_session | was cut off by one keypress |
    | | | | unclear_confirmation | was asked to confirm blind |
    | | | | pin_exposed | had a PIN shown in the clear |
    | | | | double_charge | was charged twice |
    | | | | goal_not_completed | never finished |

- **`formatBugReceiptMarkdown`** (`receipt.ts`, Req 13): a Markdown string built only from the haunting and the trace, deterministic for the same inputs. It starts with `## {kind}: {summary}` from the first attached item and ends with `Found by Ghost Callers. No receipt, no haunting.` It holds `personaId`, `phoneNumber`, `serviceCode`, `seed`, the dial chain, the elapsed session time, the Anchor_Step's screen text, one `{id} {kind}: {summary}` line per attached item, and the complaint text as a block quote under `Caller's words`. The dial chain is the `serviceCode` then each input of the Anchor_Step's session up to and including the Anchor_Step, joined with ` → `, each input equal to the PIN fact written `****`; the elapsed time is the Anchor_Step's `elapsedSessionMs` in seconds to one decimal. A `double_charge` item adds a `Ledger proof` section listing each debit as `id`, Wire_Amount, `recipientAccount`, `sessionId`. The screen text goes in a fenced block whose fence is a backtick run longer than any backtick run in the text, so a hostile screen cannot close the block early. Screen text, summaries and complaint text pass through the PIN_Mask; ledger amounts are Wire_Amounts; no `₦` is added except where the complaint text already has it.

### `@ghost-callers/cli`

```ts
export interface CliDeps {
  readonly argv: readonly string[];                 // args after `ghost-callers`
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly fetch: typeof fetch;                      // USSD, ledger and LLM requests
  readonly now: () => number;                        // injected clock for the gateway
  readonly loadPersonas: typeof import("@ghost-callers/callers/personas").loadPersonas;
  readonly writeFile: (path: string, data: string) => Promise<void>;
  readonly stdout: (line: string) => void;
  readonly stderr: (line: string) => void;
}
/** Runs the pipeline and returns the process exit code. Never throws. */
export function runCli(deps: CliDeps): Promise<number>;
```

- **Arguments** (`args.ts`, Req 14): `ghost-callers haunt <url> --caller <id> [--seed <n>] [--service-code <code>] [--ledger-url <url>] [--fail-on-haunting] [--out <file.json>]`. The callback URL and any ledger URL must be absolute `http:`/`https:` (the gateway adapter decides for the callback URL); `--caller` must be a loaded persona id (the error names the available ids); `--seed` defaults to 1 and is an integer 0–4294967295; `--service-code` defaults to `*919#` and the built `PhoneConfig` must pass `validatePhoneConfig` before any request. Any unknown option, missing value, missing required argument, extra positional, wrong subcommand, or failed value writes one fixed error plus the usage line to stderr and exits 2 with no request sent. `--help`/`-h` writes usage to stdout and exits 0.
- **Pipeline** (`cli.ts`, Req 15): read the LLM config with `llmConfigFromEnv(env)`; load personas; create the gateway adapter for the callback URL with a 30000 ms timeout (one named constant, longer than the 10 s deadline); if `--ledger-url` is set, GET it before the visit; `runVisit` with the persona's `PhoneConfig`; GET the ledger again; build the snapshot from debits in the second response whose `id` is absent from the first; `collectEvidence`; `draftReport` with the evidence; `applyGuard` on `draft.complaints`; `buildReport`. When no ledger URL is given but the lens lists `double_charge`, write a note to stderr and pass the report builder a null snapshot. The `RunTarget` uses the service code, the callback URL's origin + path (no userinfo/query/fragment), and `mode` from the `mode` query value when it is `broken` or `fixed`, else null. Print the outcome, one line per haunting (kind, text, attached `{id} {kind}: {summary}` lines), one line per whisper (its reason), and the Ending; `--out` writes the `RunReport` as JSON with two-space indentation and a trailing newline.
- **Exit codes** (Req 16): 0 on a completed run; 3 only with `--fail-on-haunting` when a completed run has at least one haunting; 2 for usage/config errors including a missing or invalid LLM env variable (before any request); 1 for a run failure (persona loader fails, a ledger request fails or returns a bad body, `draftReport` errs, `--out` cannot be written, or the outcome is inconclusive). An inconclusive run still prints the summary and writes `--out`, then exits 1. A run failure outranks a haunting.
- **Secrets** (Req 17): credentials come only from `env` through `llmConfigFromEnv`, never from an argument; every message is fixed text, error codes, field names, persona ids and `RunReport` values — never a key, the LLM base URL or model, a header, the callback URL or the ledger URL. USSD requests go only to the callback URL, ledger requests only to the ledger URL, LLM requests only to the configured base URL.
- **`bin.ts`** is the only place that passes real process values: it reads `.env` from the working directory (via `node:fs` + `node:util.parseEnv`), overlays it onto a copy of `process.env` for names the environment does not already set, builds the `CliDeps` (`globalThis.fetch`, `performance.now`, `loadPersonas`, a `node:fs/promises` writer, `console.log`/`console.error`), calls `runCli`, and sets `process.exitCode`. Tests call `runCli` with a plain `env` object and a scripted fetch, touching no real `.env`, socket or `process.env` (Req 17.4, 18.1).

## Data Models

```mermaid
classDiagram
  class EvidenceItem { +id +kind +stepIndex +sessionId +summary +...kindFields }
  class LedgerSnapshot { +debits }
  class LedgerDebit { +id +phoneNumber +recipientAccount +amountNaira +sessionId }
  class Complaint { +id +text +kind +cites }
  class Verdict { +complaint +verdict +rule +evidence?/reason? }
  class RunReport { +schemaVersion +persona +phoneConfig +target +trace +ledgerDebits +evidence +draft +verdicts +hauntings +whispers +goalReached +outcome +ending }
  class RunTarget { +serviceCode +url +mode }
  class Ending { +kind +epitaph?/stamp?/restLine?/line? }
  RunReport --> RunTarget
  RunReport --> Ending
  RunReport --> EvidenceItem
  RunReport --> Verdict
  Verdict --> Complaint
  Verdict --> EvidenceItem
  EvidenceItem --> LedgerDebit
  collectEvidence ..> LedgerSnapshot
  LedgerSnapshot --> LedgerDebit
```

Every value above is plain JSON data: no class instance, no function, no `undefined` (optional fields are omitted). The collector's output is frozen. A `RunReport` survives `JSON.parse(JSON.stringify(report))` unchanged, and the collector and guard re-run on the read-back `trace`, `persona`, `ledgerDebits`, `draft.complaints` and `evidence` reproduce the report's `evidence` and `verdicts` (Req 11.4–11.6). Synthetic data only: MSISDNs `+2348000000001`–`+2348000000099`, payee `ADA OKAFOR` at account `0000000001`, PIN `1234`; on the wire `NGN 5,000`, with `₦5,000` only in caller-voice text (epitaphs, complaint text).

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system: a formal statement about what the system should do. Properties are the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

The requirements scope property-based testing to one mandatory property (Req 10.5, 10.6, 18.8). The prework classified every other acceptance criterion as an example, edge case or in-process integration test: the collector and report produce specific receipts against known Haunted_Bank screens, and the guard rows assert exact reason strings. Only the guard's haunting-or-whisper rule is a genuine universal statement over a large input space, and that is exactly where random citation and kind combinations expose bugs in the row logic. The property reflection found no other universal property to add, merge or drop.

### Property 1: Guard Soundness

For all lists of complaints and all lists of evidence items with distinct ids and kinds drawn from the ten Evidence_Kinds, `applyGuard` returns a `haunting` for a complaint if and only if the complaint cites at least one id that equals the `id` of some evidence item whose `kind` equals the complaint's Claimed_Kind; otherwise it returns a `whisper` with a non-empty reason. The order of verdicts matches the order of complaints, and no complaint is dropped.

**Validates: Requirements 10.5, 10.6, 9.1, 9.7, 10.3**

## Error Handling

The three pure packages never throw and own no I/O, so their error handling is total functions over data; the CLI turns every failure into an exit code and a fixed stderr line.

| Scenario | Where | Response |
|---|---|---|
| Malformed or empty trace (no steps, blank screens) | `collectEvidence` | Returns a (possibly empty) frozen list; never throws (Req 3.1) |
| Kind in the lens that is not an Evidence_Kind | `collectEvidence` | Ignored (Req 3.4) |
| No ledger snapshot but lens lists `double_charge` | `collectEvidence` / CLI | Collector records no `double_charge`; CLI notes it on stderr and passes null (Req 8.4, 15.6) |
| Complaint cites nothing / unknown id / unmeasurable kind / wrong-kind id | `applyGuard` | Whisper with rule 1/2/3/4 and the fixed reason (Req 9.3–9.6) |
| Unknown or wrong-kind id cited beside a matching id | `applyGuard` | Haunting (rule 5); the stray ids do not demote it (Req 9.7) |
| Report input read back from JSON | `buildReport` | Deterministic rebuild; re-scoring reproduces evidence and verdicts (Req 11.5, 11.6) |
| Bad command line / invalid value / wrong subcommand | `runCli` (args) | One fixed error + usage to stderr, no request, exit 2 (Req 14.7) |
| Missing or invalid LLM env variable | `runCli` (`llmConfigFromEnv`) | Error code + field name + fixed message to stderr, exit 2, before any request (Req 16.3) |
| Persona loader fails, ledger request fails / bad body, `draftReport` errs, `--out` unwritable, inconclusive outcome | `runCli` | Error code + fixed message to stderr, exit 1 (inconclusive still prints summary and writes `--out`) (Req 16.4, 16.5) |
| Completed run with hauntings and `--fail-on-haunting` | `runCli` | Exit 3 (a run failure would outrank it) (Req 16.2, 16.6) |

## Testing Strategy

All tests run offline and deterministically under `pnpm test` (and `pnpm vitest run <path>`): hand-built traces, hand-built ledgers, stub LLM clients, injected `fetch`, injected clocks and fixed seeds. No test touches a real LLM, socket or `process.env` (Req 18.1). Property-based testing is limited to Guard Soundness; manifest, tsconfig and import-purity meta-tests are out of scope (Req 18.8).

**Property-based testing library:** fast-check (a root devDependency), fixed seed, `numRuns` at least 100 (Req 10.6), the test tagged `// Feature: evidence-and-guard, Property 1: Guard Soundness`. The one property test lives in `packages/guard/src/guard.test.ts` and uses generators in `packages/guard/src/testing/arbitraries.ts` (evidence items with distinct ids and kinds from `EVIDENCE_KINDS`; complaints whose `cites` mix existing ids, absent ids and ids of other kinds). It implements Property 1 with a single fast-check `assert`, computing the expected verdict independently from the generated data.

Example and edge-case tests, per the prework:

- **Evidence** (`collect.test.ts`, Req 18.2, 18.3): one trace per kind that shows the finding and one that does not, including the broken-mode balance screen (`over_length`), `Select bank` (`no_way_back`), the six-screen send-money path at tolerance 4 (`deep_menu`, depth 6), the balance-detour fixed path at tolerance 4 (no `deep_menu`, depth 4), the offers-then-back case (stack pops), the PIN-before-payee path (`unclear_confirmation`), the PIN-echo success (`pin_exposed`), two debits after a redial (`double_charge`), the expired-with-empty-screen case (label from the previous step), and each outcome bucket for `goal_not_completed` (including inconclusive outcomes recording none). Separate example tests cover the lens filter, id order, deep freezing (`Object.isFrozen`), determinism (deep-equal on a repeat call) and the JSON round trip. `kinds.test.ts` checks `isEvidenceKind` over the ten kinds and a few non-kinds.
- **Guard** (`guard.test.ts`, Req 18.4): one example per rule row asserting the exact reasons `cites no measurement`, `cites E12, which was never measured`, `'confusing wording' isn't measurable` and `cites E3 (over_length), which doesn't show no_way_back`, plus the mixed-citation example (an unknown id and a wrong-kind id beside a matching id still give a haunting), plus the Guard Soundness property.
- **Report** (`report.test.ts`, `receipt.test.ts`, Req 18.6): the JSON round trip and offline re-scoring of a `RunReport`; each ending (the Mama Ngozi PIN-timeout epitaph, the exorcised stamp with both rest lines, the inconclusive line); and the bug receipt's contents, PIN masking, backtick-fence length (a screen text containing a long backtick run) and the `double_charge` ledger-proof section.
- **CLI** (`args.test.ts`, `cli.test.ts`, Req 18.7): usage errors exit 2; against the Haunted_Bank app through an injected `fetch`, an injected clock and a scripted LLM, a broken-mode run with `--fail-on-haunting` exits 3, the same run without the flag exits 0, and a fixed-mode run with the flag exits 0; plus a check that no secret or URL appears in captured stdout/stderr.
