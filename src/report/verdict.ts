// Plain-language labels for people reading a report: how sure we are, and what the
// claim rests on. They are derived from status, method and level, never stored.

import type { ExperimentRun, Finding, Severity } from "../types.js";

/** Method of a finding that a rehearsal showed: the game's code ran, but not in Studio. */
export const SIMULATED = "simulated-run";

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
  if (m.includes(SIMULATED)) return "happened when your code ran in the simulated Roblox";
  if (m === "economy-model" || f.level === "B-deterministic") return "calculated from numbers in your code";
  if (f.provenance.status === "hypothetical") return "a guess from names in your code";
  if (f.provenance.status === "inferred") return "a pattern match in your code";
  return "read directly from your code";
}

const SEV: Record<Severity, number> = { critical: 5, high: 4, medium: 3, low: 2, info: 1 };
const VERDICT: Record<Verdict, number> = { confirmed: 3, suspected: 2, informational: 1 };
const CATEGORY: Partial<Record<Finding["category"], number>> = { integrity: 3, "data-loss-risk": 2, "broken-reference": 1, "broken-mechanic": 1 };

/** Order by real impact: hypotheses last, then severity, then how sure we are, then exploits before data loss before broken references. */
/** Highest first: informational findings always come last. */
export const tier = (f: Finding) => (verdictOf(f) === "informational" ? 0 : 100) + SEV[f.severity];
export function byImpact(a: Finding, b: Finding): number {
  const ia = verdictOf(a) === "informational" ? 1 : 0;
  const ib = verdictOf(b) === "informational" ? 1 : 0;
  return ia - ib || SEV[b.severity] - SEV[a.severity] || VERDICT[verdictOf(b)] - VERDICT[verdictOf(a)] || (CATEGORY[b.category] ?? 0) - (CATEGORY[a.category] ?? 0) || a.title.localeCompare(b.title);
}

// ---- certainty and test status ----
//
// Two fixed vocabularies, so a report never makes a hypothesis look like a bug
// or a calculation look like a test that ran.

/** How sure playermind is that a finding is a real problem. */
export type Certainty = "CONFIRMED" | "LIKELY" | "POTENTIAL" | "NOT_VERIFIED";

export const CERTAINTY_MEANING: Record<Certainty, string> = {
  CONFIRMED: "the code (or a live run) shows it directly and the rule is precise",
  LIKELY: "a precise reading of the code, or a pattern match the rule is confident about; a caller or framework could still cancel it out",
  POTENTIAL: "a pattern match that is often wrong on real games; check it before acting",
  NOT_VERIFIED: "the available evidence cannot establish this property",
};

export function certaintyOf(f: Finding): Certainty {
  const { status, confidence } = f.provenance;
  if (status === "hypothetical" || (status === "inferred" && (f.rule === "monetization/receipt-durability-unverified" || f.rule === "data/shutdown-save-unverified"))) return "NOT_VERIFIED";
  if (status === "observed") return "CONFIRMED";
  if (status === "confirmed") return confidence === "high" ? "CONFIRMED" : "LIKELY";
  return confidence === "low" ? "POTENTIAL" : "LIKELY";
}

/** Where the evidence for a finding comes from: never "tested" unless something actually ran. */
export function checkedBy(f: Finding): "live playtest" | "simulated run" | "calculation" | "static reading" {
  if (f.level === "C-live" || f.provenance.method === "live-run") return "live playtest";
  if (f.provenance.method.includes(SIMULATED)) return "simulated run";
  if (f.level === "B-deterministic" || f.provenance.method === "economy-model") return "calculation";
  return "static reading";
}

/** Status of a run as a test. PASS and FAIL only when something was executed: test commands or a live playtest. */
export type TestStatus = "PASS" | "FAIL" | "BLOCKED" | "NOT_VERIFIED";

export interface RunVerification {
  status: TestStatus;
  /** what the status rests on, and what the offline outcome said when nothing ran */
  basis: string;
}

export function verificationOf(r: ExperimentRun): RunVerification {
  if (r.level === "C-live") {
    if (r.status === "awaiting-observations") return { status: "NOT_VERIFIED", basis: "live run started, no result recorded yet" };
    if (r.outcome === "not-run") return { status: "BLOCKED", basis: "the live run could not be carried out" };
    if (!r.observations.some((o) => o.status === "observed")) return { status: "NOT_VERIFIED", basis: "no live observations recorded" };
    if (r.outcome === "pass") return { status: "PASS", basis: "live playtest in Roblox Studio" };
    if (r.outcome === "fail") return { status: "FAIL", basis: "live playtest in Roblox Studio" };
    return { status: "NOT_VERIFIED", basis: "live playtest without a clear result" };
  }
  const tests = r.observations.filter((o) => o.source.startsWith("test:"));
  if (tests.length) {
    const d = (o: (typeof tests)[number]) => (o.data ?? {}) as { passed?: boolean; exitCode?: number | null; timedOut?: boolean };
    // older runs only have the summary text
    const started = (o: (typeof tests)[number]) => (d(o).exitCode !== undefined ? d(o).exitCode !== null || d(o).timedOut === true : !/\(exit null/.test(o.summary));
    const passed = (o: (typeof tests)[number]) => {
      const result = d(o);
      if (result.timedOut || (result.exitCode !== undefined && result.exitCode !== 0)) return false;
      return result.passed !== undefined ? result.passed === true : o.summary.startsWith("PASSED");
    };
    const n = tests.length;
    if (tests.some((o) => !started(o))) return { status: "BLOCKED", basis: `${tests.filter((o) => !started(o)).length} of ${n} test command(s) could not start` };
    if (tests.every(passed)) return { status: "PASS", basis: `${n} test command(s) ran and passed` };
    return { status: "FAIL", basis: `${tests.filter((o) => !passed(o)).length} of ${n} test command(s) failed or timed out` };
  }
  const what = r.level === "B-deterministic" ? "economy calculation" : "code reading";
  if (r.outcome === "not-run") return { status: "BLOCKED", basis: "nothing could be run" };
  return { status: "NOT_VERIFIED", basis: `nothing was executed; the ${what} says ${r.outcome}` };
}
