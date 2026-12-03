# Design Document

## Overview

`@ghost-callers/mcp-server` (`apps/mcp-server`) exposes Ghost Callers as a local MCP server over stdio. Kiro's agent registers it under the key `ghost_callers` and calls three tools while it builds a USSD service: `list_callers` to see the shipped callers, `haunt` to send one of them to a callback URL, and `get_report` to read the full `Run_Report` of the latest haunt. This is the build-and-haunt loop from `product.md`.

The server owns no measurement or verdict logic. It repeats the short composition the CLI already performs in `apps/cli/src/cli.ts` (ledger read before and after the visit, evidence collection, report draft, guard, report build) by calling the same package functions by name. `structure.md` permits one app-to-app import, which `apps/web` uses for the haunted-bank engine; this server spends no part of that budget and imports nothing from `apps/cli`.

Key properties of the design:

- **One haunt at a time.** A `haunt` call while another is running returns `haunt_busy`, so the cached "latest report" is never ambiguous.
- **Deterministic parity with the CLI.** For the same persona, seed, service code, callback URL and ledger URL, the `Run_Report` the server builds equals the one the CLI builds, because both call the identical pipeline functions with the same injected `fetch`, clock and LLM client.
- **Secrets only from the environment.** LLM credentials come from the `Env_Object` through `llmConfigFromEnv`; no tool accepts a credential as input, and no tool result or diagnostic line carries a key, base URL, model name, header, full callback URL or ledger URL.
- **Opt-in persistence.** `haunt` with `save: true` writes the report to `temp/runs/latest.json` under the server's working directory; `get_report` falls back to that file when the in-memory cache is empty. `temp/` is gitignored; reports are never written under `.kiro/`.

### Research findings

- **MCP SDK (`@modelcontextprotocol/sdk` `^1.32.2`, v1 maintenance line).** The server is built with `McpServer` from `@modelcontextprotocol/sdk/server/mcp.js` and connected to `StdioServerTransport` from `@modelcontextprotocol/sdk/server/stdio.js`. Tools are declared with `server.registerTool(name, { description, inputSchema }, handler)`, where `inputSchema` is a **zod raw shape** (a plain object of zod validators, not a wrapped `z.object`). The handler returns a `CallToolResult`: `{ content: [{ type: "text", text }], isError? }`. The SDK validates inputs against `inputSchema` before the handler runs and converts the raw shape to JSON Schema for `tools/list`. Source: SDK v1.x README and the `server/mcp.d.ts` declarations (`registerTool`), verified against `@modelcontextprotocol/sdk@1.32.2`. Content was rephrased for compliance with licensing restrictions.
- **zod peer dependency.** `@modelcontextprotocol/sdk@1.32.2` declares a required (non-optional) peer `zod: "^3.25 || ^4.0"` and also lists the same range as a dependency; `@cfworker/json-schema` is an optional peer only. `zod` latest is `4.6.7`. Verified via `npm view` on 1.32.2. The SDK internally imports from `zod/v4`. We pin `zod: ^4.6.7` and import from the package root (`import { z } from "zod"`), which resolves to the v4 API. Because the SDK's schema conversion and the shape we pass must see the **same** zod instance, the catalog holds exactly one zod version shared across the workspace; if it ever duplicates, `pnpm why zod` surfaces it.
- **In-memory transport for tests.** `InMemoryTransport.createLinkedPair()` from `@modelcontextprotocol/sdk/inMemory.js` returns a linked client/server transport pair, letting a `Client` (from `@modelcontextprotocol/sdk/client/index.js`) talk to the `McpServer` in process with no socket. This backs the single `tools/list` test.
- **Existing pipeline (reused verbatim as function calls).** `loadPersonas`, `personaPhoneConfig`, `runVisit`, `draftReport`, `Persona`, `VisitTrace`, `DraftReport` from `@ghost-callers/callers`; `llmConfigFromEnv`, `createOpenAiCompatibleClient`, `LlmConfig`, `LLM_ENV` from `@ghost-callers/callers/openai`; `validatePhoneConfig`, `PhoneConfig`, `Gateway` from `@ghost-callers/phone` and `createGatewayAdapter` from `@ghost-callers/phone/gateway`; `collectEvidence`, `LedgerDebit`, `LedgerSnapshot`, `EvidenceItem` from `@ghost-callers/evidence`; `applyGuard`, `Verdict` from `@ghost-callers/guard`; `buildReport`, `formatBugReceiptMarkdown`, `RunReport`, `RunTarget`, `Ending` from `@ghost-callers/report`. The gateway timeout constant is 30000 ms, matching the CLI, so a reply slower than the 10 s USSD deadline is measured as `slow_reply` rather than failing as a gateway timeout.
- **`.env` overlay semantics (from `apps/cli/src/args.ts` `overlayEnv` and `apps/cli/src/bin.ts`).** The CLI starts from `process.env`, then fills in only the names the process environment does not already define from a parsed `.env`; a defined process value, even an empty string, always wins. The entry file parses `.env` with `node:util` `parseEnv` over `readFileSync(path, "utf8")` and never logs values. The server carries its own small `overlayEnv` with identical semantics because it cannot import `apps/cli`.

