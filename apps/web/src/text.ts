import type { VisitTrace } from "@ghost-callers/callers";
import { pinMask } from "@ghost-callers/evidence";
import type { SessionStatus } from "@ghost-callers/phone";

/** `pinMask` bound to the trace's `pin` fact. The identity when there is no (or an empty) PIN. */
export function maskFor(trace: VisitTrace): (text: string) => string {
  const pin = trace.goal.facts["pin"];
  return (text) => pinMask(text, pin);
}

const NAIRA_FORMAT = new Intl.NumberFormat("en-NG", {
  style: "currency",
  currency: "NGN",
  maximumFractionDigits: 0,
});

/**
 * `₦5,000`: naira sign, comma thousands, no space, no kobo. Normalized the same
 * way as the Report_Package's `nairaAmount` so ICU variants (an `NGN` code, a
 * no-break or narrow no-break space) all give the same string. Used outside the
 * LCD only; the wire and the LCD use `NGN 5,000`.
 */
export function uiNaira(naira: number): string {
  const formatted = NAIRA_FORMAT.format(naira).replace(/[\s\u00A0\u202F]/g, "");
  return formatted.startsWith("NGN") ? `₦${formatted.slice(3)}` : formatted;
}

export const STATUS_LABELS: Readonly<Record<"dropped" | "expired" | "failed", string>> = Object.freeze({
  dropped: "LINE DROPPED",
  expired: "SESSION EXPIRED",
  failed: "SERVICE ERROR",
});

/** The LCD label for a reply-less record; `""` for `open` and `ended`, which always carry a reply. */
export function statusLabel(status: SessionStatus): string {
  return status === "dropped" || status === "expired" || status === "failed" ? STATUS_LABELS[status] : "";
}
