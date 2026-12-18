// Counterfactual comparison: run the same offline journeys against a
// preserved baseline and a variant, then judge a stated hypothesis.
// It never checks out branches or edits files.

import * as path from "node:path";
import { Engine, EngineError } from "../engine.js";
import { analyzeProject, ProjectAnalysis, SourceFile } from "../analyze/project.js";
import { runStaticChecks } from "../checks/static.js";
import { proposeJourneys } from "../journeys/index.js";
import { loadProfiles } from "../profiles/index.js";
import { simulateEconomy, applyOverrides, Overrides, FORMULAS } from "../economy/simulate.js";
import { sourcesFromGit, sourcesFromDir, assertAllowedDir } from "./sources.js";
import { writeJsonAtomic } from "../util/fsSafe.js";
import { timestampId } from "../util/hash.js";
import type { Comparison, ExecutionLevel } from "../types.js";

export const METRICS = [
  "secondsToFirstItem",
  "actionsToFirstItem",
  "secondsToFirstReward",
  "itemsAffordableInSession",
  "maxGapRatio",
  "findingsHigh",
  "findingsTotal",
  "mechanicsCount",
] as const;
export type Metric = (typeof METRICS)[number];
type EconomyMetric = "secondsToFirstItem" | "actionsToFirstItem" | "secondsToFirstReward" | "itemsAffordableInSession" | "maxGapRatio";

export interface CompareOptions {
  /** "WORKTREE" (current files, default), a git revision, or "dir:<path>" */
  baseline?: string;
  variant?: string;
  /** parameter overrides applied to the variant's economy model */
  set?: Overrides;
  metric: Metric;
  expect: Comparison["hypothesis"]["expect"];
  hypothesisText?: string;
  profiles?: string[];
}

export async function snapshot(engine: Engine, spec: string): Promise<{ label: string; pa: ProjectAnalysis; files: SourceFile[] }> {
  const config = await engine.ws.config();
  let files: SourceFile[];
  let label: string;
  if (spec === "WORKTREE") {
    const r = await sourcesFromDir(engine.ws.root, config.exclude, config.maxFileBytes);
    files = r.files;
    label = "working tree";
  } else if (spec.startsWith("dir:")) {
    const dir = path.resolve(engine.ws.root, spec.slice(4));
    await assertAllowedDir(engine.ws.root, dir);
    const r = await sourcesFromDir(dir, config.exclude, config.maxFileBytes);
    files = r.files;
    label = `directory ${spec.slice(4)}`;
  } else {
    const r = await sourcesFromGit(engine.ws.root, spec, config.exclude, config.maxFileBytes);
    files = r.files;
    label = r.label;
  }
  const pa = await analyzeProject(engine.ws.root, files);
  return { label, pa, files };
}

