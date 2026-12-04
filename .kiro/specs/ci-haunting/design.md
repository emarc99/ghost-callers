# Design Document

## Overview

`ci-haunting` adds one workflow file, `.github/workflows/haunt.yml`, and one small renderer script, `scripts/haunt-summary.mjs` (plus its test), that together let Ghost Callers haunt itself on every push to `main` and every code-touching pull request.

The workflow has two jobs that run in sequence:

- **`verify`** — secret-free: install, typecheck, build, test (including the PBT matrix drift check), offline eval re-scoring. Pure CI hygiene, no LLM, no network beyond the npm registry.
- **`live-haunt`** — needs `verify` to pass first. It installs Ollama, pulls `gemma3:1b`, starts the Haunted Bank on `127.0.0.1:3919`, and runs the real CLI (`apps/cli/dist/bin.js haunt`) as Mama Ngozi against `mode=broken` (must prove a haunting, exit 3) and `mode=fixed` (must exorcise, exit 0), retrying up to 3 times per mode on an inconclusive run (exit 1).

The only new runtime code is `scripts/haunt-summary.mjs`: a pure-ish renderer that turns one CLI `--out` report into Markdown for the GitHub step summary, reusing `formatBugReceiptMarkdown` from `@ghost-callers/report` (the same formatter `apps/cli` would use for a human-facing receipt). Everything else is YAML and shell, which is infrastructure, not application logic — see **Testing Strategy** for why that part gets no property tests.

## Architecture

```
push / pull_request (paths-ignore: docs/**, **.md)
        │
        ▼
┌───────────────────┐        needs            ┌─────────────────────────────────────────┐
│  verify            │ ───────────────────────▶│  live-haunt                               │
│  ubuntu-latest      │                         │  ubuntu-latest, timeout 45m               │
│  timeout 30m        │                         │                                           │
│                     │                         │  1. checkout, pnpm, node, install, build │
│  checkout           │                         │  2. install Ollama, start+poll :11434     │
│  pnpm 10.34.5       │                         │     pull gemma3:1b                        │
│  node 24            │                         │  3. start+poll Haunted Bank :3919         │
│  pnpm install       │                         │  4. Broken_Step: reset → Attempt loop     │
│    --frozen-lockfile│                         │     (exit 3 pass / 0 fail / 1 retry≤3 /   │
│  pnpm typecheck      │                        │      else fail) → haunt-summary.mjs each  │
│  pnpm build          │                        │  5. Fixed_Step: same shape, exit 0 pass   │
│  pnpm test            │                       │  6. on failure: dump last 200 log lines   │
│  pnpm eval:score      │                       │  7. always: stop bank + ollama processes  │
└───────────────────┘                         └─────────────────────────────────────────┘
```

Both jobs read `permissions: contents: read` from the workflow level, and the workflow never references the `secrets` context — `GHOST_LLM_API_KEY` is simply never set, so `createOpenAiCompatibleClient` sends no `Authorization` header and Ollama's OpenAI-compatible endpoint doesn't need one.

### Why a separate summary script instead of inline `jq`/awk in the YAML

`formatBugReceiptMarkdown` already exists, is already tested (`packages/report/src/receipt.test.ts`), already masks the PIN, and already matches the exact Markdown a human reviewer would paste into an issue. Reimplementing that formatting in shell would duplicate logic and risk a second, divergent PIN-masking path — a real security concern per `security.md`. A thin Node script that calls the same function keeps there being exactly one place that turns a haunting into text.

## Components and Interfaces

### 1. `.github/workflows/haunt.yml`

Top-level shape (triggers, permissions, concurrency, the `Model_Variable`):