## Architecture

The server is split so that exactly one file touches the process and everything else is a pure-ish handler fed by an injected `Server_Deps`. This mirrors the CLI's `bin.ts` / `cli.ts` split and makes every handler testable offline.

```mermaid
flowchart TD
  subgraph process["src/index.ts  (only file that reads process values)"]
    env["overlayEnv(process.env, readDotEnv())"]
    deps["build Server_Deps: env, fetch, now,\nloadPersonas, writeFile, readFile, ReportStore"]
    reg["registerTools(server, deps)"]
    tr["StdioServerTransport"]
  end

  subgraph handlers["src/handlers.ts  (injected deps, no process access)"]
    lc["list_callers"]
    ht["haunt"]
    gr["get_report"]
  end

  subgraph pipeline["src/pipeline.ts  (CLI glue, repeated)"]
    pp["runHauntPipeline: ledger→visit→ledger→\nevidence→draft→guard→report"]
  end

  subgraph packages["existing workspace packages"]
    callers["@ghost-callers/callers (+ /openai, /personas)"]
    phone["@ghost-callers/phone (+ /gateway)"]
    evid["@ghost-callers/evidence"]
    guard["@ghost-callers/guard"]
    report["@ghost-callers/report"]
  end

  env --> deps --> reg --> lc & ht & gr
  reg --> tr
  ht --> pp
  pp --> callers & phone & evid & guard & report
  lc --> callers & phone
  gr -->|cache then Runs_File| report
```

Module layout (`apps/mcp-server/src/`):

| File | Responsibility |
|---|---|
| `index.ts` | **Entry_File.** The only file that reads `process.env`, `process.cwd()`, the `.env` file, stdin and stdout. Builds `Server_Deps`, creates the `McpServer`, registers tools, connects `StdioServerTransport`. Writes diagnostics to stderr only. |
| `env.ts` | `overlayEnv` (mirrors `apps/cli/src/args.ts`) and `readDotEnv`, which resolves `.env` from the repo root via `new URL("../../../.env", import.meta.url)` from `dist/index.js` and silently ignores a missing or unreadable file. |
| `deps.ts` | `Server_Deps` interface and the schemas/types shared by the handlers. |
| `tools.ts` | `registerTools(server, deps)`: declares the three tools with their zod `inputSchema` and wraps each handler so a thrown error becomes the `internal_error` Tool_Error. |
| `handlers.ts` | `listCallers`, `haunt`, `getReport` handler functions, each taking validated input + `Server_Deps`. Holds the `haunt_busy` guard and the `Report_Store`. |
| `pipeline.ts` | `runHauntPipeline`: the CLI's composition (ledger read, visit, ledger read, evidence, draft, guard, report) plus `readLedger` and `runTarget` helpers, copied from `cli.ts` with no verdict logic added. |
| `result.ts` | `textResult`, `errorResult` (builds the `{code}: {message}` / ` ({field})` Tool_Error) and `buildHauntSummary` (projects a `Run_Report` to the `Haunt_Summary`). |

