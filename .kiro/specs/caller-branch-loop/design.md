# Caller Branch Loop Bugfix Design

## Overview

On the first live haunt of the Haunted Bank `*919#` (broken mode), Mama Ngozi looped between "Select bank" and "Select branch" (`1 -> 0 -> 2 -> 0 -> 3 -> 0`) for about 100 s, and the session dropped before she reached the account, amount and PIN screens. Her goal facts hold no bank or branch, and the decision prompt has no rule for a menu that asks for a detail the caller doesn't know. Because she never got past those screens, later measurements such as `deep_menu` were never recorded.

The fix adds one fixed, service-agnostic line to the "Rules:" list that `systemPrompt` builds in `packages/callers/src/prompts.ts`. Every decision request in a visit (first turn, later turns, after a redial, repair retries) reuses the system message from `buildDecisionMessages`, so this one line reaches all of them. Nothing else changes: the visit loop, the repair and report prompts, the persona schema, the visit options, the guard and the evidence stay as they are.

The fix is checked offline with the stub LLM client: tests assert the rule is in the prompt and that everything else in the prompt is unchanged. Whether a real model then moves forward can only be confirmed on the next live haunt, which stays a manual step.

## Glossary

- **Bug_Condition (C)**: A decision request whose system message has no rule for a menu that asks for a required detail missing from the goal's facts. On unfixed code every decision request meets C. In the visit, C causes harm when the latest screen asks for such a detail (for example "Select bank" with no bank in `goal.facts`).
- **Property (P)**: The system message of every decision request contains the missing-detail rule exactly once, inside the "Rules:" list.
- **Preservation**: Every other part of the decision messages, plus the repair message, the report messages and the visit loop, behaves exactly as before.
- **F / F'**: `buildDecisionMessages` before and after the fix.
- **`systemPrompt(persona, goal)`**: The private function in `packages/callers/src/prompts.ts` (lines 9 to 27) that joins a fixed array of lines into the system message. It reads only `persona.name`, `persona.role`, `persona.voice.register`, `voice.languages`, `voice.examples`, `goal.instruction` and `goal.facts`.
- **`buildDecisionMessages`**: Exported from `prompts.ts`. It returns `[system, ...replayed pairs (at most historyTurns), latest screen]`, adding `The network dropped. You dialled again.` before the latest screen after a redial.
- **`runVisit`**: The observe, decide, act loop in `packages/callers/src/visit.ts`. On a rejected reply it appends `{assistant: excerpt}` and `buildRepairMessage(...)` to the same `messages` array, so retries keep the same system message.
- **Missing detail**: A choice the menu requires (bank, branch, account type and similar) that has no matching entry in `goal.facts`.
- **`MISSING_DETAIL_RULE`**: The new exported string constant in `prompts.ts` that holds the added rule line.

## Bug Details

### Bug Condition

The bug appears when a caller reaches a menu that asks for a required detail not among the goal's facts. The system prompt's "Rules:" list gives the model three rules: read the screen and press digits or `#`, write one short thought, and use `hang_up` to stop. Nothing tells the model what to do when the menu asks for something it was never told. The model treats each guess as possibly wrong, backs out with `0`, and tries the next option, so it spends the session on the loop.

The defect is in the prompt, so the formal condition is stated on the decision request. The visit-level trigger is stated as well because that is where the harm shows.

**Formal Specification:**
```
FUNCTION isBugCondition(request)
  INPUT: request of type LlmRequest built by buildDecisionMessages(persona, goal, history, historyTurns)
  OUTPUT: boolean

  system := request.messages[0]
  rules  := lines of system.content after the line "Rules:" and before the line starting "Answer with"

  RETURN system.role = "system"
         AND NOT (EXISTS line IN rules WHERE line = MISSING_DETAIL_RULE)
END FUNCTION

FUNCTION isHarmfulVisitTurn(persona, goal, latestScreen)
  // Where C causes the observed loop. Used for explanation and the live check, not for offline tests.
  RETURN latestScreen asks the caller to choose a required detail d
         AND d has no matching entry in goal.facts
         AND isBugCondition(decision request for this turn)
END FUNCTION
```

### Examples

