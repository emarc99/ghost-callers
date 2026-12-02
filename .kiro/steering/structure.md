---
inclusion: always
---

# Project structure

## Current state

Only the workspace foundation exists: root config (`package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`), `LICENSE`, `docs/KIRO_JOURNAL.md` and `.kiro/steering/`. `packages/` and `apps/` don't exist yet. Create each folder when the spec that owns it is implemented.

## Target layout

```
.kiro/
  steering/          # always-on: product, tech, structure; more domain files to come
  specs/<name>/      # requirements.md, design.md, tasks.md
  hooks/             # *.json hook files (Kiro v1 schema)
  settings/mcp.json  # project MCP servers, including our own
  agents/            # custom agents (e.g. ghost-director)
packages/
  protocol/          # USSD request/response types, CON/END format, `text` parsing
  phone/             # simulated phone: network, timing, screen, keypad
  callers/           # personas, observe → decide → act loop, LLM client
  evidence/          # measurements → evidence ids
  guard/             # haunting vs whisper rules
  report/            # report model + epitaphs
apps/
  haunted-bank/      # demo USSD service *919#, broken and fixed modes
  web/               # brick-phone UI, report viewer, replay player
  cli/               # `ghost-callers haunt <url>`
  mcp-server/        # Ghost Callers as an MCP server (stdio)
eval/                # run_eval, offline score, committed raw runs (JSON)
power/               # Kiro power: plugin.json, skills/haunt-ussd/SKILL.md, mcp.json
scripts/             # Node scripts used by hooks (e.g. check-no-secrets.mjs)
.github/workflows/   # haunt.yml: CI that fails on proven hauntings
docs/                # KIRO_JOURNAL.md, screenshots, write-up drafts
```

## Where things go

- Persona schema: `packages/callers/src/schema.ts`. Persona files: `packages/callers/personas/*.json`. A new caller is a new data file, not engine code.
- Evidence kinds: `packages/evidence/src/kinds.ts`. Adding a kind also means updating the guard's kind mapping and adding a property test for it.
- Planted bugs and their fixes both live in `apps/haunted-bank`, selected by mode. Each planted bug maps to exactly one evidence kind.
- Eval runs are committed as raw JSON under `eval/` so they can be re-scored offline and replayed in the web demo.

## Package conventions

- Name packages `@ghost-callers/<folder-name>` (e.g. `@ghost-callers/protocol`).
- Source in `src/`, public entry `src/index.ts`, build output in `dist/` (gitignored).
- Tests sit next to the code as `*.test.ts`.
- Apps depend on packages; packages never import from apps. The one exception: `apps/web` imports haunted-bank's pure state machine, only through `@ghost-callers/haunted-bank/engine`.
- `packages/protocol` is the base layer and has no workspace dependencies.

## Kiro files

- `.kiro/` must always be committed. Never add it to `.gitignore`; the `!.kiro/` line must stay the last line there.
- Specs: write requirements in EARS style ("WHEN ... THE System SHALL ..."). Open a bugfix spec for each real bug the eval finds.
- Custom agents don't load steering automatically. Add `"resources": ["file://.kiro/steering/**/*.md"]` to each agent config.
- MCP tool names must match `^[a-zA-Z][a-zA-Z0-9_]*$` and stay under 64 characters including the server prefix.
- `PreToolUse` hooks block only when the command exits with code 2.

## Docs and repo hygiene

- `docs/KIRO_JOURNAL.md` is a dated log of Kiro feature use. Add entries with the template at the bottom of the file (Feature Used, What Worked, What Surprised Me, Spec vs Prompting Notes).
- `GHOST_CALLERS_PLAN.md` is the local build plan and is gitignored on purpose. Read it for scope and decisions. Don't commit it or add a steering file reference to it.
- Commits follow Conventional Commits (`feat:`, `fix:`, `chore:`, `docs:`, `test:`), small and chronological. Never squash or rewrite history; the commit log tells the build story.
