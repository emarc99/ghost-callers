import type { LoadIssue, RunLibrary } from "./runs/load.js";
import { formatModeStats } from "./runs/stats.js";
import type { ExorcismDiff } from "./runs/stats.js";

export const NO_RUNS_TEXT = "No runs loaded.";

export interface BannerProps {
  readonly source: RunLibrary["source"];
  /** Number of runs in the library. */
  readonly runCount: number;
  readonly diff: ExorcismDiff;
  readonly skipped: readonly LoadIssue[];
}

/** The line that says where the numbers come from, or that there are none. */
export function sourceLine(source: RunLibrary["source"], runCount: number): string {
  if (source === "eval") return `Numbers from ${runCount} committed eval runs.`;
  if (source === "fixture") {
    return `Numbers from ${runCount} bundled sample runs (synthetic). Committed eval runs replace them automatically.`;
  }
  return NO_RUNS_TEXT;
}

/** Shown in the Replay tab when no run is loaded. */
export function NoRunsNotice() {
  return <p className="notice">{NO_RUNS_TEXT}</p>;
}

/** The Exorcism Diff: one line per Bank_Mode with runs, readable before any replay. */
export function Banner({ source, runCount, diff, skipped }: BannerProps) {
  return (
    <section className="banner" aria-label="Exorcism Diff">
      {source === "none" ? (
        <p className="banner__source">{sourceLine(source, runCount)}</p>
      ) : (
        <>
          {diff.broken !== null && <p className="banner__line">{formatModeStats(diff.broken, "Broken")}</p>}
          {diff.fixed !== null && <p className="banner__line">{formatModeStats(diff.fixed, "Fixed")}</p>}
          <p className="banner__source">{sourceLine(source, runCount)}</p>
        </>
      )}
      {skipped.length > 0 && (
        <details className="banner__skipped">
          <summary>
            {skipped.length} {skipped.length === 1 ? "file was" : "files were"} skipped
          </summary>
          <ul>
            {skipped.map((issue) => (
              <li key={`${issue.key}|${issue.reason}`}>
                <code>{issue.key}</code>: {issue.reason}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
