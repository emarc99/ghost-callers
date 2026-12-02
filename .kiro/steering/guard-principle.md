---
inclusion: always
---

# Guard principle

**No receipt, no haunting. Ghosts testify; code keeps the receipts.**

The guard (`packages/guard`) decides whether each complaint a caller makes is a proven **haunting** or an unproven **whisper**. It is deterministic code. The LLM never makes this call and never gets a way to override it.

## Rule table

Check the rows in order. The first row that matches decides the verdict.

| # | When the complaint... | Verdict | Reason shown |
|---|---|---|---|
| 1 | cites no evidence id | whisper | `cites no measurement` |
| 2 | cites only ids that were never measured in this run | whisper | `cites E12, which was never measured` |
| 3 | is about something the simulator can't measure (wording, tone, layout taste) | whisper | `'confusing wording' isn't measurable` |
| 4 | cites measured ids, but none of the kind it claims | whisper | `cites E3 (over_length), which doesn't show no_way_back` |
| 5 | cites at least one measured id of the kind it claims | **haunting** | the matching measurement is attached to the card |

Rows 2, 4 and 5 look at all cited ids together, so one valid citation is enough. Unknown or wrong-kind ids cited next to it don't demote it.

## Rules for code

- The verdict is a pure function of the complaint and the run's evidence list: no LLM call, no network, no randomness, no clock.
- Only the simulator creates evidence. Ids (`E1`, `E2`, ...) are unique within a run. Nothing the model writes can add, edit or remove evidence.
- Every whisper carries its reason. Whispers are shown (greyed out), never silently dropped.
- Unmeasurable complaints such as "confusing wording" stay whispers on purpose. Don't add an evidence kind just to promote them. A new kind needs a real measurement in the simulator.
- The offline scorer in `eval/` re-runs this same guard on the model's raw complaints. The guard may only use data stored in the committed run JSON.
- Guard soundness is a property test: for any complaints and evidence, a complaint is a haunting if and only if it cites an existing evidence id of a matching kind. Never loosen or skip this test to make a run look better.
