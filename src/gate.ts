// An offline release checklist. Evaluate existing evidence only. No command execution.
import { Engine } from "./engine.js";
import type { OpResult } from "./ops.js";
import { conditionsOf } from "./engine.js";
import type { ExperimentRun, Finding, Journey, ProjectIndex, Severity } from "./types.js";
import { verificationOf } from "./report/verdict.js";
import { loadProfiles } from "./profiles/index.js";

const rank: Severity[] = ["critical", "high", "medium", "low", "info"];
export type GateOptions = { severity?: string; requireTests?: boolean; requireLive?: boolean; requireCritical?: boolean; requireAllProfiles?: boolean };
type Evidence = { findings: Finding[]; journeys: Journey[]; runs: ExperimentRun[]; staleRuns: string[]; index: ProjectIndex; dismissed?: Finding[] };

export function assess(input: Evidence, tests: string[], options: GateOptions = {}, profileErrors: string[] = []) {
  const minimum = options.severity ?? "high";
  const cutoff = rank.indexOf(minimum as Severity);
  if (cutoff < 0 || cutoff > 3) throw new Error("Choose critical, high, medium or low.");
  const gaps = input.index.unknowns.filter((s) => s.startsWith("Partial analysis:"));
  if (!input.index.stats.luauFiles) gaps.push("No Luau sources analysed.");
  if (profileErrors.length) gaps.push(`${profileErrors.length} profile(s) could not be loaded.`);
  const blockers = input.findings
    // Failed live runs are counted below. These two can also happen in a passed run.
    .filter((f) => (f.level !== "C-live" || f.rule === "live/slow-frames" || f.rule === "live/unreachable-control") && f.provenance.status !== "hypothetical" && rank.indexOf(f.severity) <= cutoff)
    .map((f) => ({ id: f.id, title: f.title, severity: f.severity, level: f.level, source: f.provenance.sources[0], retest: f.retest }));
  const stale = new Set(input.staleRuns);
  const latest = new Map<string, ExperimentRun>();
  const completedTests = new Set<string>();
  for (const r of input.runs) {
    if (stale.has(r.id) || r.status === "awaiting-observations" || Object.keys(r.validity.overrides ?? {}).length) continue;
    const live = r.level === "C-live";
    if (!live && (r.level !== "B-deterministic" || !r.observations.some((o) => o.source.startsWith("test:")))) continue;
    const key = JSON.stringify([r.journeyId, r.profileId, r.level, conditionsOf(r)]);
    // A blocked Studio attempt can have no observations. An inconclusive
    // retry cannot resolve a failure or provide new evidence of a pass.
    const prior = latest.get(key);
    if (live && prior && verificationOf(r).status === "NOT_VERIFIED") {
      const previous = verificationOf(prior).status;
      if (previous === "FAIL" || previous === "BLOCKED") continue;
    }
    latest.set(key, r);
  }
  const executed = [...latest.values()].map((run) => {
    const { status } = verificationOf(run);
    if (run.level === "B-deterministic" && status === "PASS") {
      for (const o of run.observations) if (o.source.startsWith("test:") && o.data?.passed === true) completedTests.add(o.source.slice(5));
    }
    return { id: run.id, journey: run.journeyId, profile: run.profileId, level: run.level, status, ...(conditionsOf(run) ? { conditions: conditionsOf(run) } : {}) };
  });
  const failures = executed.filter((r) => r.status === "FAIL" || r.status === "BLOCKED");
  const missingCommands = tests.filter((name) => !completedTests.has(name));
  const coverage = input.journeys.map((j) => {
    const evidence = executed.filter((e) => e.journey === j.id);
    const passed = (level: ExperimentRun["level"]) => evidence.filter((e) => e.level === level && e.status === "PASS").length;
    const missingProfiles = j.profiles.filter((id) => !evidence.some((r) =>
      r.level === "C-live" && r.status === "PASS" && r.profile === id));
    return { journey: j.id, missingProfiles, tested: passed("B-deterministic"), observed: passed("C-live"),
      failed: failures.filter((r) => r.journey === j.id).length,
      retest: `/playermind:experiment ${j.id} ${j.profiles[0] ?? "first-time"} --level C` };
  });
  if (options.requireTests) {
    if (!tests.length) gaps.push("No test commands configured.");
    for (const name of missingCommands) gaps.push(`Missing current passing test: ${name}`);
  }
  if (options.requireLive || options.requireAllProfiles) {
    if (!coverage.length) gaps.push("No live journeys available.");
    for (const row of coverage) {
      if (options.requireAllProfiles && row.missingProfiles.length) {
        for (const id of row.missingProfiles) gaps.push(`Missing Studio pass. Retest with /playermind:experiment ${row.journey} ${id} --level C`);
      } else if (!row.observed) gaps.push(`No current live pass. Retest with ${row.retest}`);
    }
  }
  const incomplete = gaps.length > 0;
  const contracts = input.index.contracts;
  for (const reason of contracts?.coverage?.reasons ?? []) gaps.push("UNKNOWN · " + reason);
  for (const w of contracts?.writes ?? []) if (w.unknown) gaps.push(
    `NOT_VERIFIED · ${w.file}:${w.line} · ${w.remote} → ${w.target} · server authorization unresolved${w.existsOnly ? ", the code only checks that the entry exists" : ""}`);
  for (const r of contracts?.receipts ?? []) if (r.observation === "unresolved") gaps.push(`Receipt NOT_VERIFIED · ${r.file}:${r.line}`);
  const p = contracts?.persistence;
  if (p && ((p.saves > 0 && p.shutdown === "missing") || p.shutdown === "no-write")) gaps.push(`Shutdown ${p.shutdown} · completion NOT_VERIFIED`);
  if (options.requireCritical) {
    for (const scenario of ["adversarial", "session-flow"] as const) {
      const required = input.journeys.filter(j => j.scenario === scenario);
      const detected = scenario === "adversarial" ? contracts?.remotes.handlers || contracts?.receipts?.length : p?.dataStores || p?.sessionLibrary;
      if (!required.length && detected) gaps.push(`No ${scenario} journey available · NOT_VERIFIED`);
      for (const j of required) if (!coverage.some(row => row.journey === j.id && row.observed)) {
        gaps.push(`${j.id} NOT_VERIFIED · record a current passing Studio test`);
      }
    }
    if (!contracts || !input.journeys.some(j => ["adversarial", "session-flow"].includes(j.scenario))) gaps.push("No critical journeys found · NOT_VERIFIED");
  }
  const decision = blockers.length || failures.length || gaps.length ? "HOLD" : "CLEAR";
  return { decision, minimum, blockers, incomplete, gaps, executed, failures, coverage, missingCommands, stale: stale.size,
    dismissed: (input.dismissed ?? []).filter((f) => rank.indexOf(f.severity) <= cutoff).map((f) => ({ id: f.id, title: f.title, severity: f.severity })) };
}

