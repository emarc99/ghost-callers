// Seed probe. Picks run seeds so the simulated 2G line misbehaves where the planted bugs are.
//
// Two fixed facts make this possible without any LLM:
//   1. The phone takes exactly two PRNG draws per request (network time, then the drop test),
//      so a seed's drop pattern is fixed before the run starts (packages/phone/src/session.ts).
//   2. The bank processes a request BEFORE the phone applies the drop. A reply lost on the PIN
//      request has already debited the ledger.
//
// "Request index" counts every request in the run: 0 is the dial, k is the k-th input, and a
// redial is one more request. The PIN request index is not the same for every caller. It is 7
// for a caller who goes straight to a transfer on the broken bank, and 9 for one who checks the
// balance first. So it is measured by driving the real engine along the caller's happy path,
// never hard-coded.
//
// The probe predicts the happy path. A live model can wander, so run_eval.mjs checks every run
// against what the probe expected and says so when they differ.

import { personaPhoneConfig } from "@ghost-callers/callers";
import { DEFAULT_BANK_CONFIG, handleUssdStep, seedLedger } from "@ghost-callers/haunted-bank/engine";
import { computeDropped, createPrng, nextDraw } from "@ghost-callers/phone";

export const SERVICE_CODE = "*919#";

/** Highest seed the probe will try before giving up. */
export const SEED_SEARCH_LIMIT = 100_000;

/**
 * Which kind of line a seed provides, for the paired broken and fixed runs that share it.
 *   clean          no drop on any request of either bank's happy path
 *   drop-at-pin    broken bank: the line drops on the PIN request and nowhere before it
 *   double-charge  drop-at-pin, then no drop on the whole redial (for a caller who redials)
 * Every slot also keeps the fixed bank's happy path clean, so the fixed run can finish.
 */
export const SEED_SLOTS = ["clean", "drop-at-pin", "double-charge"];

/** Which slot each caller's seeds take, in order. A caller not listed here, or any seed past the list, is "clean". */
export const DEFAULT_SEED_PLAN = {
  "mama-ngozi": ["clean", "drop-at-pin"],
  musa: ["double-charge", "clean"],
  chidi: ["clean", "clean"],
};

/**
 * Whether request i of a run is dropped, for i = 0 to `requests` - 1. Mirrors the phone's draw
 * order: one draw for network time, one for the drop test.
 * @param {import("@ghost-callers/phone").NetworkProfile} network
 * @param {number} seed
 * @param {number} requests
 * @returns {boolean[]}
 */
export function dropPattern(network, seed, requests) {
  const created = createPrng(seed);
  if (!created.ok) throw new Error(`Invalid seed: ${seed}`);
  let prng = created.value;
  const drops = [];
  for (let i = 0; i < requests; i += 1) {
    const timing = nextDraw(prng);
    const loss = nextDraw(timing.next);
    drops.push(computeDropped(network, loss.draw));
    prng = loss.next;
  }
  return drops;
}

const SCREEN_KEYS = {
  select_bank: "1",
  select_branch: "1",
  account_type: "1",
  confirm: "1",
};

/**
 * Drives the real engine along a persona's happy path. Returns the inputs pressed and the request
 * index of the PIN. Throws when the engine never reaches the persona's success text, so a persona
 * or bank change that breaks the assumption fails loudly instead of yielding wrong seeds.
 * A goal whose instruction mentions "balance" checks the balance first.
 * @param {import("@ghost-callers/callers").Persona} persona
 * @param {"broken" | "fixed"} mode
 * @param {import("@ghost-callers/haunted-bank/engine").BankConfig} [bank]
 * @returns {{ inputs: string[], pinRequest: number }}
 */
