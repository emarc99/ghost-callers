import type { Persona } from "../schema.js";
import { con, end } from "./stub-gateway.js";
import type { FnAnswer } from "./stub-gateway.js";

/** A valid synthetic persona for tests. Its number is outside the shipped callers' 0001 to 0003. */
export const testPersona: Persona = {
  schemaVersion: 1,
  id: "test-caller",
  name: "Test Caller",
  role: "Test persona for schema and visit tests",
  phoneNumber: "+2348000000010",
  voice: {
    languages: ["en"],
    register: "Plain English, brief",
    examples: ["I will press 1 for the balance."],
    onRedial: "The call dropped. I will dial again.",
  },
  body: {
    network: "2G-Weak",
    networkOverrides: { latencyMs: 900, dropProbability: 0.25 },
    human: { readingWpm: 120, keypressSeconds: 1.2 },
    protocol: { gsm7Septets: 182 },
  },
  lens: {
    evidenceKinds: ["over_length", "no_way_back", "goal_not_completed"],
    menuDepthTolerance: 4,
  },
  behaviour: { redialOn: ["dropped"], maxRedials: 1 },
  goal: {
    id: "send-5000",
    instruction: "Send ₦5,000 to ADA OKAFOR, account 0000000001.",
    facts: { recipientAccount: "0000000001", amount: "5000", pin: "1234" },
    successText: "Sent NGN 5,000",
  },
};

/** Deep copy as plain JSON, so a test can break one field without touching the shared fixture. */
export function clonePersonaJson(): Record<string, any> {
  return JSON.parse(JSON.stringify(testPersona)) as Record<string, any>;
}

const MAIN_MENU = "Welcome\n1. Check balance\n2. Send money";

/**
 * A small `*919#`-style menu for visit tests. `text` is the cumulative `*`-joined input of the session.
 * Flow: main menu, then 1 (balance, `0` goes back) or 2 (account, amount, PIN, then the success `END`).
 * Test-only, pure, GSM-7 safe.
 */
export function bankLikeScreen(text: string): FnAnswer {
  const tokens = text === "" ? [] : text.split("*");
  let step: "menu" | "balance" | "account" | "amount" | "pin" | "done" = "menu";
  for (const token of tokens) {
    switch (step) {
      case "menu":
        if (token === "1") step = "balance";
        else if (token === "2") step = "account";
        break;
      case "balance":
        if (token === "0") step = "menu";
        break;
      case "account":
        step = "amount";
        break;
      case "amount":
        step = "pin";
        break;
      case "pin":
        step = "done";
        break;
      case "done":
        break;
    }
  }
  switch (step) {
    case "menu":
      return con(MAIN_MENU);
    case "balance":
      return con("Balance: NGN 12,000\n0. Back");
    case "account":
      return con("Enter account number");
    case "amount":
      return con("Enter amount");
    case "pin":
      return con("Enter PIN");
    case "done":
      return end("Sent NGN 5,000 to ADA OKAFOR. Thank you.");
  }
}