Node runs `dist/index.js` with no `--conditions` flag and loads the built `dist/` of every workspace dependency (per `tech.md`). The two-tsconfig layout applies: `tsconfig.json` (`noEmit`, checks `src` and tests) and `tsconfig.build.json` (`rootDir: src`, `outDir: dist`, `customConditions: []`, excludes tests and `src/testing/`).

### Concurrency and the Report_Store

`handlers.ts` holds one mutable module-less object created per process in `index.ts` and passed through `Server_Deps`:

- a boolean `running` flag guarding `haunt`, and
- the `Latest_Report` (`RunReport | null`).

`haunt` sets `running = true` after all Requirement 4 checks pass and clears it in a `finally`. A second `haunt` that finds `running` true returns `haunt_busy` immediately and touches neither the running call nor the store. Because the stdio server processes one JSON-RPC message at a time but a `haunt` awaits many async LLM/USSD round-trips, this flag is the real guard against an interleaved second haunt.

## Components and Interfaces

### Server_Deps

```ts
export interface ReportStore {
  running: boolean;
  latest: RunReport | null;
}

export interface ServerDeps {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly fetch: typeof fetch;            // USSD, ledger and LLM requests
  readonly now: () => number;              // injected clock for the gateway
  readonly loadPersonas: typeof loadPersonas;
  readonly writeFile: (path: string, data: string) => Promise<void>;
  readonly readFile: (path: string) => Promise<string>;
  readonly store: ReportStore;
}
```

`index.ts` supplies `process.env` overlaid with `.env`, `globalThis.fetch`, `() => performance.now()`, the real `loadPersonas`, `node:fs/promises` `writeFile`/`readFile` (creating `temp/runs/` with `mkdir … { recursive: true }` before a write), and a fresh `{ running: false, latest: null }` store.

### Tool declarations (`tools.ts`)

Each tool is declared with `server.registerTool(name, { title?, description, inputSchema }, handler)`. `inputSchema` is a zod raw shape:

```ts
import { z } from "zod";

const hauntInputShape = {
  caller: z.string(),
  url: z.string(),
  ledgerUrl: z.string().optional(),
  seed: z.number().int().min(0).max(4294967295).optional(),
  serviceCode: z.string().optional(),
  save: z.boolean().optional(),
};
// list_callers and get_report use an empty shape {}.
```

The SDK validates against this shape before the handler runs. We still re-check `seed` and `ledgerUrl` inside `haunt` to produce the exact `invalid_input` Tool_Error with the named field required by Requirement 4.2 (the SDK's own validation error is not that shaped), and the defaults (`seed = 1`, `serviceCode = "*919#"`, `save = false`) are applied in the handler so an omitted field behaves identically whether the SDK passes `undefined` or omits it.

The wrapper around each handler catches any throw and returns `errorResult("internal_error", "The tool failed unexpectedly.")`, so one failing call never tears down the server (Requirement 2.4).

### Handler interfaces (`handlers.ts`)

```ts
export async function listCallers(deps: ServerDeps): Promise<CallToolResult>;
export async function haunt(input: HauntInput, deps: ServerDeps): Promise<CallToolResult>;
export async function getReport(deps: ServerDeps): Promise<CallToolResult>;
```

- **`listCallers`** calls `deps.loadPersonas()`. On failure it returns `errorResult("personas_unavailable", "… (" + loaderErrorCode + ")")`. On success it maps each `Persona` (in loader order) to a `Caller_Summary` and returns one text item holding the JSON array.
- **`haunt`** runs the Requirement 4 checks in order (input → LLM config → persona lookup → phone config → gateway), then sets `running`, calls `runHauntPipeline`, projects the `Run_Report` to a `Haunt_Summary`, updates the store, optionally saves, and returns the summary as a success result (even for inconclusive outcomes). All Tool_Errors are built by `errorResult`.
- **`getReport`** returns `deps.store.latest` as JSON when present; otherwise reads the `Runs_File` and returns it when it parses to an object with `schemaVersion === 1`; otherwise returns `no_report`.

### Pipeline interface (`pipeline.ts`)

```ts
export type PipelineResult =
  | { readonly ok: true; readonly report: RunReport; readonly ledgerMeasured: boolean }
  | { readonly ok: false; readonly code: string; readonly message: string };

export async function runHauntPipeline(args: {
  readonly persona: Persona;
  readonly phoneConfig: PhoneConfig;
  readonly gateway: Gateway;
  readonly llm: LlmClient;
  readonly target: RunTarget;
  readonly ledgerUrl: string | null;
  readonly fetch: typeof fetch;
}): Promise<PipelineResult>;
```

The body is the CLI's sequence: read the ledger before the visit when `ledgerUrl` is set (fail `ledger_unreadable` on any read problem), `runVisit`, read the ledger after and diff by debit `id` into a `LedgerSnapshot`, `collectEvidence`, `draftReport` (fail with the drafter's code on error), `applyGuard`, `buildReport`. `readLedger` and `runTarget` are copied from `cli.ts` (origin + path only, `mode` from the query when `broken`/`fixed`). No verdict is computed here; every count, haunting, whisper and `Ending` comes from `buildReport`.