export async function opGate(root: string, opts: GateOptions = {}): Promise<OpResult> {
  const e = new Engine(root);
  const config = await e.requireInit();
  const result = assess(await e.frictionFindings(), config.tests.map((t) => t.name), opts, (await loadProfiles(e.ws)).errors);
  const lines = [
    `# Release gate · ${result.decision}`,
    `Threshold ${result.minimum}. ${result.blockers.length} findings, ${result.failures.length} failed or blocked runs, ${result.gaps.length} evidence gaps. ${result.stale} stale runs ignored.`,
    ...result.gaps.slice(0, 15).map((g) => "- " + g),
    ...result.blockers.slice(0, 15).map((b) => `- ${b.severity.toUpperCase()} [${b.level}] ${b.title}${b.source ? ` (${b.source.file}:${b.source.lineStart})` : ""}. ${b.retest}`),
    ...(result.dismissed.length ? [`Left out because the creator marked them wrong: ${result.dismissed.slice(0, 10).map((d) => `${d.severity.toUpperCase()} ${d.title}`).join("; ")}.`] : []),
    ...result.failures.slice(0, 15).map((r) => `- ${r.status} ${r.journey}/${r.profile} (${r.id})`),
    "", "## Passing profiles by journey",
    ...result.coverage.map((row) => `- ${row.journey} · tests ${row.tested}, Studio ${row.observed}, failed or blocked ${row.failed}`),
    "This checks local records and runs no tests. CLEAR means the selected conditions were met on the available evidence.",
  ];
  return { text: lines.join("\n"), data: result };
}