export function happyPath(persona, mode, bank = DEFAULT_BANK_CONFIG) {
  const facts = persona.goal.facts;
  const need = (name) => {
    const value = facts[name];
    if (value === undefined) throw new Error(`Persona ${persona.id} has no "${name}" fact.`);
    return value;
  };
  const checksBalance = /balance/i.test(persona.goal.instruction);
  const inputs = [];
  let balanceChecked = false;
  let pinRequest;
  let ledger = seedLedger(bank);

  for (let guard = 0; guard < 30; guard += 1) {
    const step = handleUssdStep({
      mode,
      config: bank,
      phoneNumber: persona.phoneNumber,
      sessionId: "seed-probe",
      text: inputs.join("*"),
      nowMs: 0,
      ledger,
    });
    ledger = step.ledger;
    if (step.reply.kind === "END") {
      const reached = step.reply.screenText.toLowerCase().includes(persona.goal.successText.toLowerCase());
      if (!reached || pinRequest === undefined) {
        throw new Error(`The ${mode} happy path for ${persona.id} does not reach its goal.`);
      }
      return { inputs, pinRequest };
    }
    let key;
    switch (step.screenId) {
      case "main":
        key = checksBalance && !balanceChecked ? "1" : "2";
        break;
      case "balance":
        balanceChecked = true;
        key = "0";
        break;
      case "recipient":
        key = need("recipientAccount");
        break;
      case "amount":
        key = need("amount");
        break;
      case "pin":
        pinRequest = inputs.length + 1;
        key = need("pin");
        break;
      default:
        key = SCREEN_KEYS[step.screenId];
    }
    if (key === undefined) throw new Error(`The happy path for ${persona.id} reached an unexpected screen.`);
    inputs.push(key);
  }
  throw new Error(`The ${mode} happy path for ${persona.id} did not finish.`);
}

/**
 * The request indices a persona's PIN lands on, per bank, and how many requests a slot must cover.
 * @param {import("@ghost-callers/callers").Persona} persona
 */
export function pinRequests(persona) {
  return {
    broken: happyPath(persona, "broken").pinRequest,
    fixed: happyPath(persona, "fixed").pinRequest,
  };
}

const dropsAt = (drops, from, to) => {
  const found = [];
  for (let i = from; i <= to; i += 1) if (drops[i] === true) found.push(i);
  return found;
};

/** True when `seed` gives the persona's network the line the slot describes. */
function seedFits(slot, network, seed, pin) {
  const requests = slot === "double-charge" ? 2 * pin.broken + 2 : Math.max(pin.broken, pin.fixed) + 1;
  const drops = dropPattern(network, seed, requests);
  const fixedClean = dropsAt(drops, 0, pin.fixed).length === 0;
  switch (slot) {
    case "clean":
      return dropsAt(drops, 0, requests - 1).length === 0;
    case "drop-at-pin": {
      const early = dropsAt(drops, 0, pin.broken);
      return fixedClean && early.length === 1 && early[0] === pin.broken;
    }
    case "double-charge": {
      // The first attempt drops only on the PIN request. The redial is request pin.broken + 1 and
      // the replayed path ends on request 2 * pin.broken + 1. None of those may drop.
      const first = dropsAt(drops, 0, pin.broken);
      const replay = dropsAt(drops, pin.broken + 1, 2 * pin.broken + 1);
      return fixedClean && first.length === 1 && first[0] === pin.broken && replay.length === 0;
    }
    default:
      throw new Error(`Unknown seed slot: ${slot}`);
  }
}

/**
 * Picks `count` distinct seeds for a persona: the lowest seed that fits each slot in order, a
 * "clean" slot for any seed past the end of the plan.
 * @param {import("@ghost-callers/callers").Persona} persona
 * @param {number} count
 * @param {Record<string, readonly string[]>} [plan]
 * @returns {{ seed: number, slot: string }[]}
 */
export function selectSeeds(persona, count, plan = DEFAULT_SEED_PLAN) {
  const pin = pinRequests(persona);
  const network = personaPhoneConfig(persona, { seed: 1, serviceCode: SERVICE_CODE }).network;
  const slots = plan[persona.id] ?? [];
  const used = new Set();
  const picked = [];
  for (let i = 0; i < count; i += 1) {
    const slot = slots[i] ?? "clean";
    if (slot === "double-charge" && !(persona.behaviour.redialOn.includes("dropped") && persona.behaviour.maxRedials >= 1)) {
      throw new Error(`Persona ${persona.id} does not redial after a drop, so a double-charge seed means nothing.`);
    }
    let found;
    for (let seed = 1; seed <= SEED_SEARCH_LIMIT; seed += 1) {
      if (!used.has(seed) && seedFits(slot, network, seed, pin)) {
        found = seed;
        break;
      }
    }
    if (found === undefined) throw new Error(`No seed up to ${SEED_SEARCH_LIMIT} fits "${slot}" for ${persona.id}.`);
    used.add(found);
    picked.push({ seed: found, slot });
  }
  return picked;
}