### Entry file (`index.ts`)

```ts
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";

function readDotEnv(): Record<string, string | undefined> {
  try {
    const path = new URL("../../../.env", import.meta.url); // repo root from dist/index.js
    return parseEnv(readFileSync(path, "utf8"));
  } catch {
    return {}; // missing or unreadable: silently ignored, nothing written to stdout
  }
}
```

`.env` is resolved from the module location, not `process.cwd()`, because an MCP client may launch the server from any directory. `overlayEnv(process.env, readDotEnv())` gives `process.env` priority. Diagnostics (a single "listening on stdio" style line) go to stderr as fixed text; stdout carries only MCP JSON-RPC.

## Data Models

### Caller_Summary (`list_callers` entry)

Built from a `Persona` and the `PhoneConfig` that `personaPhoneConfig(persona, { seed: 1, serviceCode: "*919#" })` returns. It carries no `goal.facts`, so the synthetic PIN appears only inside a `Run_Report`.

```ts
interface CallerSummary {
  id: string;
  name: string;
  role: string;
  phoneNumber: string;              // synthetic range only
  languages: readonly string[];     // persona.voice.languages
  network: string;                  // persona.body.network label
  evidenceKinds: readonly string[]; // persona.lens.evidenceKinds
  menuDepthTolerance: number;       // persona.lens.menuDepthTolerance
  redialOn: readonly string[];      // persona.behaviour.redialOn
  maxRedials: number;               // persona.behaviour.maxRedials
  goalId: string;                   // persona.goal.id
  goalInstruction: string;          // persona.goal.instruction
  phoneConfig: {                    // from personaPhoneConfig(persona, {seed:1, serviceCode:"*919#"})
    network: PhoneConfig["network"];
    human: PhoneConfig["human"];
    protocol: PhoneConfig["protocol"] | undefined;
  };
}
```

### Haunt_Summary (`haunt` success result)

A projection of the `Run_Report`, serialized as JSON with two-space indentation.

```ts
interface HauntSummary {
  personaId: string;                // report.persona.id
  target: RunTarget;                // report.target
  outcome: string;                  // report.outcome
  goalReached: boolean;             // report.goalReached
  hauntings: number;                // report.hauntings
  whispers: number;                 // report.whispers
  ending: Ending;                   // report.ending (tombstone | exorcised | inconclusive)
  ledgerMeasured: boolean;          // true iff a ledger URL was read
  saved: "not_requested" | "saved" | "failed";
  hauntingDetails: {                // one per haunting verdict, in verdict order
    kind: string | null;            // complaint.kind (Claimed_Kind)
    text: string;                   // complaint.text
    evidence: { id: string; kind: string; summary: string }[];
    receipt: string;                // formatBugReceiptMarkdown(haunting, report.trace)
  }[];
  whisperDetails: {                 // one per whisper verdict, in verdict order
    kind: string | null;           // complaint.kind
    text: string;                  // complaint.text
    reason: string;                // whisper.reason
  }[];
}
```

### Runs_File

