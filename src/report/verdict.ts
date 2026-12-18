// Plain-language labels for people reading a report: how sure we are, and what the
// claim rests on. They are derived from status, method and level, never stored.

import type { Finding, Severity } from "../types.js";

export type Verdict = "confirmed" | "suspected" | "informational";

/** confirmed: the code (or a live run) shows it; suspected: a pattern match that a caller or framework may cancel out; informational: a hypothesis to check */
export function verdictOf(f: Finding): Verdict {
  const s = f.provenance.status;
  if (s === "observed" || s === "confirmed") return "confirmed";
  if (s === "inferred") return "suspected";
  return "informational";
}

/** What the claim rests on, in the words a creator would use. */
export function basisOf(f: Finding): string {
  const m = f.provenance.method;
  if (f.level === "C-live" || m === "live-run") return "seen in a live playtest";
  if (m === "economy-model" || f.level === "B-deterministic") return "calculated from numbers in your code";
  if (f.provenance.status === "hypothetical") return "a guess from names in your code";
  if (f.provenance.status === "inferred") return "a pattern match in your code";
  return "read directly from your code";
}

const SEV: Record<Severity, number> = { critical: 5, high: 4, medium: 3, low: 2, info: 1 };
const VERDICT: Record<Verdict, number> = { confirmed: 3, suspected: 2, informational: 1 };
const CATEGORY: Partial<Record<Finding["category"], number>> = { integrity: 3, "data-loss-risk": 2, "broken-reference": 1, "broken-mechanic": 1 };

/** Order by real impact: hypotheses last, then severity, then how sure we are, then exploits before data loss before broken references. */
export function byImpact(a: Finding, b: Finding): number {
  const ia = verdictOf(a) === "informational" ? 1 : 0;
  const ib = verdictOf(b) === "informational" ? 1 : 0;
  return ia - ib || SEV[b.severity] - SEV[a.severity] || VERDICT[verdictOf(b)] - VERDICT[verdictOf(a)] || (CATEGORY[b.category] ?? 0) - (CATEGORY[a.category] ?? 0) || a.title.localeCompare(b.title);
}
