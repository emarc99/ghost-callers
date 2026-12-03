# Implementation Plan

- [x] 1. Write bug condition exploration test
  - **Property 1: Bug Condition** - Missing-detail rule in every decision prompt
  - **CRITICAL**: This test MUST FAIL on unfixed code. The failure confirms the bug exists
  - **DO NOT attempt to fix the test or the code when it fails**
  - **NOTE**: This test encodes the expected behavior. It will validate the fix when it passes after implementation
  - **GOAL**: Show that no decision request carries the missing-detail rule, and capture the golden baseline for task 2
  - **Scoped PBT Approach**: The bug is deterministic, so scope the checks to concrete visits: the `SEND_SCRIPT` visit (first and later turns), the repair visit `["", reply("Balance first.", "1"), reply("Done.", "hang_up")]`, the `check-balance` goal override with empty facts, and `buildDecisionMessages` called on the `trace.steps` of a visit with `drop: 1`, `redialOn: ["dropped"]`, `maxRedials: 2`
  - Add `describe("decision prompt: missing-detail rule")` to `packages/callers/src/visit.test.ts`. Leave every existing test unchanged
  - `prompts.ts` does not export `MISSING_DETAIL_RULE` yet, so define a local `EXPECTED_RULE` string in the test holding the exact rule text from the design (Fix Implementation, change 1). Task 3.1 swaps it for the import
  - Bug condition (from design): `isBugCondition(request)` is true when `request.messages[0].role = "system"` and no line between `Rules:` and the line starting `Answer with` equals the rule
  - Expected behavior to assert for every captured request (`stubLlm.requests`) and the redial-history messages: `messages[0].role === "system"`; the rule line appears exactly once in `messages[0].content.split("\n")`; its index is right after the thought rule line (`- Write one short first-person thought ...`) and right before the `hang_up` rule line, so it sits between `Rules:` and `Answer with`; no message other than `messages[0]` contains it; the redial case's last message still starts with `The network dropped. You dialled again.`
  - Also assert the rule text contains `bank, branch or account type` and contains no digit, no `*919#` and no `Haunted`
  - Golden baseline: record the unfixed system-message lines for `testPersona` and its goal (first request of the `SEND_SCRIPT` visit) as a `GOLDEN_SYSTEM_LINES` array literal in the test file, for use in task 2
  - Run `pnpm vitest run packages/callers` on UNFIXED code
  - **EXPECTED OUTCOME**: The new rule tests FAIL (the rules list has 3 rule lines and no missing-detail line). The text-shape assertions on `EXPECTED_RULE` pass
  - Document the counterexample in the task notes (for example "`requests[0].messages[0]` has `Rules:` followed by 3 rule lines, none about missing details")
  - Offline only: `createStubLlm`, `createFnGateway(bankLikeScreen)`, `testPersona`, no network, no real LLM
  - _Requirements: 1.1, 2.1, 2.2, 2.3, 2.4, 2.5_

- [x] 2. Write preservation property tests (BEFORE implementing fix)
  - **Property 2: Preservation** - Everything else in the prompts unchanged
  - **IMPORTANT**: Follow observation-first methodology. The golden lines from task 1 are the observed unfixed behavior
  - Non-bug condition: every part of the decision messages other than the one rule line, plus the repair message, the report messages and the visit loop
  - In the same `describe` block in `packages/callers/src/visit.test.ts`, add:
    - Golden check: the `testPersona` system message, with any line equal to `EXPECTED_RULE` removed, equals `GOLDEN_SYSTEM_LINES` (same text, same order)
    - Repair check: in the repair visit, the last message of `requests[1]` (the repair message) does not contain `EXPECTED_RULE`
    - Cheap fast-check property (fixed seed, about 100 runs): for any `goal.instruction`, `goal.facts` (0 to 4 short string entries), `voice.examples` (1 to 5) and `historyTurns` (0 to 20), with history = the dial step from a stub visit, `buildDecisionMessages(...)[0].content` with the rule line removed equals the expected lines built from the same inputs in the same order (persona line, goal, `What you know:`, facts, voice line, examples, `Rules:`, the 3 existing rule lines, `Answer with ...`, JSON shape line)
  - Existing tests in `visit.test.ts`, `report.test.ts` and `visit.properties.test.ts` (Property 9 replay) already cover the replayed history, report messages and visit determinism. Do not edit them
  - Run `pnpm vitest run packages/callers` on UNFIXED code
  - **EXPECTED OUTCOME**: The preservation tests PASS (they confirm the baseline to keep)
  - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8_

- [x] 3. Fix for the caller branch loop (missing-detail rule)

  - [x] 3.1 Add the rule to the decision prompt
    - In `packages/callers/src/prompts.ts`, export `MISSING_DETAIL_RULE` above `systemPrompt` with the exact text from the design
    - Insert it in the "Rules:" array directly after the thought rule and before the `hang_up` rule. Change no other line
    - Do not export it from `index.ts`. Do not touch `buildRepairMessage`, `buildReportMessages`, `visit.ts`, persona files, the schema, visit options, config, the guard or evidence
    - In `visit.test.ts`, replace the local `EXPECTED_RULE` with `import { MISSING_DETAIL_RULE } from "./prompts.js"` and use it in the task 1 and task 2 tests
    - _Bug_Condition: isBugCondition(request) where the system message's rules list has no MISSING_DETAIL_RULE line_
    - _Expected_Behavior: MISSING_DETAIL_RULE appears exactly once in messages[0], after the thought rule and before the hang_up rule, in every decision request (Property 1 in design)_
    - _Preservation: system message minus the rule equals the unfixed lines; repair, report and visit loop unchanged (Property 2 in design)_
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 3.1, 3.4, 3.5, 3.7_

  - [x] 3.2 Verify the exploration and preservation tests now pass
    - **Property 1: Expected Behavior** - Missing-detail rule in every decision prompt
    - **Property 2: Preservation** - Everything else in the prompts unchanged
    - **IMPORTANT**: Re-run the SAME tests from tasks 1 and 2. Do not write new tests
    - Run `pnpm vitest run packages/callers` and `pnpm typecheck` from the repo root (PowerShell)
    - **EXPECTED OUTCOME**: The task 1 tests PASS (bug fixed), the task 2 tests PASS, and every existing `packages/callers` test passes unchanged. Typecheck passes
    - If anything fails, stop and ask the user. Don't loosen a test to make it pass
    - Manual follow-up, not part of this task: on the next live haunt of the Haunted Bank in broken mode, check that Mama Ngozi gets past "Select bank" and "Select branch" without a `1 -> 0 -> 2 -> 0` loop
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 3.1, 3.2, 3.3, 3.6, 3.8_