```yaml
name: Haunt
on:
  push:
    branches: [main]
    paths-ignore: ["docs/**", "**.md"]
  pull_request:
    branches: [main]
    types: [opened, synchronize, reopened]
    paths-ignore: ["docs/**", "**.md"]
permissions:
  contents: read
concurrency:
  group: haunt-${{ github.ref }}
  cancel-in-progress: true
env:
  GHOST_LLM_MODEL: gemma3:1b
jobs:
  verify:
    runs-on: ubuntu-latest
    timeout-minutes: 30
    steps: [...]
  live-haunt:
    needs: verify
    runs-on: ubuntu-latest
    timeout-minutes: 45
    env:
      GHOST_LLM_BASE_URL: http://127.0.0.1:11434/v1
      GHOST_LLM_TIMEOUT_MS: "180000"
    steps: [...]
```

`GHOST_LLM_MODEL` at workflow `env` is visible to every job's steps as a process environment variable, so both the `ollama pull "$GHOST_LLM_MODEL"` step and the CLI invocations read the same value with no duplication (Requirement 4.4). `GHOST_LLM_BASE_URL` and `GHOST_LLM_TIMEOUT_MS` are set at `live-haunt`'s job level since only that job's steps use them; this still satisfies "for every Attempt" because every Attempt is a step inside that job.

**`verify` steps, in the required order:**

```yaml
- uses: actions/checkout@v4
- uses: pnpm/action-setup@v4
  with: { version: 10.34.5 }
- uses: actions/setup-node@v4
  with: { node-version: "24", cache: pnpm }
- run: pnpm install --frozen-lockfile
- run: pnpm typecheck
- run: pnpm build
- run: pnpm test
- run: pnpm eval:score
```

No step sets `continue-on-error`, so GitHub Actions' default behavior — a failed step fails the job and skips the remaining steps — already satisfies Requirement 3.4 with no extra code. `pnpm test` runs with no path filter, so `apps/haunted-bank/src/matrix.test.ts` compares the live PBT matrix against the committed `apps/haunted-bank/results/pbt-broken-mode.json` (Requirement 3.5). `pnpm eval:score` runs after `pnpm build` (it imports `@ghost-callers/haunted-bank/engine`'s **built** `dist` output, because `eval/score.mjs` is plain Node with no `@ghost-callers/source` condition). No `GHOST_LLM_*` variable is set anywhere in this job, so both `pnpm test` and `pnpm eval:score` run offline (Requirement 3.7).

**`live-haunt` steps**, after checkout/pnpm/node/install/build (same four setup steps as `verify`, repeated because build output in `dist/` is not shared between jobs):

1. **Install + start + pull Ollama**
2. **Start + poll the Haunted Bank**
3. **Broken_Step**: reset ledger, Attempt loop (≤3 tries), call the summary script after every Attempt
4. **Fixed_Step**: same shape, only after Broken_Step passed
5. **On failure**: dump the last 200 lines of both logs
6. **Always**: stop both background processes

Steps 1–2 in shell:

```bash
# --- Ollama ---
curl -fsSL https://ollama.com/install.sh | sh

is_ready() { curl -fsS -o /dev/null "http://127.0.0.1:11434/api/tags"; }

if ! is_ready; then
  nohup ollama serve > "$RUNNER_TEMP/ollama.log" 2>&1 &
  echo $! > "$RUNNER_TEMP/ollama.pid"
fi

ready=false
for _ in $(seq 1 60); do
  if is_ready; then ready=true; break; fi
  sleep 1
done
if [ "$ready" != true ]; then
  echo "::error::Ollama_Server did not answer on 127.0.0.1:11434 within 60s" >&2
  exit 1
fi

ollama pull "$GHOST_LLM_MODEL"
```

