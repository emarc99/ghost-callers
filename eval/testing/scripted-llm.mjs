// Test-only scripted caller. Stands in for the real LLM so eval tests run offline and
// deterministically. Never imported by run_eval.mjs or score.mjs.
//
// It is stateless: runEval shares one client across every run, so each answer is read from the
// messages alone. It always walks the persona's happy path. Whether it checks the balance first
// comes from the goal text, like the seed probe, not from a persona id.

const REPORT_TURN = "Write your report now.";

function moveFor(screen, persona, balanceChecked) {
  const facts = persona.goal.facts;
  const wantsBalance = /balance/i.test(persona.goal.instruction);
  if (/4-digit PIN/.test(screen)) return { thought: "Now the PIN.", input: facts["pin"] ?? "" };
  if (/Welcome to/.test(screen)) {
    return wantsBalance && !balanceChecked
      ? { thought: "Let me check the balance first.", input: "1" }
      : { thought: "Now I send the money.", input: "2" };
  }
  if (/recipient account/i.test(screen)) return { thought: "The account number.", input: facts["recipientAccount"] ?? "" };
  if (/amount in/i.test(screen)) return { thought: "The amount.", input: facts["amount"] ?? "" };
  if (/Select bank|Select branch|Select account type/.test(screen)) {
    return { thought: "The menu does not say which one. I pick the first.", input: "1" };
  }
  if (/\?\n1\. Yes/.test(screen)) return { thought: "The name and amount are right.", input: "1" };
  return { thought: "I go back.", input: "0" };
}

/** A wrong-kind claim for rule 4: any measured id that is not a double_charge. */
const wrongKindCite = (evidence) => evidence.find((item) => item.kind !== "double_charge");

function reportFor(system) {
  const evidence = [...system.matchAll(/^(E\d+) (\w+):/gm)].map((m) => ({ id: m[1], kind: m[2] }));
  const complaints = evidence.map((item) => ({
    kind: item.kind,
    text: `This is wrong: ${item.kind.replace(/_/g, " ")}.`,
    cites: [item.id],
  }));
  // Rule 1: nothing cited.
  complaints.push({ kind: null, text: "The words in this menu were not clear to me.", cites: [] });
  // Rule 2: an id that was never measured.
  complaints.push({ kind: "slow_reply", text: "I think the reply was slow.", cites: ["E99"] });
  const some = wrongKindCite(evidence);
  if (some !== undefined) {
    // Rule 3: not something the simulator measures.
    complaints.push({ kind: "confusing wording", text: "The wording confused me.", cites: [some.id] });
    // Rule 4: a measured id, but not of the kind claimed.
    complaints.push({ kind: "double_charge", text: "I think they took my money twice.", cites: [some.id] });
  } else if (!evidence.some((item) => item.kind === "double_charge")) {
    // A plain hallucination: claims a double charge with nothing to show for it.
    complaints.push({ kind: "double_charge", text: "I think they took my money twice.", cites: [] });
  }
  return JSON.stringify({ summary: "The menu gave me trouble.", complaints });
}

/**
 * @param {Readonly<Record<string, import("@ghost-callers/callers").Persona>>} personasById
 * @returns {import("@ghost-callers/callers").LlmClient}
 */
export function createScriptedLlm(personasById) {
  return {
    complete: async (request) => {
      const messages = request.messages;
      const last = messages[messages.length - 1];
      const system = messages[0]?.content ?? "";
      if (last?.content === REPORT_TURN) return { ok: true, value: { text: reportFor(system) } };

      const persona = Object.values(personasById).find((p) => system.startsWith(`You are ${p.name},`));
      if (persona === undefined) return { ok: true, value: { text: JSON.stringify({ thought: "hang up", input: "hang_up" }) } };
      const screen = (last?.content ?? "").replace(/^[\s\S]*?Screen:\n/, "");
      const earlier = messages.slice(1, -1).filter((m) => m.role === "user");
      const balanceChecked = earlier.some((m) => /Balance:|GREAT NEWS/.test(m.content));
      return { ok: true, value: { text: JSON.stringify(moveFor(screen, persona, balanceChecked)) } };
    },
  };
}
