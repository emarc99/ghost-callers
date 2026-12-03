import type { loadPersonas } from "@ghost-callers/callers/personas";
import type { RunReport } from "@ghost-callers/report";

/** Relative path of the saved report. The entry file resolves it against the working directory. */
export const RUNS_FILE = "temp/runs/latest.json";

export interface ReportStore {
  running: boolean;
  latest: RunReport | null;
}

export const createReportStore = (): ReportStore => ({ running: false, latest: null });

export interface ServerDeps {
  readonly env: Readonly<Record<string, string | undefined>>;
  /** USSD, ledger and LLM requests. */
  readonly fetch: typeof fetch;
  readonly now: () => number;
  readonly loadPersonas: typeof loadPersonas;
  readonly writeFile: (path: string, data: string) => Promise<void>;
  readonly readFile: (path: string) => Promise<string>;
  readonly store: ReportStore;
}