`is_ready` is checked once before deciding whether to start `ollama serve` at all (Requirement 4.5's "no server answers" condition), then the same check drives the up-to-60-second poll that also covers the case a server was already running (the loop exits on the very first iteration). The PID file lets the teardown step find and stop exactly the process this job started, never an unrelated one.

Bank start and poll follow the same shape, polling `GET http://127.0.0.1:3919/__test/ledger?mode=broken` (confirmed against `apps/haunted-bank/src/server/app.ts`: this route exists whenever `NODE_ENV !== "production"` and returns 200 with the mode's ledger snapshot):

```bash
PORT=3919 NODE_ENV=test nohup pnpm --filter @ghost-callers/haunted-bank start \
  > "$RUNNER_TEMP/bank.log" 2>&1 &
echo $! > "$RUNNER_TEMP/bank.pid"

ready=false
for _ in $(seq 1 30); do
  if curl -fsS -o /dev/null "http://127.0.0.1:3919/__test/ledger?mode=broken"; then
    ready=true
    break
  fi
  sleep 1
done
if [ "$ready" != true ]; then
  echo "::error::Haunted_Bank did not answer on 127.0.0.1:3919 within 30s" >&2
  exit 1
fi
```

**The Attempt + retry loop** (Broken_Step shown; Fixed_Step is the same shape with `mode=fixed`, the pass code swapped to `0`, and the fail-fast code swapped to `3`):

```bash
curl -fsS -X POST -o /tmp/reset.json -w '%{http_code}' "http://127.0.0.1:3919/__test/reset" > /tmp/reset_code.txt
[ "$(cat /tmp/reset_code.txt)" = "200" ] && grep -q '"reset":true' /tmp/reset.json || {
  echo "::error::ledger reset failed before the broken Attempt" >&2
  exit 1
}

attempt=1
while :; do
  report="$RUNNER_TEMP/report-broken-$attempt.json"
  code=0
  node apps/cli/dist/bin.js haunt "http://127.0.0.1:3919/ussd?mode=broken" \
    --caller mama-ngozi --seed 2 \
    --ledger-url "http://127.0.0.1:3919/__test/ledger?mode=broken" \
    --fail-on-haunting --out "$report" || code=$?

  node scripts/haunt-summary.mjs --report "$report" --mode broken --exit-code "$code" || true

  case "$code" in
    3) break ;;                                   # proven haunting: Broken_Step passes
    0) echo "::error::no proven haunting on the broken bank" >&2; exit 1 ;;
    1)
      if [ "$attempt" -ge 3 ]; then
        echo "::error::broken run stayed inconclusive after 3 attempts" >&2
        exit 1
      fi
      attempt=$((attempt + 1))
      ;;
    *) echo "::error::unexpected Haunt_CLI exit code $code on the broken bank" >&2; exit 1 ;;
  esac
done
```

Four things make this shell safe under GitHub Actions' default `bash -eo pipefail` step shell:

- `node ... || code=$?` captures the exit code through the `||` branch, so the compound command's own exit status is 0 and `-e` never aborts the step on a non-zero Attempt — the standard idiom, no `set +e`/`set -e` toggling needed.
- `node scripts/haunt-summary.mjs ... || true` means a summary-script problem can never abort the step (Requirement 8.2), even though the script is designed to always exit 0 itself (belt and suspenders).
- The `case` statement is the single place that maps a code to pass / fail-fast / retry / fail-fast-on-anything-else, mirroring Requirements 6.3–6.7 (and 7.3–7.7 for the fixed mode) one branch at a time.
- Report file names include the attempt number and live under `$RUNNER_TEMP`, so a retried Attempt never overwrites a prior one and never collides with a file that existed before the job started.

**Diagnostics and teardown** (Requirement 12):

```yaml
- name: Dump logs
  if: failure()
  run: |
    for f in ollama bank; do
      if [ -f "$RUNNER_TEMP/$f.log" ]; then
        echo "### $f.log (last 200 lines)"
        tail -n 200 "$RUNNER_TEMP/$f.log"
      fi
    done

- name: Stop background services
  if: always()
  run: |
    for f in ollama bank; do
      pid_file="$RUNNER_TEMP/$f.pid"
      if [ -f "$pid_file" ] && kill -0 "$(cat "$pid_file")" 2>/dev/null; then
        kill "$(cat "$pid_file")"
      fi
    done
```

### 2. `scripts/haunt-summary.mjs`

Plain ESM script, same shape and conventions as `eval/score.mjs`: exported pure-ish functions for testing, an `isMain(import.meta.url)` guard, `process.exitCode` set at the very end. No shebang dependency beyond Node; no new runtime dependency besides `@ghost-callers/report`.

```js
// scripts/haunt-summary.mjs
import { readFile, appendFile } from "node:fs/promises";
import { formatBugReceiptMarkdown } from "@ghost-callers/report";
import { isMain } from "../eval/util.mjs"; // or a local copy; see note below

/** @typedef {{ mode: string | undefined, exitCode: string | undefined, reportPath: string | undefined }} RawArgs */

/** Lenient: unknown flags are ignored, a missing value is left undefined. Never throws. */
export function parseArgs(argv) { /* --report / --mode / --exit-code, pairwise */ }

export function normalizeMode(raw) {
  return raw === "broken" || raw === "fixed" ? raw : "unknown";
}

export function normalizeExitCode(raw) {
  return raw !== undefined && /^\d+$/.test(raw) ? raw : "unknown";
}

/** Reads and loosely validates one Run_Report. Never throws. */
export async function readRunReport(path) {
  let text;
  try {
    text = await readFile(path, "utf8");
  } catch {
    return { status: "no_report" };
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { status: "unreadable" };
  }
  const ok =
    typeof parsed === "object" && parsed !== null &&
    typeof parsed.outcome === "string" &&
    Array.isArray(parsed.verdicts) &&
    typeof parsed.trace === "object" && parsed.trace !== null;
  return ok ? { status: "ok", report: parsed } : { status: "unreadable" };
}

/** Pure renderer: report-read result + the (already normalized) mode/exitCode strings -> Markdown text. Never throws. */
export function renderSummaryMarkdown(read, mode, exitCode) { /* see body below */ }

export async function writeStepSummary(env, text, writeStdout, writeStderr) { /* GITHUB_STEP_SUMMARY or stdout */ }

export async function runHauntSummary(argv, env, deps) { /* wires the above, always resolves 0 */ }

if (isMain(import.meta.url)) {
  await runHauntSummary(process.argv.slice(2), process.env, { ... });
  process.exitCode = 0;
}
```

`renderSummaryMarkdown`'s body, spelled out because it carries every acceptance criterion in Requirements 9–10:

```js
export function renderSummaryMarkdown(read, mode, exitCode) {
  const lines = [`Mode: ${mode}`];
  if (read.status === "no_report") {
    lines.push("Outcome: no report", `Exit code: ${exitCode}`, "", "Ghost Callers wrote no report for this attempt.");
    return lines.join("\n") + "\n";
  }
  if (read.status === "unreadable") {
    lines.push("Outcome: unreadable report", `Exit code: ${exitCode}`, "", "The report could not be read.");
    return lines.join("\n") + "\n";
  }
  const report = read.report;
  lines.push(`Outcome: ${report.outcome}`, `Exit code: ${exitCode}`, "");
  const hauntings = report.verdicts.filter((v) => v && v.verdict === "haunting");
  if (hauntings.length === 0) {
    lines.push("No proven hauntings.");
  } else {
    hauntings.forEach((haunting, i) => {
      try {
        lines.push(formatBugReceiptMarkdown(haunting, report.trace));
      } catch {
        lines.push(`Bug receipt unavailable for haunting ${i + 1}`);
      }
    });
  }
  return lines.join("\n") + "\n";
}
```

This is the entire surface Requirement 9.9 ("write only the header, the Bug_Receipts and the status lines... with no other Run_Report field") constrains: the function never reads `report.persona`, `report.phoneConfig`, `report.ledgerDebits`, `report.draft` or `report.evidence` — only `report.outcome`, `report.verdicts` (filtered to `haunting`) and, through `formatBugReceiptMarkdown`, `report.trace`.

`writeStepSummary` and the top-level `runHauntSummary` wrapper are where the "never exit non-zero" guarantee (Requirement 10.7) actually lives: `runHauntSummary` wraps every step in `try`/`catch`, and on any unexpected failure (including a `GITHUB_STEP_SUMMARY` write failure) writes one generic line to stderr — never report content — and still returns normally, so `process.exitCode` stays `0`.

**Import resolution** (the design point the requirements call out by name):

- Package: `@ghost-callers/report`, named export `formatBugReceiptMarkdown` (re-exported from `packages/report/src/index.ts`).
- Under plain Node (the workflow, and anyone running `node scripts/haunt-summary.mjs` from the repo root after `pnpm build`): Node's module resolution walks up from `scripts/` to the repo root `node_modules`, where pnpm's workspace install links `@ghost-callers/report` once it's a declared dependency of the **root** `package.json` (`"@ghost-callers/report": "workspace:*"`). Node applies no custom export condition, so it resolves to `packages/report/package.json`'s `"default"` entry, `./dist/index.js` — the built output.
- Under Vitest (`scripts/haunt-summary.test.mjs`, discovered by the root `vitest.config.ts`): the same dependency resolves through the SSR runner, which has `"@ghost-callers/source"` ahead of Vite's default conditions, so it resolves to `./src/index.ts` directly — no build needed, exactly like every other workspace-package import in a test file.
- This is why `scripts/` needing `@ghost-callers/report` means it has to be declared on the **root** `package.json`, not on a `scripts/package.json` (there isn't one, and `scripts/` isn't a pnpm-workspace member — it's outside the `packages:`/`apps:`/`eval` globs in `pnpm-workspace.yaml`, the same way `check-no-secrets.mjs` and `log-task-exec.mjs` already sit there with no package.json of their own).

Root `package.json` gains a `dependencies` block it doesn't currently have:

```json
{
  "dependencies": {
    "@ghost-callers/report": "workspace:*"
  }
}
```

`pnpm-lock.yaml`'s `importers: .` entry needs the matching `dependencies` section (today it only lists `devDependencies`), which `pnpm install` regenerates; that regenerated lockfile is what gets committed alongside the `package.json` change, so `pnpm install --frozen-lockfile` in `verify` succeeds on a fresh clone (Requirement 9.11).

### 3. `scripts/haunt-summary.test.mjs`

Same file-extension convention as `eval/score.test.mjs`: untyped, plain ESM, imports the script's exported functions directly. It is **not** `.test.ts` — `scripts/` is outside every `tsconfig.json`'s `include` and outside the pnpm workspace member list, so `pnpm typecheck` (`pnpm -r --if-present typecheck`, which only ever runs a workspace *package's own* `typecheck` script) never looks at it, the same way it never looks at `eval/*.mjs` today (`eval/package.json` declares no `typecheck` script at all). Vitest's default discovery glob (`**/*.{test,spec}.?(c|m)[jt]s?(x)`, unmodified by the root `vitest.config.ts`) picks the file up regardless of the TypeScript boundary — exactly as it already picks up `eval/score.test.mjs` — so `pnpm test` from the repo root runs it with no extra wiring (Requirement 11.1).

Fixtures: `eval/runs/broken-mama-ngozi-seed2.json` and `eval/runs/fixed-mama-ngozi-seed2.json`, read directly (same pattern as `eval/score.test.mjs` reading `apps/web/src/runs/fixtures/*`), copied into a `mkdtemp` directory per test so the test never mutates the committed files and exercises the real `--report <path>` file-reading path end to end.

## Data Models

No new persisted data model. The script consumes the existing `RunReport` shape (`packages/report/src/types.ts`) exactly as the CLI writes it with `--out`:

| Field the script reads | Type | Used for |
|---|---|---|
| `outcome` | `string` | `Outcome:` header line |
| `verdicts` | `Verdict[]` (`Haunting \| Whisper`, `packages/guard/src/types.ts`) | filtered to `verdict === "haunting"` for the receipt list |
| `trace` | `VisitTrace` (`packages/callers/src/visit.ts`) | passed to `formatBugReceiptMarkdown`; `trace.goal.facts.pin` is what gets masked |

Fields the script never reads, named explicitly because Requirement 9.9 forbids leaking them: `persona`, `phoneConfig`, `target`, `ledgerDebits`, `evidence`, `draft`, `hauntings`, `whispers`, `goalReached`, `ending`.

The script's own in-memory "model" is the small `ReadResult` union used internally:

```ts
type ReadResult =
  | { readonly status: "no_report" }
  | { readonly status: "unreadable" }
  | { readonly status: "ok"; readonly report: RunReport };
```

(`RunReport` here is treated as `unknown`-shaped input that happens to validate, not a trusted type — the whole point of Requirement 10.2 is that the script must survive a file that isn't actually one.)

## Error Handling

### `scripts/haunt-summary.mjs`

| Condition | Script behavior | Exit code |
|---|---|---|
| `--report` file does not exist | Header `Outcome: no report`; "Ghost Callers wrote no report for this attempt."; no Bug_Receipt | 0 |
| `--report` file is not valid JSON | Header `Outcome: unreadable report`; "The report could not be read."; no Bug_Receipt | 0 |
| Parsed JSON lacks `outcome`/`verdicts`/`trace` | Same as invalid JSON | 0 |
| `--exit-code` absent or not an integer | `Exit code: unknown` in the header | 0 |
| `--mode` absent or not `broken`/`fixed` | `Mode: unknown` in the header | 0 |
| `formatBugReceiptMarkdown` throws for one haunting | `Bug receipt unavailable for haunting <n>` for that one; the rest render normally | 0 |
| `GITHUB_STEP_SUMMARY` set but unwritable | One-line message to stderr, no report content | 0 |
| Any other unexpected exception anywhere in `runHauntSummary` | One generic line to stderr, no report content | 0 |

### `live-haunt` job (shell-level)

| Condition | Behavior |
|---|---|
| Ollama never answers `:11434` within 60 s | Fail at once, name `Ollama_Server`, start no Attempt |
| Haunted Bank never answers `:3919/__test/ledger` within 30 s | Fail at once, name `Haunted_Bank`, start no Attempt |
| Ledger reset returns non-200 or a body other than `{"reset":true}` | Fail at once, don't start that Attempt |
| Broken Attempt exits 3 | Broken_Step passes |
| Broken Attempt exits 0 | Fail at once ("no proven haunting") |
| Broken Attempt exits 1, attempt < 3 | Retry |
| Broken Attempt exits 1 on the 3rd try | Fail ("stayed inconclusive after 3 attempts") |
| Broken Attempt exits 2 or anything else | Fail at once, print the code |
| Fixed Attempt — mirror of the above with 0/3 swapped | — |
| Any `live-haunt` step fails | Dump last 200 lines of both logs that exist, then stop both background processes (`if: always()`) |
| `verify` step fails | Job fails immediately (default Actions behavior); `live-haunt` never starts (`needs: verify`) |

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

Only `scripts/haunt-summary.mjs` gets properties: it's the one piece of pure, input-varying rendering logic this spec adds. The workflow YAML and its shell steps are infrastructure wiring (triggers, timeouts, background processes, retries) — their correctness is "did the right command run in the right order with the right flag," which doesn't vary meaningfully with input and is covered by manual review and the `verify`/`live-haunt` run itself, not by generated test cases (see **Testing Strategy**).

### Property 1: Header reflects the run report and arguments

For any valid Run_Report (an object with a string `outcome`, an array `verdicts` and an object `trace`), any mode argument in `{"broken", "fixed"}` and any non-negative integer exit code, rendering the Summary_Script's output over that report and those arguments produces a header containing the lines `Mode: <mode>`, `Outcome: <outcome>` and `Exit code: <exit code>` with exactly the values supplied.

**Validates: Requirements 9.4**

### Property 2: Receipt count and order match the haunting verdicts, including the empty case

For any list of verdicts belonging to a valid Run_Report, if exactly N of them have `verdict === "haunting"` (N ≥ 0), rendering the Summary_Script's output produces exactly N Bug_Receipts in the same relative order as those verdicts appear in the Run_Report's `verdicts` list when N > 0, or produces the literal line `No proven hauntings.` and no Bug_Receipt when N = 0.

**Validates: Requirements 9.5, 9.8**

### Property 3: The PIN never appears in the output

For any valid Run_Report whose `trace.goal.facts.pin` is a non-empty string, rendering the Summary_Script's output for that report contains no occurrence of that PIN string, regardless of the PIN's value or which steps of the trace mention it.

**Validates: Requirements 9.7**

### Property 4: Only the allowed content appears

For any valid Run_Report carrying a distinct sentinel string planted into a field the Summary_Script must not read (`persona`, `phoneConfig`, `ledgerDebits`, `draft`, `evidence`), the Summary_Script's rendered output contains no occurrence of that sentinel string.

**Validates: Requirements 9.9**

### Property 5: Malformed report content is classified, never crashes the render

For any file content that is not valid JSON, or that parses to a JSON value lacking a string `outcome`, an array `verdicts` or an object `trace`, reading and rendering that content produces a header reading `Outcome: unreadable report` and no Bug_Receipt.

**Validates: Requirements 10.2**

### Property 6: Missing or invalid arguments fall back to "unknown"

For any value given as `--exit-code` that is not a non-negative integer string (including absent), the rendered header's exit-code line reads `Exit code: unknown`. For any value given as `--mode` that is neither `"broken"` nor `"fixed"` (including absent), the rendered header's mode line reads `Mode: unknown`.

**Validates: Requirements 10.3, 10.4**

### Property 7: A failing receipt formatter is isolated to its own haunting

For any valid Run_Report with a list of haunting verdicts and any subset of them chosen so that `formatBugReceiptMarkdown` throws for exactly that subset, the rendered output contains the line `Bug receipt unavailable for haunting <n>` for each haunting at its 1-based position among the haunting verdicts for which formatting throws, and contains the full Bug_Receipt for every haunting verdict whose formatting does not throw.

**Validates: Requirements 10.5**

### Property 8: The script never throws and always exits 0

For any combination of a `--report` path (pointing at a missing file, a non-JSON file, or arbitrary JSON content), any `--mode` argument and any `--exit-code` argument, running the Summary_Script to completion never raises an uncaught exception and always resolves with exit code 0.

**Validates: Requirements 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 10.7**

## Testing Strategy

### Unit / example tests (`scripts/haunt-summary.test.mjs`)

Cover the parts that are specific scenarios rather than universal properties:

- `--report`/`--mode`/`--exit-code` parsing for a normal, fully-specified argv (Requirement 9.1).
- `GITHUB_STEP_SUMMARY` set → output is appended to that file; unset → output goes to the function standing in for stdout (Requirements 9.2, 9.3).
- The two committed fixtures end to end: `broken-mama-ngozi-seed2.json` (one or more Bug_Receipts, PIN from `trace.goal.facts.pin` absent from the output) and `fixed-mama-ngozi-seed2.json` (`No proven hauntings.`, zero receipts) — Requirements 11.3–11.6.
- One haunting whose `formatBugReceiptMarkdown` call is forced to throw (via a fixture verdict shaped so the formatter's own logic fails, or by monkey-patching the import in that one test) still yields receipts for the others — Requirement 11.9, exercised concretely once, with the general case covered by Property 7.
- A forced write failure on the `GITHUB_STEP_SUMMARY` path (e.g. pointing it at a directory) produces the one-line stderr message and exit 0, with no report content in that message — Requirement 10.6.

### Property tests (fast-check, ≥100 runs each, tagged `Feature: ci-haunting, Property N: ...`)

- **Property 1** — generator for `{ outcome: fc.string(), verdicts: fc.array(verdictArb), trace: traceArb }` crossed with `fc.constantFrom("broken","fixed","unknown","")` and `fc.oneof(fc.nat(), fc.string())` for the exit-code argument; assert the three header lines.
- **Property 2** — generator for a list mixing haunting-shaped and whisper-shaped verdicts; assert `(count of "## " receipt blocks) === (count of haunting verdicts)` and the order matches, or the `No proven hauntings.` line when the count is 0.
- **Property 3** — generator for a non-empty PIN string (letters, digits, a value equal to another trace field, a value that's a substring of the success text) planted at `trace.goal.facts.pin`; assert `!output.includes(pin)`. This is the one property with direct security weight, mirroring `packages/report/src/receipt.test.ts`'s own PIN-masking tests but at the summary-script boundary.
- **Property 4** — generator that plants a `fc.uuid()`-style sentinel into `persona`, `phoneConfig`, `ledgerDebits` and `draft` in turn; assert the sentinel never appears in the output.
- **Property 5** — generator for "not JSON" (`fc.string()` filtered to fail `JSON.parse`) and for "JSON missing a required field" (`fc.record` with one of `outcome`/`verdicts`/`trace` omitted or wrong-typed); assert the `unreadable report` header and zero receipts, and that `readRunReport` never throws.
- **Property 6** — generator for "not an integer" strings (`fc.string().filter(s => !/^\d+$/.test(s))`, plus `undefined`) for exit code, and for "not broken/fixed" strings for mode; assert the `unknown` fallback.
- **Property 7** — generator for a list of haunting verdicts plus a `fc.subarray` of indices to mark as throwing (via a test-only wrapper around `formatBugReceiptMarkdown` that throws for the marked indices); assert the fallback line appears at exactly those 1-based positions and real receipts appear at the rest.
- **Property 8** — the umbrella: `fc.oneof` over all the malformed shapes from Properties 5 and 6 at once (bad report content **and** bad args together), run through the full `runHauntSummary`; assert it resolves (no throw) and the resolved exit code is 0.

Running offline and deterministically needs no network or LLM stub here — the script never calls one. All generators stay within synthetic data per `security.md` (PIN generators produce arbitrary strings, not real credentials; nothing resembling a real MSISDN or API key is ever asserted or printed).

### Out of scope for property-based testing

- **The workflow YAML itself** (triggers, `paths-ignore`, concurrency, permissions, job order, timeouts, the Ollama/bank install-and-poll shell, the retry `case` statement). This is declarative CI configuration and shell orchestration, not a pure function with an input space worth exploring — it's exactly the IaC/infrastructure case the workflow instructions call out for snapshot/integration checks instead. The real verification is: `verify` passing on every PR, and `live-haunt`'s broken/fixed Attempts landing on the right exit codes when the workflow actually runs.
- **No local syntax/schema validator for `haunt.yml` is added.** The `pnpm-workspace.yaml` catalog has no YAML-parsing package (`yaml`, `js-yaml`, etc.) today, and adding one solely to write a one-off Vitest "does this parse" check would be a new dependency for a check that doesn't exercise any of this repo's own logic. Per the workspace's dependency rule, a new dependency has to go in the catalog first and would need its own justification; this spec doesn't add one. Instead: **run `actionlint` locally against `.github/workflows/haunt.yml` before merging** (e.g. `pipx run actionlint .github/workflows/haunt.yml`, or the `reviewdog/action-actionlint` GitHub Action if the team later wants it wired into CI). That's a manual, one-time check, not an automated repo test — said plainly so it isn't mistaken for coverage this spec actually provides.
- **The CLI itself (`apps/cli`), the Haunted Bank, the guard, the report builder.** All already covered by their own specs' property tests; `ci-haunting` only calls them, it doesn't change their behavior.
