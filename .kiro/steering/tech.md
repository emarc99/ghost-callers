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

## Workspace package exports

Workspace packages expose their TypeScript source through a custom export condition so typecheck and tests work on a fresh clone with no build, while Node loads built output.

- Each package's `exports` entry lists conditions in this order: `"@ghost-callers/source"` → the TypeScript source (`./src/index.ts`), then `"types"` → the `dist` `.d.ts`, then `"default"` → the `dist` `.js`. Subpath entries follow the same pattern, e.g. haunted-bank's `"./engine"` maps `"@ghost-callers/source"` → `./src/engine.ts`, `"types"` → `./dist/engine.d.ts`, `"default"` → `./dist/engine.js`.
- `tsconfig.base.json` sets `"customConditions": ["@ghost-callers/source"]`, so `tsc` and editors resolve workspace dependencies to source with no build.
- The root `vitest.config.ts` adds `@ghost-callers/source` ahead of Vite's default client and SSR conditions (`resolve.conditions` and `ssr.resolve.conditions`). Vitest resolves test files through the SSR runner, so the SSR entry is the one that takes effect; keep both. `apps/web`'s Vite config must add the condition the same way.
- Node at runtime (CLI, MCP server, haunted-bank server) sets no condition and loads `dist/`. Don't pass `--conditions` to Node.

### Two-tsconfig layout

- `tsconfig.json`: extends `../../tsconfig.base.json`, `include: ["src"]`, `noEmit: true`, no `rootDir`/`outDir`. Used by the `typecheck` script, so it checks the tests and `src/testing/` too.
- `tsconfig.build.json`: extends `./tsconfig.json`, `noEmit: false`, `rootDir: "src"`, `outDir: "dist"`, `exclude: ["src/**/*.test.ts", "src/testing/**"]`, `customConditions: []` (so a dependent package's build consumes this package's built `dist` declarations instead of pulling its source into the program).
- Shared fast-check generators live in `src/testing/`, are never exported from `index.ts`, and runtime source never imports them.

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
- `pnpm build` and `pnpm typecheck` call each package's own `build` / `typecheck` scripts (`--if-present`). Give every new package `"typecheck": "tsc --noEmit"` and, if it ships output, `"build": "tsc -p tsconfig.build.json"`.
- Vitest runs from the root. The root `vitest.config.ts` only adds the `@ghost-callers/source` resolve condition; it keeps default discovery (`**/*.{test,spec}.?(c|m)[jt]s?(x)`) and passes with no tests (the root `test` script passes `--passWithNoTests`).
