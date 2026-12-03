import { isEvidenceKind } from "@ghost-callers/evidence";
import type { EvidenceItem, EvidenceKind } from "@ghost-callers/evidence";
import type { Complaint, Verdict } from "./types.js";

/**
 * Every kind is proven only by evidence of the same kind. `satisfies` forces
 * every EvidenceKind to appear, so a kind added to kinds.ts without an entry
 * here fails the typecheck.
 */
const PROVABLE_BY_SAME_KIND = {
  over_length: true,
  slow_reply: true,
  session_timeout: true,
  deep_menu: true,
  no_way_back: true,
  input_kills_session: true,
  unclear_confirmation: true,
  pin_exposed: true,
  double_charge: true,
  goal_not_completed: true,
} as const satisfies Record<EvidenceKind, true>;

function claimedKindOf(kind: string | null): string | null {
  if (kind === null) return null;
  const normalized = kind
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return normalized === "" ? null : normalized;
}

function isProvableKind(kind: string): kind is EvidenceKind {
  return isEvidenceKind(kind) && PROVABLE_BY_SAME_KIND[kind];
}

function uniqueInOrder(ids: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of ids) {
    if (!seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

function judge(
  complaint: Complaint,
  byId: ReadonlyMap<string, readonly EvidenceItem[]>,
): Verdict {
  const cited = uniqueInOrder(complaint.cites);

  // Row 1
  if (cited.length === 0) {
    return { complaint, verdict: "whisper", rule: 1, reason: "cites no measurement" };
  }

  // Row 2
  const measured = cited.filter((id) => byId.has(id));
  if (measured.length === 0) {
    const verb = cited.length === 1 ? "was" : "were";
    return {
      complaint,
      verdict: "whisper",
      rule: 2,
      reason: `cites ${cited.join(", ")}, which ${verb} never measured`,
    };
  }

  // Row 3
  const claimed = claimedKindOf(complaint.kind);
  if (claimed === null || !isProvableKind(claimed)) {
    const label = claimed === null ? "unspecified" : claimed.replace(/_/g, " ");
    return { complaint, verdict: "whisper", rule: 3, reason: `'${label}' isn't measurable` };
  }

  // Rows 4 and 5
  const matching: EvidenceItem[] = [];
  for (const id of measured) {
    for (const item of byId.get(id) ?? []) {
      if (item.kind === claimed) matching.push(item);
    }
  }
  if (matching.length === 0) {
    const items = measured.map((id) => `${id} (${byId.get(id)?.[0]?.kind ?? "unknown"})`);
    const verb = measured.length === 1 ? "doesn't" : "don't";
    return {
      complaint,
      verdict: "whisper",
      rule: 4,
      reason: `cites ${items.join(", ")}, which ${verb} show ${claimed}`,
    };
  }
  return { complaint, verdict: "haunting", rule: 5, evidence: matching };
}

/**
 * One Verdict per complaint, in order. Pure: reads only `cites` and `kind`
 * (never `text`), mutates nothing and creates no evidence.
 */
export function applyGuard(
  complaints: readonly Complaint[],
  evidence: readonly EvidenceItem[],
): readonly Verdict[] {
  const byId = new Map<string, EvidenceItem[]>();
  for (const item of evidence) {
    const list = byId.get(item.id);
    if (list) list.push(item);
    else byId.set(item.id, [item]);
  }
  return complaints.map((complaint) => judge(complaint, byId));
}
