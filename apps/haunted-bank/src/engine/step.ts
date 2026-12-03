// handleUssdStep: pure replay of every input in `text` from the main menu.
// No session state, no I/O, no clock: the ledger and `nowMs` come in as data.
// Broken mode plants eight bugs (see PLANTED_BUGS); everything else matches fixed mode.

import { parseText } from "@ghost-callers/protocol";
import type { UssdReply } from "@ghost-callers/protocol";
import { addDebit, findDuplicate } from "./ledger.js";
import * as screens from "./screens.js";
import type {
  BankConfig,
  BankMode,
  CallerAccount,
  Debit,
  LedgerState,
  Payee,
  ScreenId,
  StepInput,
  StepResult,
} from "./types.js";

type LiveScreen = Exclude<ScreenId, "end">;

interface Draft {
  recipient?: Payee;
  amountNaira?: number;
}

interface State {
  screen: LiveScreen;
  stack: LiveScreen[];
  draft: Draft;
  hint: string | undefined;
  numbersOnly: boolean;
  ended: UssdReply | undefined;
}

interface Ctx {
  readonly mode: BankMode;
  readonly config: BankConfig;
  readonly phoneNumber: string;
  readonly sessionId: string;
  readonly nowMs: number;
  readonly caller: CallerAccount;
  ledger: LedgerState;
}

const INVALID_CHOICE = "Invalid choice. Try again.";
const DIGITS = /^[0-9]+$/;
const PIN = /^[0-9]{4}$/;
const MAX_AMOUNT_DIGITS = 15;

function payeeName(ledger: LedgerState, account: string): string {
  return ledger.payees.find((p) => p.accountNumber === account)?.name ?? account;
}

function forward(state: State, next: LiveScreen): void {
  state.stack.push(state.screen);
  state.screen = next;
}

function back(state: State): void {
  state.screen = state.stack.pop() ?? "main";
}

function currentBalance(ctx: Ctx): number {
  return ctx.ledger.callers[ctx.phoneNumber]?.balanceNaira ?? ctx.caller.balanceNaira;
}

function successFor(ledger: LedgerState, debit: Debit): UssdReply {
  return screens.successEnd(debit.amountNaira, payeeName(ledger, debit.recipientAccount));
}

function successText(ctx: Ctx, amount: number, name: string, pin: string): UssdReply {
  return ctx.mode === "broken"
    ? screens.successWithPinEnd(amount, name, pin)
    : screens.successEnd(amount, name);
}

function completeTransfer(state: State, ctx: Ctx, isLast: boolean, pin: string): void {
  const recipient = state.draft.recipient;
  const amount = state.draft.amountNaira;
  if (recipient === undefined || amount === undefined) {
    state.ended = screens.replayEnd();
    return;
  }
  if (!isLast) {
    // Never debit unless the PIN is the final input; a later input replays END.
    state.ended = successText(ctx, amount, recipient.name, pin);
    return;
  }
  const dup =
    ctx.mode === "broken"
      ? undefined // bug 8 (double_charge): no duplicate guard
      : findDuplicate(
        ctx.ledger,
        ctx.phoneNumber,
        recipient.accountNumber,
        amount,
        ctx.nowMs,
        ctx.config.duplicateWindowMs,
      );
  if (dup !== undefined) {
    state.ended = successFor(ctx.ledger, dup);
    return;
  }
  if (currentBalance(ctx) < amount) {
    state.ended = screens.insufficientFundsEnd();
    return;
  }
  ctx.ledger = addDebit(ctx.ledger, {
    phoneNumber: ctx.phoneNumber,
    recipientAccount: recipient.accountNumber,
    amountNaira: amount,
    atMs: ctx.nowMs,
    sessionId: ctx.sessionId,
  });
  state.ended = successText(ctx, amount, recipient.name, pin);
}