`temp/runs/latest.json`, resolved against the server's working directory. It holds exactly the `Run_Report` JSON (two-space indent, trailing newline). `get_report` accepts it only when it parses to an object whose `schemaVersion` is `1`.

### Tool_Error

A `CallToolResult` with `isError: true` and one text item `"{code}: {message}"`, plus `" ({field})"` when a field is named. Codes used: `personas_unavailable`, `invalid_input`, `unknown_caller`, `missing_llm_env`/`invalid_llm_env` (from `llmConfigFromEnv`), the `validatePhoneConfig` error code, the gateway `invalid_url`, `ledger_unreadable`, the `runVisit`/`draftReport` error codes, `haunt_busy`, `no_report` and `internal_error`.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

This feature is an orchestration/glue layer over already-tested packages, the MCP SDK and I/O, so property-based testing (fast-check) is not appropriate and is out of scope for this spec (Requirement 11.9). The statements below are nonetheless genuine invariants; each is pinned by a single **example-based or parameterized unit test** against the in-process haunted bank and a scripted stub LLM, not by a fast-check generator.

### Property 1: list_callers projects every persona and hides facts

For every `Persona` the loader returns, `list_callers` emits exactly one `Caller_Summary`, in loader order, carrying the Requirement 3.2 fields and no `goal.facts` field anywhere in the output.

**Validates: Requirements 3.1, 3.2, 3.3**

### Property 2: a failing pre-request check sends no request

For any `haunt` input that fails one of the Requirement 4 checks (invalid input, LLM-config error, unknown caller, invalid phone config, rejected gateway URL), the server sends zero USSD, ledger and LLM requests and returns the matching Tool_Error.

**Validates: Requirements 4.2, 4.3, 4.4, 4.5, 4.6, 4.7**

### Property 3: haunt computes no verdict of its own (CLI parity)

For the deterministic broken-mode and fixed-mode runs (fixed persona, seed and service code against the in-process bank with a scripted stub LLM), every count, haunting, whisper and `Ending` in the `Haunt_Summary` equals the value `buildReport` placed in the `Run_Report`; broken mode yields at least one haunting with a non-empty receipt and a `tombstone` ending, fixed mode yields zero hauntings and an `exorcised` ending.

**Validates: Requirements 5.1, 5.7, 6.2, 6.3, 6.5**

### Property 4: get_report round-trips the cached report

After a successful `haunt` in the same process, `get_report` returns a `Run_Report` deep-equal to the one the `haunt` built; when the cache is empty it returns the `Run_Report` parsed from the `Runs_File` when that file is a JSON object with `schemaVersion` 1, and otherwise returns `no_report`.

**Validates: Requirements 7.1, 8.1, 8.2, 8.3, 8.4**

### Property 5: no tool output leaks a secret or private URL part

