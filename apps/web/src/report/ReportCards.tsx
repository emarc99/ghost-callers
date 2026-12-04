import { useEffect, useRef, useState } from "react";
import type { VisitTrace } from "@ghost-callers/callers";
import { pinMask } from "@ghost-callers/evidence";
import type { Haunting, Whisper } from "@ghost-callers/guard";
import { formatBugReceiptMarkdown } from "@ghost-callers/report";
import type { Ending } from "@ghost-callers/report";
import { useSound } from "../audio/SoundContext.js";
import { UI_CONFIG } from "../config.js";
import { maskFor } from "../text.js";

/** The part of `navigator.clipboard` the cards use. A plain object in tests. */
export interface ClipboardLike {
  writeText(text: string): Promise<void>;
}

export type CopyResult =
  | { readonly status: "copied" }
  | { readonly status: "unavailable" | "failed"; readonly markdown: string };

/**
 * Builds the Bug_Receipt once, then writes it to the clipboard exactly once.
 * Never rejects: a missing clipboard gives `unavailable`, a rejected (or throwing)
 * write gives `failed`, both with the Markdown for the manual-copy text area.
 */
export async function copyBugReceipt(
  haunting: Haunting,
  trace: VisitTrace,
  clipboard: ClipboardLike | undefined,
): Promise<CopyResult> {
  const markdown = formatBugReceiptMarkdown(haunting, trace);
  if (clipboard === undefined) return { status: "unavailable", markdown };
  try {
    await clipboard.writeText(markdown);
    return { status: "copied" };
  } catch {
    return { status: "failed", markdown };
  }
}

type CopyView =
  | { readonly kind: "idle" }
  | { readonly kind: "copied" }
  | { readonly kind: "manual"; readonly markdown: string };

export interface HauntingCardProps {
  readonly haunting: Haunting;
  /** The run's trace: source of the PIN fact for masking and of the receipt's dial chain. */
  readonly trace: VisitTrace;
  /** `navigator.clipboard`, which may be undefined (insecure context, old browser). */
  readonly clipboard: ClipboardLike | undefined;
}

/** A proven haunting: heading, the caller's words, one receipt line per measurement, Copy Bug Receipt. */
export function HauntingCard({ haunting, trace, clipboard }: HauntingCardProps) {
  const { withGesture } = useSound();
  const mask = maskFor(trace);
  const [view, setView] = useState<CopyView>({ kind: "idle" });
  const mounted = useRef(true);
  const manual = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // `Copied` goes back to the button label after the feedback time.
  useEffect(() => {
    if (view.kind !== "copied") return undefined;
    const id = setTimeout(() => setView({ kind: "idle" }), UI_CONFIG.copyFeedbackMs);
    return () => clearTimeout(id);
  }, [view]);

  // The fallback text area appears pre-selected so one Ctrl+C copies the whole receipt.
  const manualMarkdown = view.kind === "manual" ? view.markdown : null;
  useEffect(() => {
    if (manualMarkdown === null) return;
    manual.current?.focus();
    manual.current?.select();
  }, [manualMarkdown]);

  const onCopy = withGesture(() => {
    void copyBugReceipt(haunting, trace, clipboard).then((result) => {
      if (!mounted.current) return;
      setView(result.status === "copied" ? { kind: "copied" } : { kind: "manual", markdown: result.markdown });
    });
  });

  const first = haunting.evidence[0];
  const heading = first === undefined ? "Proven haunting" : `Proven haunting · ${first.kind}`;

  return (
    <article className="card card--haunting" aria-label={heading}>
      <h3 className="card__heading">{heading}</h3>
      <p className="card__words">{mask(haunting.complaint.text)}</p>
      <ul className="card__receipts">
        {haunting.evidence.map((item) => (
          <li key={item.id} className="card__receipt">
            {`${item.id} ${item.kind}: ${mask(item.summary)}`}
          </li>
        ))}
      </ul>
      <button type="button" className="card__copy" data-state={view.kind} onClick={onCopy}>
        {view.kind === "copied" ? "Copied" : "Copy Bug Receipt"}
      </button>
      {view.kind === "manual" && (
        <textarea
          ref={manual}
          className="card__manual"
          aria-label="Bug receipt Markdown"
          readOnly
          rows={12}
          value={view.markdown}
        />
      )}
    </article>
  );
}

export interface WhisperCardProps {
  readonly whisper: Whisper;
  /** The run's `pin` fact, or undefined when it has none. */
  readonly pin: string | undefined;
}

/** An unproven whisper: greyed, never hidden, with the reason the guard set it aside. */
export function WhisperCard({ whisper, pin }: WhisperCardProps) {
  const mask = (text: string): string => pinMask(text, pin);
  return (
    <article className="card card--whisper" aria-label="Unproven whisper">
      <h3 className="card__heading">Unproven whisper</h3>
      <p className="card__words">{mask(whisper.complaint.text)}</p>
      <p className="card__claimed">{`claimed: ${whisper.complaint.kind ?? "no kind"}`}</p>
      <p className="card__reason">{`Set aside: ${mask(whisper.reason)}`}</p>
    </article>
  );
}

export interface EndingCardProps {
  readonly ending: Ending;
  /** Names the tombstone for assistive technology. */
  readonly personaName: string;
  /** The run's `pin` fact. Masks the Ending's text again (a no-op on an already masked Ending). */
  readonly pin?: string | undefined;
}

/** The run's own outcome: a rising tombstone, the exorcised stamp with its rest line, or a neutral line. */
export function EndingCard({ ending, personaName, pin }: EndingCardProps) {
  const mask = (text: string): string => pinMask(text, pin);
  switch (ending.kind) {
    case "tombstone":
      return (
        <section className="card tombstone tombstone--rise" aria-label={`Tombstone of ${personaName}`}>
          <p className="tombstone__epitaph">{mask(ending.epitaph)}</p>
        </section>
      );
    case "exorcised":
      return (
        <section className="card card--rest" aria-label="Exorcised">
          <p className="card__stamp">{mask(ending.stamp)}</p>
          <p className="card__rest">{mask(ending.restLine)}</p>
        </section>
      );
    case "inconclusive":
      return (
        <section className="card card--neutral" aria-label="Inconclusive">
          <p>{mask(ending.line)}</p>
        </section>
      );
  }
}
