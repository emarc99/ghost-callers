# Kiro Journal

A dated log of how each Kiro feature was used while building Ghost Callers: what it did, what worked, what surprised me, and where spec-driven work beat or lost to plain prompting. The Devpost write-up and the DEV post are drafted from this file.

---

## Day 1: 2026-12-02

### Feature Used

- Steering: three foundation docs (`product.md`, `tech.md`, `structure.md`, all `always`) and six scoped domain docs: `security.md` and `guard-principle.md` (`always`), `nigerian-context.md` (`auto`), `ussd-protocol.md`, `persona-voice.md` and `demo-design.md` (`fileMatch`, each tied to the folders it applies to).
- Requirements-first feature spec `ussd-protocol` (`requirements.md`, `design.md`, `tasks.md`) for `packages/protocol`. Requirements are EARS; the design lists 35 correctness properties.
- "Run all tasks" execution of `tasks.md`: 91 task entries in 21 dependency waves, up to 5 `spec-task-execution` sub-agents at a time.
- Property-based tests with fast-check 4.11 on Vitest 5.1.

### What Worked

- All 91 tasks completed. Final run: `pnpm install`, `typecheck`, `build` and `test` all exit 0; 14 test files, 624 tests, about 3.7 s. 35 fast-check properties, 100 runs each.
- `src/purity.test.ts` parses every source module with the TypeScript compiler API and fails on non-relative or `node:` imports, imports of test or test-support files, and any use of `process`, `Buffer`, `Date`, `Math.random`, timers or `fetch`. It found no violations, and fixture tests confirm it flags each case.
- `src/package.test.ts` checks the manifest, the tsconfigs, the `exports` condition order and the build program, so `dist/` holds no test files and no `src/testing` code.
- Typecheck and tests pass on a fresh clone with no `dist/`, and still pass after a build.
- Committed as three Conventional Commits: root config, package source, test suites.

### What Surprised Me

- Kiro parses the file-reference syntax (hash, double square brackets, `file:`) even inside inline code spans. I deferred the `schema.ts` reference until Spec 4 instead of writing it into a steering doc.
- Reviewing the spec before any code turned up 10 real problems. Examples:
  - `fc.fullUnicodeString()`, which the first design used, was removed in fast-check 4 and is `undefined` in 4.11. The replacement `fc.string({ unit: "binary" })` produces no lone surrogates, so they need their own generator.
  - `URLSearchParams` replaces lone surrogates with U+FFFD, so the request round-trip property holds only for well-formed text. A second property pins the replacement.
  - The first design had no rule against error messages echoing input. Reply bodies and field values could have ended up in committed run JSON. The fix: messages name only the field, index or check, plus a no-echo property.
  - The build config would have written compiled JS into `src/` and compiled test helpers into `dist/`.
- During implementation (not in the review), `new URLSearchParams(body)` turned out to strip one leading `?`, so `?sessionId=...` decoded as `sessionId`. `decodeRequest` now prepends `?` and a test pins the behaviour.
- Vitest 5 applies the custom `@ghost-callers/source` export condition only through `ssr.resolve.conditions`. Setting `resolve.conditions` alone did nothing.
- `fc.record` in fast-check 4 sometimes builds null-prototype objects, which fail `toStrictEqual` against plain objects until `{ noNullPrototype: true }` is set.
- GSM 03.38 septet 0x09: the spec glyph is capital `Ç` (U+00C7); the Unicode mapping file uses lowercase `ç` (U+00E7). I kept the spec, so `ç` counts as non-GSM-7. A test pins this.
- One sub-agent failed with a "high load" service error before doing any work. I stopped, retried it, and it completed.

### Spec vs Prompting Notes

- Spec review plus EARS requirements and written properties caught protocol and security problems before any code existed. I would likely have found them later, if at all, with ad-hoc prompting.
- 91 tasks was heavier than a hackathon needs: one sub-agent per property test meant many small runs, and some sub-agents could not read `tsc` output separately from Vitest. Specs 2 to 7 will be scoped tighter, about 8 to 10 top-level tasks each.

---
<!--
Template for later days (copy above the line):

## Day N: YYYY-MM-DD

### Feature Used

-

### What Worked

-

### What Surprised Me

-

### Spec vs Prompting Notes

-
-->