- Live haunt, broken mode, Mama Ngozi, goal `send-5000` with facts `recipientAccount`, `amount`, `pin`. The bank screen asks "Select bank". Actual: she presses `1`, sees "Select branch", presses `0`, presses `2`, presses `0`, presses `3`, presses `0`, and the session drops after about 100 s. Expected: she picks `1` on "Select bank", picks the first branch, and goes on to the account screen, saying in her thought that she doesn't know which branch.
- Any persona, any goal, the first decision turn (history is just the dial step). Actual on unfixed code: the system message's rules list has 3 rule lines, none about missing details. Expected: it has 4, the added one being `MISSING_DETAIL_RULE`.
- A repair retry after an empty reply (the existing "repairs one rejected reply" test). Actual: `requests[1].messages[0]` is the same system message without the rule. Expected: the same system message, now with the rule, and the repair message itself unchanged.
- Edge case: the menu asks for something the facts do hold (account number `0000000001`). The rule doesn't apply. The caller types the known value as before.
- Edge case: the goal needs going back (back to the main menu after checking the balance). The rule must not stop the caller pressing `0` there.

## Expected Behavior

### Preservation Requirements

**Unchanged Behaviors:**
- Every existing line of the system message keeps its text and order. The new rule is the only added line (Requirement 3.1).
- The message sequence stays: one system message, at most `historyTurns` replayed pairs of `Screen:\n{screen before the step}` and clean JSON `{"thought", "input"}`, then `Screen:\n{screenText}`, with the redial note after a redial (3.2).
- `buildRepairMessage` and `buildReportMessages` return exactly the same messages (3.3).
- The caller can still press any digits or `#`, including `0` to go back where the goal needs it, and can still `hang_up` (3.4).
- The thought rule still asks for one short first-person sentence in the persona's voice. The new rule doesn't script wording or language and puts the fault on the menu (3.5).
- `runVisit`, goal detection, redials, outcomes, trace shape and replay determinism are untouched. The guard and evidence packages are untouched (3.6).
- No new persona field, visit option, config value or evidence kind (3.7).
- All existing `packages/callers` tests pass unchanged, offline, with the stub LLM and stub gateway (3.8).

**Scope:**
The fix only adds one line to the text built by `systemPrompt`. Everything outside that line is unaffected:
- Replayed history, the latest-screen message and the redial note.
- Repair messages and report messages.
- Normalizing replies (`normalizeAction`), the visit loop and its outcomes.
- Persona loading and validation, guard verdicts and evidence.

## Hypothesized Root Cause

1. **No rule for missing details**: `systemPrompt` (`prompts.ts` lines 20 to 23) lists only the keypress rule, the thought rule and the `hang_up` rule. The model has no instruction for a required choice it can't answer from `goal.facts`, so it acts as if a wrong guess must be undone.
   - The goal facts are `recipientAccount`, `amount` and `pin`. Nothing names a bank or branch.
   - The bank's "Select branch" screen offers `0` to go back, which makes undoing the guess an easy option.

2. **The thought rule invites hesitation**: "if the menu is confusing, say what confuses you" makes the model dwell on its confusion. With no instruction to keep going, it acts on that confusion by backing out.

3. **History replay may reinforce the loop**: up to 6 replayed turns show earlier `0` presses as the model's own answers, which can make the next `0` look consistent. This is not changed by this fix. A forward-moving rule should break the pattern at its first step.

4. **Weak network makes the loop costly**: on `2G-Weak` each step takes seconds, so a few loop rounds use up most of the 180 s session. This is the simulator working as intended and is not changed.

Cause 1 is the one this fix targets. If the next live haunt still loops, re-check causes 2 and 3 in a new spec.

## Correctness Properties

Property 1: Bug Condition - Missing-detail rule in every decision prompt

_For any_ decision request built by `buildDecisionMessages` (any persona, any goal, any history, any `historyTurns`), including the first turn, later turns, the turn after a redial and repair retries in `runVisit`, the fixed code SHALL put `MISSING_DETAIL_RULE` in the system message exactly once, as a line between `Rules:` and the `Answer with one JSON object` line, so isBugCondition returns false.

**Validates: Requirements 2.1, 2.2, 2.3, 2.4, 2.5**

Property 2: Preservation - Everything else in the prompts unchanged