export async function compare(engine: Engine, opts: CompareOptions): Promise<Comparison> {
  await engine.requireInit();
  if (!METRICS.includes(opts.metric)) throw new EngineError(`unknown metric ${opts.metric}. Use one of: ${METRICS.join(", ")}`);
  const baselineSpec = opts.baseline ?? (opts.set && !opts.variant ? "WORKTREE" : "HEAD");
  const variantSpec = opts.variant ?? "WORKTREE";
  const base = await snapshot(engine, baselineSpec);
  const vari = baselineSpec === variantSpec ? base : await snapshot(engine, variantSpec);
  const config = await engine.ws.config();
  const { profiles } = await loadProfiles(engine.ws);
  const wanted = (opts.profiles?.length ? opts.profiles : ["first-time", "casual", "progression"]).map((id) => {
    const p = profiles.find((x) => x.id === id);
    if (!p) throw new EngineError(`unknown profile ${id}`);
    return p;
  });

  const bFind = runStaticChecks(base.pa);
  const vFind = runStaticChecks(vari.pa);
  const bJ = proposeJourneys(base.pa.index, config);
  const vJ = proposeJourneys(vari.pa.index, config);
  const journeyIds = bJ.map((j) => j.id).filter((id) => vJ.some((v) => v.id === id));

  const bEco = base.pa.index.economy;
  let vEco = vari.pa.index.economy;
  if (opts.set && Object.keys(opts.set).length) {
    if (!vEco) throw new EngineError("cannot apply --set: the variant has no economy model");
    vEco = applyOverrides(vEco, opts.set);
  }

  const rows: Comparison["rows"] = [];
  const economyMetric = ["secondsToFirstItem", "actionsToFirstItem", "secondsToFirstReward", "itemsAffordableInSession", "maxGapRatio"].includes(opts.metric);
  let level: ExecutionLevel = "A-static";
  if (economyMetric) {
    if (!bEco || !vEco) {
      rows.push({ journeyId: "economy", profileId: "-", metric: opts.metric, baseline: bEco ? "model" : null, variant: vEco ? "model" : null });
    } else {
      level = "B-deterministic";
      for (const p of wanted) {
        const rb = simulateEconomy(bEco, p);
        const rv = simulateEconomy(vEco, p);
        rows.push({ journeyId: opts.metric === "maxGapRatio" || opts.metric === "itemsAffordableInSession" ? "J-progression" : opts.metric === "secondsToFirstReward" ? "J-first-reward" : "J-first-upgrade", profileId: p.id, metric: opts.metric, baseline: rb[opts.metric as EconomyMetric], variant: rv[opts.metric as EconomyMetric] });
      }
    }
  } else {
    const count = (fs: typeof bFind, sev?: boolean) => (sev ? fs.filter((f) => f.severity === "high" || f.severity === "critical").length : fs.length);
    const value = (which: "b" | "v") => {
      if (opts.metric === "findingsHigh") return count(which === "b" ? bFind : vFind, true);
      if (opts.metric === "findingsTotal") return count(which === "b" ? bFind : vFind);
      return (which === "b" ? base : vari).pa.index.mechanics.length;
    };
    rows.push({ journeyId: "project", profileId: "-", metric: opts.metric, baseline: value("b"), variant: value("v") });
  }

  // confounders: every changed analysed file, plus parameter overrides
  const bMap = new Map(base.files.map((f) => [f.path, f.sha256]));
  const vMap = new Map(vari.files.map((f) => [f.path, f.sha256]));
  const changed: string[] = [];
  for (const [p, h] of vMap) if (bMap.get(p) !== h) changed.push(bMap.has(p) ? `modified: ${p}` : `added: ${p}`);
  for (const p of bMap.keys()) if (!vMap.has(p)) changed.push(`removed: ${p}`);
  const confounders: string[] = [];
  if (changed.length > 1) confounders.push(`${changed.length} files differ between baseline and variant; the effect cannot be attributed to a single change.`, ...changed.slice(0, 20));
  else if (changed.length === 1) confounders.push(`Only one file differs (${changed[0]}).`);
  const lostJourneys = bJ.filter((j) => !journeyIds.includes(j.id)).map((j) => j.id);
  const newJourneys = vJ.filter((j) => !bJ.some((b) => b.id === j.id)).map((j) => j.id);
  if (lostJourneys.length) confounders.push(`Journeys no longer applicable in variant: ${lostJourneys.join(", ")}`);
  if (newJourneys.length) confounders.push(`New journeys in variant: ${newJourneys.join(", ")}`);
  if (bEco && vEco && bEco.rewardPerAction !== vEco.rewardPerAction && !(opts.set && "reward" in opts.set)) confounders.push(`Reward per action also changed (${bEco.rewardPerAction} -> ${vEco.rewardPerAction}).`);

  const { verdict, reasoning } = judge(rows, opts.expect);
  const limitations = [
    "This compares offline analysis of two snapshots. It does not show how real players would respond to the change.",
    ...(level === "B-deterministic" ? FORMULAS : ["Static metrics count detected code patterns; fewer findings does not mean a better game."]),
  ];
  if (opts.set) limitations.push("Variant uses parameter overrides on the economy model only; game code was not changed or run.");
  const cmp: Comparison = {
    id: timestampId("cmp"),
    createdAt: new Date().toISOString(),
    hypothesis: { metric: opts.metric, expect: opts.expect, ...(opts.hypothesisText ? { text: opts.hypothesisText.slice(0, 500) } : {}) },
    baseline: { label: base.label },
    variant: { label: vari.label + (opts.set ? " + overrides" : ""), ...(opts.set ? { overrides: opts.set } : {}) },
    rows,
    confounders,
    verdict,
    reasoning,
    level,
    limitations,
  };
  await writeJsonAtomic(engine.ws.p("comparisons", `${cmp.id}.json`), cmp);
  return cmp;
}

export function judge(rows: Comparison["rows"], expect: Comparison["hypothesis"]["expect"]): { verdict: Comparison["verdict"]; reasoning: string } {
  const numeric = rows.filter((r) => typeof r.baseline === "number" && typeof r.variant === "number") as { baseline: number; variant: number; profileId: string }[];
  if (numeric.length === 0) return { verdict: "cannot-determine", reasoning: "The metric could not be computed for both snapshots." };
  const dirs = numeric.map((r) => Math.sign(r.variant - r.baseline));
  const want = expect === "increase" ? 1 : expect === "decrease" ? -1 : null;
  const describe = numeric.map((r) => `${r.profileId}: ${r.baseline} -> ${r.variant}`).join(", ");
  if (expect === "no-change") {
    return dirs.every((d) => d === 0) ? { verdict: "supports", reasoning: `No change for any profile (${describe}).` } : { verdict: "rejects", reasoning: `Metric changed (${describe}).` };
  }
  if (expect === "change") {
    return dirs.every((d) => d !== 0) ? { verdict: "supports", reasoning: `Metric changed for every profile (${describe}).` } : dirs.every((d) => d === 0) ? { verdict: "rejects", reasoning: `No change (${describe}).` } : { verdict: "cannot-determine", reasoning: `Mixed results (${describe}).` };
  }
  if (dirs.every((d) => d === want)) return { verdict: "supports", reasoning: `Moved in the expected direction for every profile (${describe}).` };
  if (dirs.every((d) => d === -want! || d === 0)) return { verdict: "rejects", reasoning: `Did not move in the expected direction for any profile (${describe}).` };
  return { verdict: "cannot-determine", reasoning: `Mixed results across profiles (${describe}).` };
}
