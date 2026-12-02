---
inclusion: always
---

# Tech stack

- **Language**: TypeScript everywhere, ESM only (`"type": "module"`).
- **Runtime / package manager**: Node `^22.12.0 || >=24.0.0`; pnpm `10.34.5` (pinned via `packageManager`). pnpm workspace over `packages/*` and `apps/*`.
- **Server**: Hono + `@hono/node-server` (haunted-bank and the API).
- **UI**: Vite + React 19 (`@vitejs/plugin-react`). Open-licence pixel font (VT323 or Press Start 2P, both OFL). Web Audio API for all sound.
- **Tests**: Vitest; fast-check for property-based tests.
- **LLM**: any OpenAI-compatible endpoint. Gemini, Groq or DeepSeek for local dev and eval; Ollama with a small Gemma in CI (no secrets needed).
- Keep it light: no Next.js or other heavy framework builds.

## Dependencies

- Every external version lives in the `catalog:` block of `pnpm-workspace.yaml`. Add a new dependency there first, then reference it from the package as `"<pkg>": "catalog:"`.
- Depend on other workspace packages with `"workspace:*"`.
- Shared tooling (`typescript`, `vitest`, `fast-check`, `vite`, `@types/node`) is a root devDependency. Don't re-add it per package.

## TypeScript rules (`tsconfig.base.json`)

- Every package's `tsconfig.json` extends `../../tsconfig.base.json`. Target ES2023, `strict: true`.
- `module` / `moduleResolution` are `NodeNext`, so relative imports need the `.js` extension: `import { parseText } from "./parse.js"`. Only `apps/web` overrides this to `ESNext` / `Bundler`, adding the DOM lib and `"jsx": "react-jsx"`.
- `verbatimModuleSyntax`: use `import type` / `export type` for type-only symbols.
- `noUncheckedIndexedAccess`: array and record lookups return `T | undefined`. Narrow them instead of using `!`.
- `noImplicitOverride`, `noFallthroughCasesInSwitch` and `isolatedModules` are on.

## Code rules

- `apps/haunted-bank` exposes its `*919#` menu state machine (`handleUssdStep`) through a dedicated subpath export, `@ghost-callers/haunted-bank/engine` (an `"./engine"` entry in the package's `exports`). The engine stays pure and browser-safe: no Node APIs, no Hono, no I/O, no timers. `apps/web` imports only that subpath, never the package root, so the browser bundle never pulls in Node or Hono server code.
- Persona definitions are data files (JSON or YAML) validated against a typed schema, not code.
- Limits and timings (screen limit, session lifetime, latency, drop rate, reading speed) are configuration, not hard-coded constants.
- Unit and property tests run offline and deterministically: no network, no real LLM. Use a stub LLM client.

## USSD protocol

Ghost Callers speaks the Africa's Talking USSD callback format: a form POST comes in and a `text/plain` `CON`/`END` reply goes out, with a 182-character screen, a 10 s reply deadline and a 180 s default session lifetime. The full rules are in `ussd-protocol.md`, which loads when you edit protocol, phone or haunted-bank files.

## Commands

Run from the repo root. The dev machine is Windows with PowerShell.

| Task | Command |
|---|---|
| Install dependencies | `pnpm install` |
| Build all packages | `pnpm build` |
| Typecheck all packages | `pnpm typecheck` |
| Run all tests once | `pnpm test` |
| Run tests matching a path | `pnpm vitest run packages/protocol` |
| Run a script in one package | `pnpm --filter <package-name> <script>` |
| Watch mode (humans only) | `pnpm test:watch` |

- `pnpm test:watch` never exits. Agents should use `pnpm test` or `pnpm vitest run <path>`.
- `pnpm build` and `pnpm typecheck` call each package's own `build` / `typecheck` scripts (`--if-present`). Give every new package `"typecheck": "tsc --noEmit"` and, if it ships output, `"build": "tsc -p tsconfig.json"`.
- Vitest runs from the root with default discovery (`**/*.{test,spec}.?(c|m)[jt]s?(x)`) and passes with no tests.