_For any_ input to `buildDecisionMessages`, the fixed function SHALL return the same messages as the original once the single `MISSING_DETAIL_RULE` line is removed from the system message. `buildRepairMessage`, `buildReportMessages` and `runVisit` (given the same gateway and LLM replies) SHALL produce the same results as before, and every existing `packages/callers` test SHALL pass unchanged.

**Validates: Requirements 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8**

## Fix Implementation

### Changes Required

**File**: `packages/callers/src/prompts.ts`

**Function**: `systemPrompt` (private), used by `buildDecisionMessages`

**Specific Changes**:
1. **Add an exported constant** above `systemPrompt`:
   ```ts
   /** Rule for a menu that asks for a detail the caller was never given. Same text for every persona, goal and service. */
   export const MISSING_DETAIL_RULE =
     "- If a menu asks you to choose something you were not told, such as a bank, branch or account type, pick the first option that could fit and keep going forward. Don't go back to try the other options one by one. In your thought, say honestly that you don't know it or that the menu doesn't explain it.";
   ```
   - It names no service, screen title, option number or option name, only the example words "bank", "branch" and "account type" (Requirement 2.4).
   - "Keep going forward" and "don't go back to try the other options one by one" cover only this case. Going back in general stays allowed (3.4).
   - The fault sits with the menu ("you were not told", "the menu doesn't explain it"). The rule quotes no sample thought and names no language (3.5).

2. **Insert the line in the "Rules:" list** directly after the existing thought rule (`- Write one short first-person thought ...`) and before the `hang_up` rule, so the honest-thought clause sits next to the thought rule. No other line changes text or position.

3. **No change to `index.ts`**. Tests import `MISSING_DETAIL_RULE` from `./prompts.js`. It stays internal to the package.

4. **No change** to `buildDecisionMessages`' message assembly, `buildRepairMessage`, `buildReportMessages`, `visit.ts`, persona files, the schema, visit options, the guard or evidence.

**File**: `packages/callers/src/visit.test.ts`

5. **Add a `describe("decision prompt: missing-detail rule")` block** with the tests listed under Testing Strategy. The existing tests in the file stay unchanged.

## Testing Strategy

### Validation Approach

First, write the regression tests and run them on the unfixed code to confirm they fail because the rule is missing. Then add the rule and confirm the new tests pass and every existing test still passes. All tests run offline with `createStubLlm`, `createFnGateway(bankLikeScreen)` and `testPersona`. They make no network calls, use no real LLM, and add no config.

Commands (repo root, PowerShell):
- `pnpm vitest run packages/callers`
- `pnpm typecheck`

### Exploratory Bug Condition Checking

**Goal**: Show the rule is missing on unfixed code before fixing it, and capture the unfixed system message as a golden value for preservation.

**Test Plan**: Run a visit with the stub LLM and read the system message from every captured request. On unfixed code, `MISSING_DETAIL_RULE` doesn't exist yet. During exploration, temporarily assert on the planned rule text, or on its key phrase "bank, branch or account type", to see the failure. Also record the unfixed system-message lines for `testPersona` and its `send-5000` goal; these become the golden lines for the preservation test.

**Test Cases**:
1. **First and later turns**: `SEND_SCRIPT` visit (4 decision requests). Every `requests[i].messages[0]` lacks the rule (fails on unfixed code).
2. **Repair retry**: `["", reply("Balance first.", "1"), reply("Done.", "hang_up")]`. Requests 0, 1 and 2 all lack the rule (fails on unfixed code).
3. **After a redial**: take `trace.steps` from a visit with `drop: 1`, `redialOn: ["dropped"]`, `maxRedials: 2` (steps end with a redial), and call `buildDecisionMessages` on that history. The last message starts with the redial note, and the system message lacks the rule (fails on unfixed code). A full redial-then-decide visit would need a gateway that drops once and then answers; building from a real trace avoids that.
4. **Goal override**: `options.goal = check-balance` with empty facts. The system message lacks the rule (fails on unfixed code).

**Expected Counterexamples**:
- `requests[0].messages[0].content` has `Rules:` followed by 3 rule lines and no missing-detail line.
- If any request's system message differed from the first, retries or later turns would not share the system message. Reading `visit.ts` shows they do share it, so this is not expected.

### Fix Checking

**Goal**: For every decision request, the system message contains the rule exactly once, inside the rules list.

