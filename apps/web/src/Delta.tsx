import type { ExorcismDiff, ModeStats } from "./runs/stats.js";

/** Shown for a Bank_Mode with no committed runs. */
export const DELTA_MISSING = "\u2014";

export interface DeltaPair {
  readonly broken: string;
  readonly fixed: string;
}

export interface DeltaView {
  /** Proven hauntings, broken bank to fixed bank. */
  readonly hauntings: DeltaPair;
  /** Double debits, broken to fixed; null when neither mode measured them. */
  readonly doubleDebits: (DeltaPair & { readonly plural: boolean }) | null;
  /** `cleared/attempted` transfers of the fixed bank (the broken bank when no fixed runs); null without either. */
  readonly cleared: string | null;
  readonly brokenCode: string | null;
  readonly fixedCode: string | null;
}

const countText = (stats: ModeStats | null, read: (stats: ModeStats) => number | null): string => {
  if (stats === null) return DELTA_MISSING;
  const value = read(stats);
  return value === null ? "not measured" : String(value);
};

/** Every number comes from the diff; null when neither mode has runs. */
export function deltaView(diff: ExorcismDiff): DeltaView | null {
  const { broken, fixed } = diff;
  if (broken === null && fixed === null) return null;
  const measured = broken?.doubleDebits != null || fixed?.doubleDebits != null;
  const settled = fixed ?? broken;
  return {
    hauntings: { broken: countText(broken, (s) => s.hauntings), fixed: countText(fixed, (s) => s.hauntings) },
    doubleDebits: measured
      ? {
          broken: countText(broken, (s) => s.doubleDebits),
          fixed: countText(fixed, (s) => s.doubleDebits),
          plural: broken?.doubleDebits !== 1,
        }
      : null,
    cleared: settled === null ? null : `${settled.transfers.cleared}/${settled.transfers.attempted}`,
    brokenCode: broken?.serviceCode ?? null,
    fixedCode: fixed?.serviceCode ?? null,
  };
}

/** An arrow that reads aloud as "to". */
function To() {
  return (
    <>
      <span className="delta__arrow" aria-hidden="true">
        {"\u2192"}
      </span>
      <span className="sr-only"> to </span>
    </>
  );
}

export interface ExorcismDeltaProps {
  readonly diff: ExorcismDiff;
}

/** The Exorcism Diff folded into one before-and-after reading: broken bank to fixed bank. */
export function ExorcismDelta({ diff }: ExorcismDeltaProps) {
  const view = deltaView(diff);
  if (view === null) return null;
  const codes =
    view.brokenCode !== null && view.fixedCode !== null
      ? `broken ${view.brokenCode} to fixed ${view.fixedCode}`
      : "broken bank to fixed bank";
  const { doubleDebits } = view;
  return (
    <section className="delta" aria-label="Exorcism delta">
      <h2 className="eyebrow">Exorcism delta</h2>
      <p className="delta__headline" title={`Proven hauntings, ${codes}`}>
        <span className="sr-only">Proven hauntings: </span>
        <span className="delta__from">{view.hauntings.broken}</span>
        <To />
        <span className="delta__to">{view.hauntings.fixed}</span>
      </p>
      <p className="delta__summary">
        {doubleDebits === null ? (
          "double debits not measured"
        ) : (
          <>
            {`${doubleDebits.broken} ${doubleDebits.plural ? "double debits" : "double debit"} `}
            <To />
            {` ${doubleDebits.fixed}`}
          </>
        )}
        {view.cleared !== null && (
          <>
            <span className="delta__sep" aria-hidden="true">
              {" \u00b7 "}
            </span>
            <span className="sr-only">, </span>
            {`${view.cleared} cleared`}
          </>
        )}
      </p>
    </section>
  );
}
