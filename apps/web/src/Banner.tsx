import type { LoadIssue, RunLibrary } from "./runs/load.js";
import type { ExorcismDiff, ModeStats } from "./runs/stats.js";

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

/**
 * The Exorcism Diff scorecard: one Mode_Panel per Bank_Mode with committed runs,
 * readable before any replay. Every number comes from the given `diff`.
 */
export function Banner({ source, runCount, diff, skipped }: BannerProps) {
  return (
    <section className="banner" aria-label="Exorcism Diff">
      {source === "none" ? (
        <p className="banner__source">{sourceLine(source, runCount)}</p>
      ) : (
        <>
          <div className="scorecard">
            {diff.broken !== null && <ModePanel stats={diff.broken} label="BROKEN" tone="broken" />}
            {diff.fixed !== null && <ModePanel stats={diff.fixed} label="FIXED" tone="fixed" />}
          </div>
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

interface ModePanelProps {
  readonly stats: ModeStats;
  /** Text label, so the mode never relies on the accent colour alone. */
  readonly label: "BROKEN" | "FIXED";
  /** Drives the accent colour in the stylesheet. */
  readonly tone: "broken" | "fixed";
}

/** One side of the scorecard: the mode's label and service code, then four Stat_Tiles. */
function ModePanel({ stats, label, tone }: ModePanelProps) {
  const doubleDebits = stats.doubleDebits === null ? "not measured" : String(stats.doubleDebits);
  const transfers = `${stats.transfers.cleared}/${stats.transfers.attempted}`;
  const note = extraLine(stats);
  return (
    <section className={`mode-panel mode-panel--${tone}`} aria-label={`${label} ${stats.serviceCode}`}>
      <h2 className="mode-panel__title">
        <span className="mode-panel__label">{label}</span>
        {` ${stats.serviceCode}`}
      </h2>
      <dl className="mode-panel__tiles">
        <StatTile caption="callers" value={String(stats.callers)} />
        <StatTile caption="proven hauntings" value={String(stats.hauntings)} />
        <StatTile caption="double debits" value={doubleDebits} />
        <StatTile caption="transfers" value={transfers} />
      </dl>
      {note !== "" && <p className="mode-panel__note">{note}</p>}
    </section>
  );
}

/** One number and its caption, grouped in a `<div>` inside the panel's `<dl>`. */
function StatTile({ caption, value }: { readonly caption: string; readonly value: string }) {
  return (
    <div className="stat-tile">
      <dt className="stat-tile__caption">{caption}</dt>
      <dd className="stat-tile__value">{value}</dd>
    </div>
  );
}

/**
 * The run-count and inconclusive information `formatModeStats` shows, as one line
 * below the tiles. Empty unless runs outnumber callers or a run was inconclusive.
 */
function extraLine(stats: ModeStats): string {
  const parts: string[] = [];
  if (stats.runs > stats.callers) parts.push(`${stats.runs} runs`);
  if (stats.inconclusive > 0) parts.push(`${stats.inconclusive} inconclusive`);
  return parts.join(" · ");
}
