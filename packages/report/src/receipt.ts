import type { VisitTrace } from "@ghost-callers/callers";
import { pinMask, wireAmount } from "@ghost-callers/evidence";
import type { EvidenceItem } from "@ghost-callers/evidence";
import type { Haunting } from "@ghost-callers/guard";

const SIGN_OFF = "Found by Ghost Callers. No receipt, no haunting.";

/** A backtick fence longer than any backtick run in `text` (at least 3). */
function fenceFor(text: string): string {
  let longest = 0;
  for (const run of text.match(/`+/g) ?? []) {
    if (run.length > longest) longest = run.length;
  }
  return "`".repeat(Math.max(3, longest + 1));
}

function seconds(ms: number): string {
  return (ms / 1000).toFixed(1);
}

function quote(text: string): string {
  return text
    .split(/\r\n|\r|\n/)
    .map((line) => (line === "" ? ">" : `> ${line}`))
    .join("\n");
}

function oneLine(text: string): string {
  return text.replace(/\s*(?:\r\n|\r|\n)\s*/g, " ");
}

/**
 * The paste-ready GitHub issue for one proven haunting. Pure: built only from
 * the haunting and the trace, deterministic for the same inputs.
 */
export function formatBugReceiptMarkdown(haunting: Haunting, trace: VisitTrace): string {
  const pin = trace.goal.facts["pin"];
  const mask = (text: string): string => pinMask(text, pin);
  const items: readonly EvidenceItem[] = haunting.evidence;
  const first = items[0];

  const anchorIndex = first?.stepIndex;
  const anchor = trace.steps.find((s) => s.record.stepIndex === anchorIndex);
  const sessionId = anchor?.record.sessionId;

  const dialChain: string[] = [trace.serviceCode];
  if (anchor !== undefined) {
    for (const step of trace.steps) {
      if (step.record.sessionId !== sessionId) continue;
      if (step.record.stepIndex > anchor.record.stepIndex) continue;
      if (step.action.kind !== "input") continue;
      const input = step.action.input;
      dialChain.push(pin !== undefined && pin !== "" && input === pin ? "****" : input);
    }
  }

  const screen = mask(anchor?.record.screenText ?? "");
  const fence = fenceFor(screen);
  const elapsed = seconds(anchor?.record.elapsedSessionMs ?? 0);

  const lines: string[] = [];
  lines.push(first === undefined ? "## haunting" : `## ${first.kind}: ${mask(oneLine(first.summary))}`);
  lines.push("");
  lines.push(`- Caller: ${trace.personaId}`);
  lines.push(`- Phone number: ${trace.phoneNumber}`);
  lines.push(`- Service code: ${trace.serviceCode}`);
  lines.push(`- Seed: ${trace.seed}`);
  lines.push(`- Dial chain: ${dialChain.join(" → ")}`);
  lines.push(`- Elapsed session time: ${elapsed} s`);
  lines.push("");
  lines.push("Screen text:");
  lines.push("");
  lines.push(fence);
  lines.push(screen);
  lines.push(fence);
  lines.push("");
  lines.push("Evidence:");
  lines.push("");
  for (const item of items) {
    lines.push(`- ${item.id} ${item.kind}: ${mask(oneLine(item.summary))}`);
  }

  for (const item of items) {
    if (item.kind !== "double_charge") continue;
    lines.push("");
    lines.push("Ledger proof:");
    lines.push("");
    for (const debit of item.debits) {
      lines.push(
        `- ${debit.id}: ${wireAmount(debit.amountNaira)} to ${debit.recipientAccount} in session ${debit.sessionId}`,
      );
    }
  }

  lines.push("");
  lines.push("Caller's words");
  lines.push("");
  lines.push(quote(mask(haunting.complaint.text)));
  lines.push("");
  lines.push(SIGN_OFF);
  return lines.join("\n");
}
