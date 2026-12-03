# Implementation Plan: MCP Server

## Overview

Build `@ghost-callers/mcp-server` (`apps/mcp-server`) in TypeScript (ESM, `NodeNext`, `.js` import extensions, `import type` for type-only symbols, `noUncheckedIndexedAccess` narrowed without `!`). The order is: scaffold the package and its two new catalog dependencies, then the shared result and store helpers, then `list_callers` and `get_report`, then the `haunt` pipeline and summary, then the tool registration, stdio entry file and Kiro settings, and last the offline handler tests and the final checks.

The server repeats the CLI's composition from `apps/cli/src/cli.ts` (ledger read, `runVisit`, ledger read, `collectEvidence`, `draftReport`, `applyGuard`, `buildReport`) and imports nothing from `apps/cli`. Only `src/index.ts` reads `process.env`, `process.cwd()`, the `.env` file, stdin and stdout. Every other module gets its inputs through `ServerDeps`.

Tests are offline, deterministic, example-based handler tests plus one in-memory transport check. There are no fast-check property tests and no manifest, `package.json` or `tsconfig` meta-tests (Requirement 11.9). Run commands from the repo root in PowerShell, never in watch mode.

## Tasks

- [ ] 1. Scaffold `apps/mcp-server` and the shared helpers
  - Suggested commit: `feat(mcp-server): scaffold the MCP server app`
  - [ ] 1.1 Add the catalog entries, the package, the tsconfigs and the `temp/` ignore
    - Add the dependencies to the catalog first: put `"@modelcontextprotocol/sdk": ^1.32.2` and `zod: ^4.6.7` in the `catalog:` block of `pnpm-workspace.yaml` under a `# apps/mcp-server` comment
    - Create `apps/mcp-server/package.json` with name `@ghost-callers/mcp-server`, `"version": "0.0.0"`, `"private": true`, `"license": "MIT"` and `"type": "module"`. Give it `exports["."]` with conditions in this order: `@ghost-callers/source` → `./src/index.ts`, `types` → `./dist/index.d.ts`, `default` → `./dist/index.js`. Scripts are `"typecheck": "tsc --noEmit"` and `"build": "tsc -p tsconfig.build.json"`
    - `dependencies`: `@modelcontextprotocol/sdk` and `zod` as `"catalog:"`, plus `@ghost-callers/protocol`, `@ghost-callers/phone`, `@ghost-callers/callers`, `@ghost-callers/evidence`, `@ghost-callers/guard` and `@ghost-callers/report` as `"workspace:*"`. `devDependencies`: only `"@ghost-callers/haunted-bank": "workspace:*"`. Don't re-add `typescript`, `vitest` or `@types/node`, which are root devDependencies
    - Copy `tsconfig.json` and `tsconfig.build.json` from `apps/cli`. `tsconfig.json` extends `../../tsconfig.base.json` with `include: ["src"]` and `noEmit: true`. `tsconfig.build.json` extends `./tsconfig.json` with `noEmit: false`, `rootDir: "src"`, `outDir: "dist"`, `exclude: ["src/**/*.test.ts", "src/testing/**"]` and `customConditions: []`
    - Add a placeholder `src/index.ts` containing `export {};`
    - In `.gitignore`, add a `# Saved MCP runs (local only)` comment and a `temp/` line above the `# Keep .kiro/ tracked` comment, so `!.kiro/` stays the last line
    - Run `pnpm install`, then run `pnpm why zod` and confirm exactly one `zod` version resolves in the workspace (the SDK and the server must share one zod instance)
    - _Requirements: 1.1, 1.2, 1.4, 7.5_
  - [ ] 1.2 Write `src/deps.ts` and `src/result.ts`
    - `deps.ts`: `ReportStore` (`running: boolean`, `latest: RunReport | null`), `createReportStore()` returning `{ running: false, latest: null }`, and the `ServerDeps` interface from the design: `env`, `fetch`, `now`, `loadPersonas` (typed as `@ghost-callers/callers/personas`'s `loadPersonas`), `writeFile(path, data)`, `readFile(path)` and `store`. Also export `RUNS_FILE = "temp/runs/latest.json"` as a relative path; the entry file resolves it against the working directory
    - `result.ts`: `textResult(text)` returns one text content item with `isError` false. `jsonResult(value)` is `textResult(JSON.stringify(value, null, 2))`. `errorResult(code, message, field?)` returns `isError: true` with the one text item `{code}: {message}`, plus ` ({field})` when a field is given. Also export a `fromErrorValue(error)` helper that forwards an `ErrorValue`'s code, message and field
    - Import only package root or subpath entries and `@modelcontextprotocol/sdk/types.js` types. Don't use `process` or `node:*`
    - _Requirements: 1.3, 1.5, 2.4, 9.2_

- [ ] 2. `list_callers`, `get_report` and report persistence
  - Suggested commit: `feat(mcp-server): add list_callers and get_report handlers`
  - [ ] 2.1 Implement `listCallers(deps)` in `src/handlers.ts`
    - Call `deps.loadPersonas()`. On error, return `errorResult("personas_unavailable", …)` with the loader's error code in the message and no file path
    - Map each Persona, in loader order, to the design's `CallerSummary`: `id`, `name`, `role`, `phoneNumber`, `languages`, `network`, `evidenceKinds`, `menuDepthTolerance`, `redialOn`, `maxRedials`, `goalId`, `goalInstruction`, and `phoneConfig` holding `network`, `human` and `protocol` from `personaPhoneConfig(persona, { seed: 1, serviceCode: "*919#" })`
    - Build each summary field by field so `goal.facts` (and its synthetic PIN) is never copied. Return the array with `jsonResult`
    - _Requirements: 3.1, 3.2, 3.3, 3.4_
  - [ ] 2.2 Implement `getReport(deps)` and `saveReport` in `src/handlers.ts`
    - `getReport`: when `deps.store.latest` is set, return it with `jsonResult`. Otherwise `await deps.readFile(RUNS_FILE)` inside a try, `JSON.parse` it, and return it when the result is a non-array object whose `schemaVersion` is `1`. In every other case (no file, read error, parse error, wrong shape) return `errorResult("no_report", "No haunt has produced a report yet. Call haunt first.")`
    - `saveReport(report, deps)`: write `JSON.stringify(report, null, 2) + "\n"` to `RUNS_FILE` through `deps.writeFile`. Return `"saved"` on success and `"failed"` when the writer throws. Never rethrow and never include the error text in a result
    - _Requirements: 7.2, 7.3, 7.4, 8.1, 8.2, 8.3, 8.4_

- [ ] 3. `haunt` input checks, pipeline and summary
  - Suggested commit: `feat(mcp-server): add the haunt tool over the shared pipeline`
  - [ ] 3.1 Write `src/pipeline.ts`
    - Export `GATEWAY_TIMEOUT_MS = 30000`
    - Copy `readLedger` and `runTarget` from `apps/cli/src/cli.ts` with the same behaviour. `readLedger` takes a `fetch`, sends a GET with `AbortSignal.timeout(GATEWAY_TIMEOUT_MS)`, and returns `null` on a rejected request, a timeout, a status outside 200 to 299, or a body without a `debits` list of Ledger_Debits. `runTarget` keeps the origin and path only (no userinfo, query or fragment) and sets `mode` from the `mode` query value when it is `broken` or `fixed`, otherwise null
    - `runHauntPipeline(args)` follows the design's signature. If a ledger URL is set, read the ledger first (on `null` return `ledger_unreadable`). Then call `runVisit(persona, phoneConfig, …)` with the gateway and LLM client; on a visit error return its code. Read the ledger again (on `null` return `ledger_unreadable`) and build a `LedgerSnapshot` of the debits whose `id` is not in the first read. Then call `collectEvidence(trace, persona, snapshot)`, then `draftReport` with the evidence (on a drafter error return its code), then `applyGuard(draft.complaints, evidence)`, then `buildReport`
    - Return `{ ok: true, report, ledgerMeasured }`. The pipeline computes no verdicts, counts or Ending, and puts no URL in an error message
    - _Requirements: 5.1, 5.3, 5.4, 5.5, 5.6, 5.7, 9.3, 9.4_
  - [ ] 3.2 Add `buildHauntSummary(report, { ledgerMeasured, saved })` to `src/result.ts`
    - Take `personaId`, `target`, `outcome`, `goalReached`, `hauntings`, `whispers` and `ending` from the Run_Report, then add `ledgerMeasured` and `saved`
    - Add one `hauntingDetails` entry per haunting verdict, in verdict order: `kind` (Claimed_Kind), `text`, `evidence` (`id`, `kind` and `summary` for each attached item) and `receipt` = `formatBugReceiptMarkdown(haunting, report.trace)`. Add one `whisperDetails` entry per whisper verdict, in verdict order: `kind`, `text` and `reason`
    - Copy `ending` unchanged, so the tombstone Epitaph, the `LINE EXORCISED · 0 HAUNTINGS` stamp and rest line, or the inconclusive line come straight from `buildReport`
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 7.3_
  - [ ] 3.3 Implement `haunt(input, deps)` in `src/handlers.ts`
    - Apply the defaults `seed = 1`, `serviceCode = "*919#"` and `save = false`, then run the checks in this order and return the first failure. (1) `invalid_input` with field `seed` when the seed is not an integer from 0 to 4294967295, or with field `ledgerUrl` when the ledger URL is given but is not an absolute `http:` or `https:` URL. (2) `llmConfigFromEnv(deps.env)`; on error, forward its code, message and field. (3) `deps.loadPersonas()` (`personas_unavailable` on a loader error), then look up the caller: `unknown_caller`, whose message lists the available Persona ids, when none matches. (4) `validatePhoneConfig(personaPhoneConfig(persona, { seed, serviceCode }))`; on error, forward its code, message and field. (5) `createGatewayAdapter({ url, fetch: deps.fetch, now: deps.now, timeoutMs: GATEWAY_TIMEOUT_MS })`; on error, forward its code and message
    - None of these checks sends a USSD, ledger or LLM request
    - After the checks pass, test `deps.store.running` and set it in the same synchronous block, with no `await` in between. If a haunt is already running, return `haunt_busy` and change nothing. Clear the flag in a `finally`
    - Create the LLM client with `createOpenAiCompatibleClient(config, { fetch: deps.fetch })` and call `runHauntPipeline` with `runTarget(url, serviceCode)`. On a pipeline error, return a Tool_Error with its code and leave `store.latest` unchanged
    - On success, set `store.latest = report`. When `save` is true, call `saveReport`; otherwise `saved` is `not_requested`. Return `jsonResult(buildHauntSummary(…))` with `isError` false, including for inconclusive outcomes
    - Never put the API key, base URL, model name, headers, the full callback URL or the ledger URL in a result
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 5.1, 5.2, 5.5, 6.7, 7.1, 7.3, 7.4, 9.1, 9.3_
  - [ ] 3.4 Checkpoint: typecheck the handlers
    - Run `pnpm --filter @ghost-callers/mcp-server typecheck` and fix any errors. Ask the user if questions arise.

- [ ] 4. Tool registration, stdio entry file and Kiro settings
  - Suggested commit: `feat(mcp-server): serve the tools over stdio and register ghost_callers`
  - [ ] 4.1 Write `src/env.ts` and `src/tools.ts`
    - `env.ts`: a pure `overlayEnv(processEnv, dotEnv)` with the same rules as `apps/cli/src/args.ts`. It starts from the process values and fills in only the names the process environment leaves undefined; a defined process value, even `""`, always wins. It reads no file and no `process`
    - `tools.ts`: `createGhostCallersServer(deps)` returns a new `McpServer` (from `@modelcontextprotocol/sdk/server/mcp.js`) named `ghost_callers`, with three tools registered through `registerTool`. Each tool has a non-empty description. `list_callers` and `get_report` take an empty zod raw shape, and `haunt` takes the design's `hauntInputShape` (`import { z } from "zod"`)
    - Wrap each handler in a try/catch that returns `errorResult("internal_error", "The tool failed unexpectedly.")` on a throw, so the server keeps serving later calls
    - Tool names stay `list_callers`, `haunt` and `get_report`, all matching `^[a-zA-Z][a-zA-Z0-9_]*$` and under 64 characters with the `ghost_callers` prefix and one separator
    - _Requirements: 2.1, 2.2, 2.4, 4.1, 9.1_
  - [ ] 4.2 Write the Entry_File `src/index.ts`
    - Define `readDotEnv()` in this file, so the `.env` read stays in the Entry_File. It runs `parseEnv(readFileSync(new URL("../../../.env", import.meta.url), "utf8"))` from `node:util` and `node:fs` (the repo-root `.env`, resolved from `dist/index.js`), returns `{}` on any error, and never prints a value
    - Build `ServerDeps`. `env` is `overlayEnv(process.env, readDotEnv())`. `fetch` is `globalThis.fetch`, `now` is `() => performance.now()`, and `loadPersonas` is the real loader. `writeFile` and `readFile` resolve the path against `process.cwd()`, and `writeFile` runs `mkdir(dirname, { recursive: true })` before writing. `store` is `createReportStore()`
    - Call `createGhostCallersServer(deps)`, connect a `StdioServerTransport` (`@modelcontextprotocol/sdk/server/stdio.js`), and write one fixed-text line such as `ghost_callers MCP server ready on stdio` to stderr. Never write to stdout except through the transport, and never log env values, URLs or headers
    - On a startup failure, write a fixed-text line to stderr and set `process.exitCode = 1`
    - _Requirements: 1.5, 1.6, 2.3, 9.1, 9.2, 9.3_
  - [ ] 4.3 Create `.kiro/settings/mcp.json`
    - `{ "mcpServers": { "ghost_callers": { "command": "node", "args": ["apps/mcp-server/dist/index.js"], "autoApprove": ["list_callers", "get_report"] } } }`, with two-space indentation and a trailing newline
    - Don't add an `env` block, API key, base URL or any other secret. The server reads those from the environment or the repo-root `.env`
    - _Requirements: 10.1, 10.2, 10.3_

- [ ] 5. Offline handler tests, the transport check and final verification
  - Suggested commit: `test(mcp-server): cover the three tools offline`
  - [ ] 5.1 Write the test fixtures in `src/testing/fixtures.ts`
    - Follow `apps/cli/src/cli.test.ts`. A routed `fetch` sends `http://bank.test/…` USSD and `/__test/ledger` requests to the Haunted_Bank's in-process app, built with `createApp({ defaultMode, production: false, bank: DEFAULT_BANK_CONFIG, now, sleep })`. It sends `http://llm.test/…` requests to a scripted stub that answers keypress turns with JSON decisions and the report turn with complaints citing the measured evidence ids. Any other URL throws
    - Counting and gating wrappers: a request counter for the "no request sent" checks, and a gate that holds the first LLM response open so a second `haunt` can be issued while the first runs
    - Stub env with fake `LLM_ENV` base URL, model and key values, so the secret-leak checks can search result text for them. Use an injected clock, fixed seeds (seed 2 keeps Mama Ngozi's line up in both modes), an in-memory `Map` file writer and reader, a throwing writer variant, and a `makeDeps(overrides)` builder that returns a `ServerDeps` with a fresh store
    - Use only synthetic data: numbers from `+2348000000001` to `+2348000000099`, invented names such as `ADA OKAFOR`, and no `process.env`. Runtime source never imports this file
    - _Requirements: 9.5, 11.1_
  - [ ] 5.2 Write `src/list-callers.test.ts` and `src/get-report.test.ts`
    - `list_callers`: one Caller_Summary per shipped persona (`chidi`, `mama-ngozi`, `musa`) in loader order, with the Requirement 3.2 fields and the seed-1 `*919#` phone config values. The serialized text contains no `facts` key and no persona PIN. A failing loader gives `personas_unavailable` (Property 1)
    - `get_report`: returns `no_report` with the exact message before any haunt. Falls back to an in-memory Runs_File holding a `schemaVersion: 1` object. Returns `no_report` when the file is missing, isn't JSON, or has a different `schemaVersion` (Property 4)
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 8.2, 8.3, 11.2, 11.5_
  - [ ] 5.3 Write `src/haunt.test.ts`
    - Broken mode with `ledgerUrl` (`http://bank.test/ussd?mode=broken` plus the `/__test/ledger?mode=broken` ledger): at least one `hauntingDetails` entry with a non-empty `receipt`, a `tombstone` Ending, `ledgerMeasured` true, and counts, haunting and whisper details and Ending equal to the cached Run_Report's. Fixed mode: 0 hauntings and an `exorcised` Ending (Property 3)
    - A parameterized error table, with the request counter at 0 for each row: `invalid_input` for seed `-1`, seed `1.5` and an `ftp:` `ledgerUrl` (field named); a missing LLM variable (its code and field); `unknown_caller` whose message lists `chidi`, `mama-ngozi` and `musa` (Property 2)
    - `ledger_unreadable` for a non-2xx ledger and for a body without `debits`, with `store.latest` left unchanged
    - `haunt_busy` for a second call while the gated first call runs. The first call then completes and the store holds its report
    - `get_report` after a haunt returns a Run_Report deep-equal to the cached one. `save: true` writes `RUNS_FILE` as two-space JSON with a trailing newline and gives `saved: "saved"`. A throwing writer gives `saved: "failed"` with the report still cached. `save` omitted gives `not_requested`
    - Secrets: no Tool_Result text from any of these calls contains the stub API key, base URL or model name, or the callback URL's query string (Property 5)
    - _Requirements: 4.2, 4.3, 4.4, 4.7, 4.8, 5.4, 5.7, 6.3, 6.5, 7.1, 7.2, 7.3, 7.4, 8.4, 9.3, 11.3, 11.4, 11.5, 11.6, 11.7_
  - [ ] 5.4 Write `src/server.test.ts`
    - Link a `Client` (`@modelcontextprotocol/sdk/client/index.js`) to `createGhostCallersServer(makeDeps())` through `InMemoryTransport.createLinkedPair()` (`@modelcontextprotocol/sdk/inMemory.js`). Check that `listTools()` returns exactly `list_callers`, `haunt` and `get_report`, each with a non-empty description and an `inputSchema`, and each name matching `^[a-zA-Z][a-zA-Z0-9_]*$` and shorter than 64 characters with `ghost_callers` and one separator
    - `internal_error`: with a `loadPersonas` that throws, `callTool("list_callers")` returns the `internal_error: The tool failed unexpectedly.` Tool_Error, and a later `get_report` call on the same connection still answers
    - _Requirements: 2.1, 2.2, 2.4, 11.8_
  - [ ] 5.5 Final checkpoint: typecheck, test and build
    - Run `pnpm typecheck`, `pnpm test` and `pnpm build` from the repo root and make sure all three pass. Ask the user if questions arise.

## Notes

- The test sub-tasks in task 5 aren't marked optional because Requirement 11 makes these tests part of the scope. They are example-based handler tests. The design's Correctness Properties are each pinned by one of them, not by fast-check.
- The design's module table places `readDotEnv` in `env.ts`, but Requirement 1.5 and the design's entry-file snippet keep the `.env` read in `src/index.ts`. Task 4.2 follows the requirement, and `env.ts` holds only the pure `overlayEnv`.
- The `.env` path is resolved from `import.meta.url` (the repo root), as in the design, while the Runs_File is resolved against `process.cwd()`, as in Requirement 7.2.
- `pnpm build` must run before Kiro starts the server, because `.kiro/settings/mcp.json` points at `dist/`.
- Each task references specific requirements for traceability. The checkpoints in 3.4 and 5.5 catch type and test failures early.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2"] },
    { "id": 2, "tasks": ["2.1", "3.1"] },
    { "id": 3, "tasks": ["2.2", "3.2"] },
    { "id": 4, "tasks": ["3.3"] },
    { "id": 5, "tasks": ["3.4"] },
    { "id": 6, "tasks": ["4.1", "4.3"] },
    { "id": 7, "tasks": ["4.2", "5.1"] },
    { "id": 8, "tasks": ["5.2", "5.3", "5.4"] },
    { "id": 9, "tasks": ["5.5"] }
  ]
}
```
