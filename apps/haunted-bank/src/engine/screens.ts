// Fixed-mode screen builders. Every text is GSM-7 safe (no naira sign, no
// smart punctuation). Every CON screen ends with `0. Back` (`0. Exit` on main).
// A hint is one line placed above the screen, followed by `\n`.

import type { UssdReply } from "@ghost-callers/protocol";
import { formatNaira } from "./format.js";

export interface LastTransfer {
  readonly amountNaira: number;
  readonly payeeName: string;
}

function con(screenText: string): UssdReply {
  return { kind: "CON", screenText };
}

function end(screenText: string): UssdReply {
  return { kind: "END", screenText };
}

function withHint(hint: string | undefined, body: string): string {
  return hint === undefined || hint === "" ? body : `${hint}\n${body}`;
}

export function mainScreen(last?: LastTransfer, hint?: string): UssdReply {
  const lines = ["Welcome to *919# Bank"];
  if (last !== undefined) {
    lines.push(
      `Last transfer: ${formatNaira(last.amountNaira)} to ${last.payeeName}, successful`,
    );
  }
  lines.push("1. Check balance", "2. Send money", "0. Exit");
  return con(withHint(hint, lines.join("\n")));
}

export function balanceScreen(balanceNaira: number, hint?: string): UssdReply {
  return con(
    withHint(hint, `Balance: ${formatNaira(balanceNaira)}\n1. Offers\n0. Back`),
  );
}

export function offersScreen(hint?: string): UssdReply {
  return con(
    withHint(
      hint,
      "Offer: Save with Target Savings and earn 10% a year. Ask at any branch.\n0. Back",
    ),
  );
}

export function recipientScreen(hint?: string): UssdReply {
  return con(
    withHint(hint, "Enter recipient account number (10 digits)\n0. Back"),
  );
}

export function amountScreen(hint?: string): UssdReply {
  return con(withHint(hint, "Enter amount in naira\n0. Back"));
}

/** Re-ask variant of `amount` (same screen id) after a non-digit input. */
export function amountNumbersOnlyScreen(): UssdReply {
  return con("Enter amount in numbers only\n0. Back");
}

export function confirmScreen(
  amountNaira: number,
  payeeName: string,
  hint?: string,
): UssdReply {
  return con(
    withHint(
      hint,
      `Send ${formatNaira(amountNaira)} to ${payeeName}?\n1. Yes\n2. No\n0. Back`,
    ),
  );
}

export function pinScreen(hint?: string): UssdReply {
  return con(withHint(hint, "Enter your 4-digit PIN\n0. Back"));
}

// ---- Broken-mode screens (planted bugs) ----

/** Bug 1 (over_length): 237 to 242 septets for any balance 0 to 50,000. */
export function brokenBalanceScreen(
  balanceNaira: number,
  hint?: string,
): UssdReply {
  return con(
    withHint(
      hint,
      `Your balance is ${formatNaira(balanceNaira)}.\n` +
        "GREAT NEWS! Get 20% bonus on every recharge this festive season. " +
        "Open a Target Savings plan today and earn 10% a year. " +
        "Win a free phone in our weekly draw. Terms apply. Visit any branch. Dial now.\n" +
        "1. Offers\n0. Back",
    ),
  );
}

/** Bug 3 (no_way_back): offers neither `0` nor `00`. */
export function selectBankScreen(hint?: string): UssdReply {
  return con(
    withHint(
      hint,
      "Select bank\n1. First Demo Bank\n2. Second Demo Bank\n3. Third Demo Bank",
    ),
  );
}

/** Bug 2 (deep_menu): extra screen. */
export function selectBranchScreen(hint?: string): UssdReply {
  return con(
    withHint(
      hint,
      "Select branch\n1. Lagos Main\n2. Abuja Central\n3. Kano Market\n0. Back",
    ),
  );
}

/** Bug 2 (deep_menu): extra screen. */
export function accountTypeScreen(hint?: string): UssdReply {
  return con(withHint(hint, "Select account type\n1. Savings\n2. Current\n0. Back"));
}

/** Bug 4 (input_kills_session): letters in the amount end the session. */
export function sessionKilledEnd(): UssdReply {
  return end("Error. Session ended.");
}

/** Bug 7 (pin_exposed): success reply echoes the PIN. */
export function successWithPinEnd(
  amountNaira: number,
  payeeName: string,
  pin: string,
): UssdReply {
  return end(
    `Sent ${formatNaira(amountNaira)} to ${payeeName} with PIN ${pin}. Thank you.`,
  );
}

export function successEnd(amountNaira: number, payeeName: string): UssdReply {
  return end(`Sent ${formatNaira(amountNaira)} to ${payeeName}. Thank you.`);
}

export function exitEnd(): UssdReply {
  return end("Thank you for using *919# Bank. Goodbye.");
}

export function cancelledEnd(): UssdReply {
  return end("Transfer cancelled. No money was sent.");
}

export function replayEnd(): UssdReply {
  return end("Session already ended. Dial *919# again.");
}

export function notRegisteredEnd(): UssdReply {
  return end("This number is not registered for *919#.");
}

export function insufficientFundsEnd(): UssdReply {
  return end("Insufficient funds. No money was sent.");
}
