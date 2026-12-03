// Pure ledger helpers. Synthetic data only: MSISDNs +2348000000001..+2348000000099.

import type { BankConfig, CallerAccount, Debit, LedgerState, Payee } from "./types.js";

const SYNTHETIC_MSISDN = /^\+23480000000(0[1-9]|[1-9][0-9])$/;

export function isSyntheticMsisdn(value: string): boolean {
  return SYNTHETIC_MSISDN.test(value);
}

const PAYEES: readonly Payee[] = Object.freeze([
  Object.freeze({ accountNumber: "0000000001", name: "ADA OKAFOR" }),
  Object.freeze({ accountNumber: "0000000002", name: "TUNDE BALOGUN" }),
  Object.freeze({ accountNumber: "0000000003", name: "HAUWA SANI" }),
]);

export function seedLedger(config: BankConfig): LedgerState {
  const callers: Record<string, CallerAccount> = {};
  for (let n = 1; n <= 99; n++) {
    const nn = String(n).padStart(2, "0");
    callers[`+23480000000${nn}`] = {
      accountNumber: `00000010${nn}`,
      balanceNaira: config.startingBalanceNaira,
    };
  }
  return { callers, payees: PAYEES.map((p) => ({ ...p })), debits: [] };
}

export function findDuplicate(
  ledger: LedgerState,
  phoneNumber: string,
  recipient: string,
  amountNaira: number,
  nowMs: number,
  windowMs: number,
): Debit | undefined {
  for (let i = ledger.debits.length - 1; i >= 0; i--) {
    const d = ledger.debits[i];
    if (
      d !== undefined &&
      d.phoneNumber === phoneNumber &&
      d.recipientAccount === recipient &&
      d.amountNaira === amountNaira &&
      nowMs - d.atMs < windowMs
    ) {
      return d;
    }
  }
  return undefined;
}

export function addDebit(ledger: LedgerState, debit: Omit<Debit, "id">): LedgerState {
  const caller = ledger.callers[debit.phoneNumber];
  const callers =
    caller === undefined
      ? ledger.callers
      : {
          ...ledger.callers,
          [debit.phoneNumber]: {
            ...caller,
            balanceNaira: caller.balanceNaira - debit.amountNaira,
          },
        };
  return {
    callers,
    payees: ledger.payees,
    debits: [...ledger.debits, { ...debit, id: `D${ledger.debits.length + 1}` }],
  };
}