**Pseudocode:**
```
FOR ALL request IN stubLlm.requests (and the redial-history messages) DO
  lines := request.messages[0].content split by "\n"
  ASSERT request.messages[0].role = "system"
  ASSERT count(lines, MISSING_DETAIL_RULE) = 1
  ASSERT indexOf("Rules:") < indexOf(MISSING_DETAIL_RULE) < indexOf(line starting "Answer with")
  ASSERT no message other than messages[0] contains MISSING_DETAIL_RULE
END FOR
ASSERT MISSING_DETAIL_RULE contains "bank, branch or account type"
ASSERT MISSING_DETAIL_RULE does not contain "*919#", "Haunted", or any digit
```

### Preservation Checking

**Goal**: Apart from the one added line, the fixed prompts match the unfixed prompts.

**Pseudocode:**
```
FOR ALL (persona, goal, history, historyTurns) DO
  fixed := buildDecisionMessages'(persona, goal, history, historyTurns)
  ASSERT remove line MISSING_DETAIL_RULE from fixed[0].content = buildDecisionMessages(...)[0].content
  ASSERT fixed[1..] = buildDecisionMessages(...)[1..]
END FOR
```

The original function is gone after the fix, so the test compares against golden values captured on unfixed code:
- The system message for `testPersona` and its goal, with the rule line removed, equals the golden line array captured during exploration (same text, same order).
- The new rule line sits right after the thought rule line and right before the `hang_up` rule line.
- Messages after `messages[0]` are already covered by the existing test "replays at most historyTurns input steps as clean JSON" (6 messages, clean JSON pairs).
- Repair and report messages: the existing tests in `visit.test.ts`, `report.test.ts` and `visit.properties.test.ts` pass unchanged. The new test also asserts the repair message (last message of `requests[1]`) does not contain the rule.

**Testing Approach**: Property-based testing fits preservation because it varies the persona and goal inputs that feed the system message, which a single golden value can't cover. One cheap property is included, since `fast-check` is already imported in `visit.test.ts`.

**Test Plan**: Capture the unfixed system message for `testPersona` first, then write the golden test and the property.

**Test Cases**:
1. **Golden system message**: with the rule removed, the fixed system message for `testPersona` equals the lines captured on unfixed code.
2. **Existing suite unchanged**: all current `packages/callers` tests, including `visit.test.ts` and `visit.properties.test.ts` (Property 9 replay), pass with no edits.
3. **Property (cheap)**: for any `goal.instruction`, `goal.facts` (0 to 4 entries of short strings), `voice.examples` (1 to 5) and `historyTurns` (0 to 20), with history = the dial step from a stub visit, the system message has `MISSING_DETAIL_RULE` exactly once, at the index right after the thought rule line, and the remaining lines equal `systemPrompt`'s other lines built from the same inputs in the same order. Fixed seed, about 100 runs.

### Unit Tests

- Every request in the `SEND_SCRIPT` visit (first and later turns) has the rule once in `messages[0]`.
- Every request in the repair visit has the rule once in `messages[0]`, and the repair message doesn't contain it.
- `buildDecisionMessages` on a real redial-ending trace keeps the redial note on the last message and the rule in the system message.
- The visit with the `check-balance` goal override and empty facts has the rule.
- The rule text holds the example words "bank, branch or account type" and no digits, service code or service name.
- The golden check: the system message minus the rule equals the unfixed lines.

### Property-Based Tests

- For random goal instructions, facts, voice examples and `historyTurns`, the system message contains `MISSING_DETAIL_RULE` exactly once, at the fixed position, and every other line keeps its order (Properties 1 and 2).
- The existing Property 9 (visits replay exactly) still passes unchanged, which shows the visit loop and trace stay deterministic.

### Integration Tests

- Offline: the full `pnpm vitest run packages/callers` suite and `pnpm typecheck` pass.
- Manual, not automated (needs a real model): on the next live haunt through the `ghost_callers` MCP server against the Haunted Bank in broken mode, check that Mama Ngozi picks a bank and branch and reaches the account, amount and PIN screens without a `1 -> 0 -> 2 -> 0` loop, and that later evidence such as `deep_menu` is measured. If she still loops, open a new bugfix spec. Don't add model-specific wording to this rule.
