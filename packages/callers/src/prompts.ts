import type { ErrorValue } from "@ghost-callers/protocol";
import type { ChatMessage } from "./llm.js";
import type { NormalizeErrorCode } from "./normalize.js";
import type { Goal, Persona } from "./schema.js";
import type { EvidenceItemLike } from "./report.js";
import type { TraceStep, VisitTrace } from "./visit.js";

const REDIAL_NOTE = "The network dropped. You dialled again.";

function systemPrompt(persona: Persona, goal: Goal): string {
  const facts = Object.entries(goal.facts).map(([key, value]) => `${key}: ${value}`);
  const examples = persona.voice.examples.map((example) => `- ${example}`);
  return [
    `You are ${persona.name}, ${persona.role}. You are using a basic feature phone to dial a USSD service.`,
    `Goal: ${goal.instruction}`,
    "What you know:",
    ...facts,
    `How you think: ${persona.voice.register}. Languages: ${persona.voice.languages.join(", ")}. Examples of your thoughts:`,
    ...examples,
    "Rules:",
    '- Read the screen. Choose the keys you press next. Enter only the digits asked for on this single screen (for example, one menu digit like "2", or the requested number); do not add "#" unless the screen asks for it.',
    "- Write one short first-person thought in your own voice. You are a capable adult; if the menu is confusing, say what confuses you.",
    "- If a menu asks you to choose something you were not told, such as a bank, branch or account type, pick the first option that could fit and keep going forward. Don't go back to try the other options one by one. In your thought, say honestly that you don't know it or that the menu doesn't explain it.",
    '- If you want to stop trying, use "hang_up" as the input.',
    "Answer with one JSON object and nothing else:",
    '{"thought": "<one short sentence>", "input": "<keys>"}',
  ].join("\n");
}

/**
 * Builds the messages for one decision turn: system prompt, the last `historyTurns` input steps
 * replayed as clean JSON, then the latest screen.
 */
export function buildDecisionMessages(input: {
  readonly persona: Persona;
  readonly goal: Goal;
  readonly history: readonly TraceStep[];
  readonly historyTurns: number;
}): readonly ChatMessage[] {
  const { persona, goal, history, historyTurns } = input;
  const messages: ChatMessage[] = [{ role: "system", content: systemPrompt(persona, goal) }];

  const replay: ChatMessage[] = [];
  history.forEach((step, index) => {
    if (step.action.kind !== "input") return;
    const before = history[index - 1];
    replay.push({ role: "user", content: `Screen:\n${before?.record.screenText ?? ""}` });
    replay.push({
      role: "assistant",
      content: JSON.stringify({ thought: step.thought ?? "", input: step.action.input }),
    });
  });
  if (historyTurns > 0) messages.push(...replay.slice(-2 * historyTurns));

  const latest = history[history.length - 1];
  const screen = `Screen:\n${latest?.record.screenText ?? ""}`;
  messages.push({
    role: "user",
    content: latest?.action.kind === "redial" ? `${REDIAL_NOTE}\n${screen}` : screen,
  });
  return messages;
}

/** The one user message appended when `normalizeAction` failed. */
export function buildRepairMessage(error: ErrorValue<NormalizeErrorCode>): ChatMessage {
  return {
    role: "user",
    content: [
      `Your last answer could not be used: ${error.message}`,
      "Answer again with one JSON object and nothing else:",
      '{"thought": "<one short sentence>", "input": "<keys>"}',
      'The input may contain only the digits 0-9 and #, or "hang_up" to stop.',
    ].join("\n"),
  };
}

const TRACE_SCREEN_LIMIT = 200;

function condenseScreen(text: string): string {
  const flat = text.replace(/\s*\n\s*/g, " / ").trim();
  const points = [...flat];
  return points.length > TRACE_SCREEN_LIMIT ? `${points.slice(0, TRACE_SCREEN_LIMIT).join("")}...` : flat;
}

function condenseStep(step: TraceStep): string {
  const pressed =
    step.action.kind === "input" ? `you pressed ${step.action.input}` : step.action.kind === "redial" ? "you dialled again" : "you dialled";
  const thought = step.thought !== null ? ` (you thought: ${step.thought})` : "";
  return `#${step.record.stepIndex} ${pressed}${thought} -> screen: ${condenseScreen(step.record.screenText)} [${step.record.status}]`;
}

/** Builds the post-visit report prompt: persona, condensed trace, the measured evidence list, and the answer format. */
export function buildReportMessages(input: {
  readonly persona: Persona;
  readonly trace: VisitTrace;
  readonly evidence: readonly EvidenceItemLike[];
  readonly maxTraceSteps: number;
}): readonly ChatMessage[] {
  const { persona, trace, evidence, maxTraceSteps } = input;
  const steps = maxTraceSteps > 0 ? trace.steps.slice(-maxTraceSteps) : [];
  const evidenceLines =
    evidence.length > 0 ? evidence.map((item) => `${item.id} ${item.kind}: ${item.summary}`) : ["(none)"];
  // The example comes from the run's own first measurement, so a small model that copies it verbatim
  // copies a kind and id that really exist. A fixed example kind gets copied onto unrelated ids.
  const first = evidence[0];
  const rules =
    first !== undefined
      ? [
          "- Each complaint names the measurement kind it is about and cites the ids that show it.",
          '- Copy the exact snake_case kind (the word right after the id) from the measurement line whose id you cite into "kind". Put only the id in "cites". Never put an id in "kind".',
          '- If something bothered you but no measurement shows it, still say it, with "cites": [].',
          "- Only cite ids from the list above.",
        ]
      : [
          "- No measurements were recorded, so there are no ids to cite. Never invent a measurement id.",
          '- If something bothered you anyway, you may still say it, with "cites": [].',
        ];
  const format =
    first !== undefined
      ? `{"summary": "<one sentence>", "complaints": [{"kind": ${JSON.stringify(first.kind)}, "text": "<one sentence>", "cites": [${JSON.stringify(first.id)}]}]}`
      : '{"summary": "<one sentence>", "complaints": []}';
  const system = [
    `You are ${persona.name}, ${persona.role}. You just tried to: ${trace.goal.instruction}. Outcome: ${trace.outcome}.`,
    "Here is what happened, step by step:",
    ...steps.map(condenseStep),
    "Measurements the phone recorded (cite them by id):",
    ...evidenceLines,
    `Write your complaints about this service in your own voice (${persona.voice.register}).`,
    ...rules,
    "Answer with one JSON object and nothing else:",
    format,
  ].join("\n");
  return [
    { role: "system", content: system },
    { role: "user", content: "Write your report now." },
  ];
}
