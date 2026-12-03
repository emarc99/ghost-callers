# Bugfix Requirements Document

## Introduction

During the first live haunt through the `ghost_callers` MCP server against the Haunted Bank `*919#` in broken mode, Mama Ngozi got stuck between the "Select bank" and "Select branch" screens. Her goal facts hold the recipient account, the recipient name, the amount and the PIN, but no bank or branch name. The decision prompt (`buildDecisionMessages` in `packages/callers`) has no rule for a menu that asks for a required detail the caller does not know. The model picked a bank, pressed `0` on the branch screen to back out, picked the next bank, and repeated: `1 -> 0 -> 2 -> 0 -> 3 -> 0`. The loop used about 100 s and the session dropped before she reached the account, amount and PIN screens. The visit ended before the later planted bugs, including `deep_menu`, could be measured, so the haunt under-reported the service.

The fix adds one fixed, service-agnostic rule to the decision prompt: when a menu asks for a required detail that is not among the caller's known facts (for example a bank, branch or account type), the caller picks the first plausible option and keeps moving forward instead of backing out and retrying in a loop, and still says honestly in their thought that they don't know the detail. Nothing else in the prompts, the visit loop, the guard or the evidence changes. The prompt content is checked offline with the stub LLM client; whether a real model then moves forward is confirmed on the next live haunt.

## Bug Analysis

### Current Behavior (Defect)

1.1 WHEN the decision prompt is built for any persona, goal and history THEN the system writes a "Rules:" list that gives no guidance for a menu that asks for a required detail missing from the goal's facts.

1.2 WHEN a caller reaches a menu that asks for a required detail missing from the goal's facts (for example "Select bank" and then "Select branch" when the facts hold no bank or branch name) THEN the caller, with no guidance in the prompt, backs out with `0` and tries the next option in a loop (observed: `1 -> 0 -> 2 -> 0 -> 3 -> 0`) instead of moving forward.

1.3 WHEN the caller loops on those screens THEN the visit spends the session on the loop (about 100 s in the observed run) and the session ends before the caller reaches the later screens (account, amount, PIN), so the simulator never records the measurements that need those screens, such as `deep_menu`.

### Expected Behavior (Correct)

2.1 WHEN the decision prompt is built for any persona, goal and history THEN the system SHALL include in the system message's "Rules:" list exactly one added rule saying that when a menu asks for a required detail that is not among the facts the caller knows (for example a bank, branch or account type), the caller picks the first plausible option and keeps moving forward instead of backing out and trying other options in a loop.

2.2 WHEN the decision prompt is built THEN the system SHALL make the same rule tell the caller to still say honestly, in their thought, that they don't know the detail or find it confusing.

2.3 WHEN a caller reaches a menu that asks for a required detail missing from the goal's facts THEN the system SHALL already carry the rule in that turn's decision prompt, so the caller is told to choose one option and continue to the next screen rather than press back to try the others.

2.4 WHEN the decision prompt is built THEN the system SHALL keep the rule fixed and service-agnostic: the same text for every persona, goal and service, with no service code, service name, screen title, option number or option name in it other than the illustrative words "bank", "branch" and "account type".

2.5 WHEN a visit sends decision requests to the LLM (the first turn, later turns, the turn after a redial, and repair retries) THEN the system SHALL carry the rule in the system message of every one of those requests.

### Unchanged Behavior (Regression Prevention)

3.1 WHEN the decision prompt is built THEN the system SHALL CONTINUE TO build the system message only from the persona's `name`, `role`, `voice.register`, `voice.languages` and `voice.examples`, the goal's `instruction` and `facts`, and fixed rules text, with every existing line unchanged and in the same order, the new rule being the only added line.

3.2 WHEN the decision prompt is built THEN the system SHALL CONTINUE TO send one system message, then at most `historyTurns` replayed pairs of `Screen:\n{screen before the step}` and the clean JSON `{"thought": ..., "input": ...}`, then the latest screen as `Screen:\n{screenText}`, preceded by `The network dropped. You dialled again.` after a redial.

3.3 WHEN a reply is rejected or the post-visit report is requested THEN the system SHALL CONTINUE TO build exactly the same repair message and report messages as before.

3.4 WHEN a caller decides a turn THEN the system SHALL CONTINUE TO let the caller press any digits or `#`, including `0` to go back where the goal needs it (for example back to the main menu after checking the balance), and to stop with `hang_up`; the rule SHALL NOT forbid going back in general.

3.5 WHEN a caller writes a thought THEN the system SHALL CONTINUE TO ask for one short first-person sentence in the persona's own voice and language mix, from a capable adult who may say what confuses them; the rule SHALL put the fault on the menu, never the caller, and SHALL NOT script the thought's wording or language.

3.6 WHEN a visit runs and its complaints are judged THEN the system SHALL CONTINUE TO run the same visit loop, goal detection, redials, outcomes and trace shape, with replays deterministic, and to leave the guard and evidence untouched, so only the simulator creates evidence and nothing in the prompt lets the model add, edit or remove it.

3.7 WHEN personas, goals, visit options and evidence kinds are loaded THEN the system SHALL CONTINUE TO use the existing persona schema, visit options and the ten evidence kinds, with no new persona field, option, config value or evidence kind.

3.8 WHEN the `packages/callers` tests run THEN the system SHALL CONTINUE TO pass every existing test (including `visit.test.ts` and `visit.properties.test.ts`) unchanged, offline and deterministic with the stub LLM client and stub gateway.