function transition(state: State, key: string, ctx: Ctx, isLast: boolean): void {
  state.hint = undefined;
  state.numbersOnly = false;
  const invalid = (): void => {
    state.hint = INVALID_CHOICE;
  };

  switch (state.screen) {
    case "main":
      if (key === "1") forward(state, "balance");
      else if (key === "2") forward(state, ctx.mode === "broken" ? "select_bank" : "recipient");
      else if (key === "0") state.ended = screens.exitEnd();
      else invalid();
      return;
    case "balance":
      if (key === "1") forward(state, "offers");
      else if (key === "0") back(state);
      else invalid();
      return;
    case "offers":
      if (key === "0") back(state);
      else invalid();
      return;
    case "select_bank":
      // Bug 3 (no_way_back): 0 is not offered, so it is an invalid choice.
      if (key === "1" || key === "2" || key === "3") forward(state, "select_branch");
      else invalid();
      return;
    case "select_branch":
      if (key === "1" || key === "2" || key === "3") forward(state, "account_type");
      else if (key === "0") back(state);
      else invalid();
      return;
    case "account_type":
      if (key === "1" || key === "2") forward(state, "recipient");
      else if (key === "0") back(state);
      else invalid();
      return;
    case "recipient": {
      if (key === "0") {
        back(state);
        return;
      }
      const payee = ctx.ledger.payees.find((p) => p.accountNumber === key);
      if (payee === undefined) {
        state.hint = "Account not found";
        return;
      }
      state.draft.recipient = payee;
      forward(state, "amount");
      return;
    }
    case "amount": {
      if (key === "0") {
        back(state);
        return;
      }
      if (!DIGITS.test(key)) {
        if (ctx.mode === "broken") {
          state.ended = screens.sessionKilledEnd(); // bug 4
          return;
        }
        state.numbersOnly = true;
        return;
      }
      const trimmed = key.replace(/^0+/, "");
      if (trimmed === "") {
        state.hint = "Enter an amount of at least NGN 1";
        return;
      }
      if (trimmed.length > MAX_AMOUNT_DIGITS || Number(trimmed) > currentBalance(ctx)) {
        state.hint = "Insufficient funds";
        return;
      }
      state.draft.amountNaira = Number(trimmed);
      forward(state, ctx.mode === "broken" ? "pin" : "confirm"); // bug 6: no confirm
      return;
    }
    case "confirm":
      if (key === "1") forward(state, "pin");
      else if (key === "2") state.ended = screens.cancelledEnd();
      else if (key === "0") back(state);
      else invalid();
      return;
    case "pin":
      if (key === "0") back(state);
      else if (PIN.test(key)) completeTransfer(state, ctx, isLast, key);
      else state.hint = "Enter 4 digits";
      return;
    default:
      invalid();
  }
}

function render(state: State, ctx: Ctx): { reply: UssdReply; screenId: ScreenId } {
  if (state.ended !== undefined) return { reply: state.ended, screenId: "end" };
  const hint = state.hint;
  const { draft } = state;
  switch (state.screen) {
    case "main": {
      let last: screens.LastTransfer | undefined;
      for (let i = ctx.ledger.debits.length - 1; i >= 0; i--) {
        const d = ctx.ledger.debits[i];
        if (d !== undefined && d.phoneNumber === ctx.phoneNumber) {
          last = {
            amountNaira: d.amountNaira,
            payeeName: payeeName(ctx.ledger, d.recipientAccount),
          };
          break;
        }
      }
      return {
        reply: screens.mainScreen(ctx.mode === "broken" ? undefined : last, hint),
        screenId: "main",
      };
    }
    case "balance":
      return {
        reply:
          ctx.mode === "broken"
            ? screens.brokenBalanceScreen(currentBalance(ctx), hint)
            : screens.balanceScreen(currentBalance(ctx), hint),
        screenId: "balance",
      };
    case "offers":
      return { reply: screens.offersScreen(hint), screenId: "offers" };
    case "recipient":
      return { reply: screens.recipientScreen(hint), screenId: "recipient" };
    case "amount":
      return {
        reply: state.numbersOnly
          ? screens.amountNumbersOnlyScreen()
          : screens.amountScreen(hint),
        screenId: "amount",
      };
    case "confirm":
      return {
        reply: screens.confirmScreen(
          draft.amountNaira ?? 0,
          draft.recipient?.name ?? "",
          hint,
        ),
        screenId: "confirm",
      };
    case "pin":
      return { reply: screens.pinScreen(hint), screenId: "pin" };
    case "select_bank":
      return { reply: screens.selectBankScreen(hint), screenId: "select_bank" };
    case "select_branch":
      return { reply: screens.selectBranchScreen(hint), screenId: "select_branch" };
    case "account_type":
      return { reply: screens.accountTypeScreen(hint), screenId: "account_type" };
    default:
      return { reply: screens.mainScreen(undefined, hint), screenId: state.screen };
  }
}

export function handleUssdStep(input: StepInput): StepResult {
  const delay = input.config.fastDelayMs;
  const caller = input.ledger.callers[input.phoneNumber];
  if (caller === undefined) {
    return {
      reply: screens.notRegisteredEnd(),
      screenId: "end",
      serverDelayMs: delay,
      ledger: input.ledger,
    };
  }

  const ctx: Ctx = {
    mode: input.mode,
    config: input.config,
    phoneNumber: input.phoneNumber,
    sessionId: input.sessionId,
    nowMs: input.nowMs,
    caller,
    ledger: input.ledger,
  };
  const state: State = {
    screen: "main",
    stack: [],
    draft: {},
    hint: undefined,
    numbersOnly: false,
    ended: undefined,
  };

  let serverDelayMs = delay;
  const inputs = parseText(input.text);
  for (const [i, key] of inputs.entries()) {
    if (state.ended !== undefined) {
      return {
        reply: screens.replayEnd(),
        screenId: "end",
        serverDelayMs: delay,
        ledger: input.ledger,
      };
    }
    const isLast = i === inputs.length - 1;
    // Bug 5 (slow_reply): last input entered on the PIN screen.
    if (isLast && input.mode === "broken" && state.screen === "pin") {
      serverDelayMs = input.config.slowDelayMs;
    }
    transition(state, key, ctx, isLast);
  }

  const { reply, screenId } = render(state, ctx);
  return { reply, screenId, serverDelayMs, ledger: ctx.ledger };
}
