import type { MatrixRow, MatrixView } from "./runs/stats.js";

export function pbtCell(row: MatrixRow): string {
  const { status, property, title } = row.pbt;
  if (status === "caught") return `caught by property ${property ?? "?"}: ${title ?? ""}`.trimEnd();
  if (status === "not_caught") return "not caught";
  return "not recorded";
}

export function ghostCell(row: MatrixRow): string {
  const { status, provenRuns, measuredRuns, brokenRuns } = row.ghost;
  if (brokenRuns === 0) return "no broken runs";
  if (status === "caught") return `proven in ${provenRuns} of ${brokenRuns} broken runs`;
  if (measuredRuns > 0) return `measured in ${measuredRuns} runs, never proven`;
  return "not caught";
}

export function pbtFooter(view: MatrixView): string {
  const n = view.rows.length;
  const seed = view.seed === null ? "no seed recorded" : `seed ${view.seed}`;
  const runs = view.numRuns === null ? "runs not recorded" : `${view.numRuns} runs per property`;
  return `fast-check caught ${view.pbtCaught} of ${n} (${seed}, ${runs})`;
}

export function ghostFooter(view: MatrixView): string {
  return `Ghost Callers proved ${view.ghostCaught} of ${view.rows.length} in ${view.brokenRuns} broken-mode runs`;
}

export interface PbtMatrixProps {
  readonly view: MatrixView;
}

/** Collapsible PBT vs. Ghost Callers matrix. Pass and fail results only, no timing claim. */
export function PbtMatrix({ view }: PbtMatrixProps) {
  return (
    <details className="matrix">
      <summary>PBT vs. Ghost Callers</summary>
      <table className="matrix__table">
        <thead>
          <tr>
            <th scope="col">Planted bug</th>
            <th scope="col">Summary</th>
            <th scope="col">fast-check</th>
            <th scope="col">Ghost Callers</th>
          </tr>
        </thead>
        <tbody>
          {view.rows.map((row) => (
            <tr key={row.bugId}>
              <th scope="row">{`#${row.bugId} ${row.kind}`}</th>
              <td>{row.summary}</td>
              <td className={`matrix__cell matrix__cell--${row.pbt.status}`}>{pbtCell(row)}</td>
              <td className={`matrix__cell matrix__cell--${row.ghost.status}`}>{ghostCell(row)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="matrix__footer">{pbtFooter(view)}</p>
      <p className="matrix__footer">{ghostFooter(view)}</p>
    </details>
  );
}