For every `Run_Report` the example runs produce, no `Haunt_Summary` or `Run_Report` text item and no stderr line contains the API key, the LLM base URL, the LLM model name, a request header, the full callback URL or the ledger URL (including the callback URL's query string).

**Validates: Requirements 9.2, 9.3**

## Error Handling

- **Pre-request checks (Requirement 4.7).** `haunt` runs the checks in this fixed order and returns the first failure, sending no request beforehand: (1) `invalid_input` for a `seed` outside 0–4294967295 or a non-`http`/`https` `ledgerUrl`, naming the field; (2) the `llmConfigFromEnv` error (`missing_llm_env`/`invalid_llm_env`) with its code, message and field; (3) `unknown_caller` whose message lists the available persona ids; (4) the `validatePhoneConfig` error with its code, message and field; (5) the gateway `invalid_url` with its code and message.
- **Busy (Requirement 4.8).** A second concurrent `haunt` returns `haunt_busy` and leaves the running call and the store unchanged. The guard flag is set only after all Requirement 4 checks pass and cleared in a `finally`.
- **Ledger (Requirement 5.4).** `readLedger` returns `null` on reject, timeout, a status outside 200–299, or a body without a `debits` list of `Ledger_Debit`s. A null read before or after the visit makes `haunt` return `ledger_unreadable`. The ledger URL never appears in the error.
- **Pipeline (Requirement 5.5).** A `runVisit` or `draftReport` error returns a Tool_Error with that error's code and leaves the store unchanged. An inconclusive visit outcome (`decision_failed`, `llm_error`, `phone_rejected`) is **not** an error: when the drafter still succeeds, the server returns the `Haunt_Summary` with `isError` false and caches it (Requirement 6.7).
- **Persistence (Requirement 7.3, 7.4).** A failed `Runs_File` write keeps the report cached and sets `saved: "failed"`; a skipped save (`save: false`) sets `saved: "not_requested"`; a successful write sets `saved: "saved"`.
- **Unexpected throws (Requirement 2.4).** The tool wrapper catches any throw and returns `internal_error`; the server keeps serving later calls.
- **Output hygiene (Requirement 9).** Every Tool_Error message is fixed text plus an error code and optional field name. No handler interpolates a URL, header or credential into a result or stderr line.

## Testing Strategy

All tests run offline and deterministically under `pnpm test` (Vitest), with no network, no real LLM, no socket and no `process.env` access (Requirement 11.1). The suite follows the CLI's end-to-end test (`apps/cli/src/cli.test.ts`): one injected `fetch` routes USSD and ledger requests to the Haunted_Bank's Hono app in process (`createApp({ defaultMode, production: false, bank: DEFAULT_BANK_CONFIG, now, sleep })` from `@ghost-callers/haunted-bank`, a devDependency) and LLM requests to a scripted stub that answers keypress turns with JSON and the report turn with complaints citing the measured evidence ids. The clock is injected, seeds are fixed (seed 2 keeps Mama Ngozi's line up so the goal is reached in both modes), and the file writer/reader are in-memory maps.

**Property-based testing is not used** (Requirement 11.9): this is orchestration and I/O over already-tested packages, so there is no pure function with a large input space to quantify over. There are no fast-check tasks. The handler tests are example-based and parameterized; each listed Correctness Property is pinned by one such test.

Unit / integration tests (handler level, calling `listCallers`/`haunt`/`getReport` directly with a test `ServerDeps`):

- **list_callers** returns one `Caller_Summary` per shipped persona in loader order with the Requirement 3.2 fields and no `facts` (Property 1; Requirement 11.2).
- **haunt broken mode + ledger** returns ≥1 `hauntingDetails` with a non-empty `receipt` and a `tombstone` ending; **haunt fixed mode** returns 0 hauntings and an `exorcised` ending (Property 3; Requirement 11.3).
- **haunt Tool_Errors**: a parameterized table covers `invalid_input` (bad seed, non-http `ledgerUrl`), `unknown_caller` (message lists persona ids), a missing LLM variable, `ledger_unreadable` (non-2xx and malformed body), and `haunt_busy` (a gated stub LLM holds the first call open while a second is issued); a counting `fetch` asserts a failing check sends zero requests (Property 2; Requirement 11.4).
- **get_report**: `no_report` before any haunt; after a haunt, a `Run_Report` deep-equal to the cached one; a fallback read of the `Runs_File` when the store is empty and the file is valid; `no_report` when the file is missing or not `schemaVersion` 1 (Property 4; Requirement 11.5).
- **save**: `save: true` writes the `Runs_File` with two-space indent and a trailing newline; a throwing writer yields `saved: "failed"` with the report still cached (Requirement 11.6).
- **secrets**: across the above runs, no Tool_Result text contains the stub API key, LLM base URL, model name, or the callback URL's query (Property 5; Requirement 11.7).
- **internal_error**: a dependency forced to throw yields the `internal_error` Tool_Error and a later call still succeeds (Requirement 2.4).

Transport test (the single in-memory check the requirements call for; Requirement 11.8):

- Connect an SDK `Client` to the `McpServer` over an `InMemoryTransport.createLinkedPair()` and assert `tools/list` returns exactly `list_callers`, `haunt` and `get_report`, each with a non-empty description and an input schema.

Out of scope (Requirement 11.9): property-based tests, and manifest / `package.json` / `tsconfig` meta-tests. The `.kiro/settings/mcp.json` registration (Requirement 10) is verified by review, not by a test.
