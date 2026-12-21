// Compare offline estimates and actual evidence on the same scan.
import { Engine } from "./engine.js";
import { assess } from "./gate.js";
import { loadProfiles } from "./profiles/index.js";
import { esc } from "./report/html.js";
import { timestampId } from "./util/hash.js";
import { writeTextAtomic } from "./util/fsSafe.js";
import type { OpResult } from "./ops.js";
import type { ExperimentRun, Journey } from "./types.js";

export interface MatrixOptions {
  journeys?: string[];
  profiles?: string[];
  report?: boolean;
  signal?: AbortSignal;
}

function check(values: string[] | undefined, available: string[], label: string) {
  if (values === undefined) return;
  if (!values.length || values.length > 128 || new Set(values).size !== values.length || values.some((id) => !available.includes(id))) {
    throw new Error(`Choose distinct, available ${label} IDs. Available: ${available.slice(0, 40).join(", ")}`);
  }
}

function describe(run: ExperimentRun, journey: Journey, executed: ReturnType<typeof assess>["executed"]) {
  const relevant = executed.filter((e) => e.journey === run.journeyId && e.profile === run.profileId);
  // A pair can have current runs on several devices or player counts. Show the worst one.
  const evidence = (level: ExperimentRun["level"]) => (["FAIL", "BLOCKED", "PASS"] as const).find((s) => relevant.some((r) => r.level === level && r.status === s)) ?? "NOT_VERIFIED";
  const observation = run.observations.find((o) => o.data?.findingId && /^(HIGH|CRITICAL)/.test(o.summary))
    ?? run.observations.find((o) => o.source === "economy-model" || o.source === "code-contract");
  return {
    journey: run.journeyId, profile: run.profileId, level: run.level,
    estimate: run.outcome === "fail" ? "risk" : run.outcome === "pass" ? "supported" : "unknown",
    confidence: run.confidence, reason: (observation?.summary ?? journey.unknowns[0] ?? "Needs a direct test.").slice(0, 320),
    firstItemSeconds: typeof run.metrics.secondsToFirstItem === "number" ? run.metrics.secondsToFirstItem : null,
    tests: evidence("B-deterministic"), studio: evidence("C-live"),
    retest: `/playermind:experiment ${run.journeyId} ${run.profileId} --level C`,
  };
}

type Row = ReturnType<typeof describe>;
const note = "A = code, B = model. Estimates are synthetic. Test and Studio results come only from current saved evidence.";
const label = (n: number | null) => n === null ? "—" : n.toFixed(1) + " s";

function render(rows: Row[], warnings: string[]) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>PlayerMind · Journey matrix</title><style>
*{box-sizing:border-box}body{background:#f1f5f6;color:#122c3a;font:15px/1.5 system-ui;margin:0}main{width:min(1360px,95%);margin:28px auto}
header{background:#102e3a;color:white;padding:22px;border-radius:14px}h1{margin:0}header b{color:#7ee9cc}
div{overflow:auto;background:white;border-radius:12px}table{border-collapse:collapse;font-variant-numeric:tabular-nums;width:100%}
th,td{text-align:left;vertical-align:top;padding:12px;border-bottom:1px solid #dae2e5;overflow-wrap:anywhere;min-width:110px}
th{background:#dfecef}td:last-child{min-width:270px}code{display:block;color:#465a6a;margin-top:8px}
.risk,.FAIL,.BLOCKED,aside{color:#992911;background:#fff0dd}aside{padding:10px}.PASS{background:#def7ee;color:#006651}
@media print{body{font-size:10px}div{overflow:visible}td,th,td:last-child{min-width:0;padding:4px}tr{break-inside:avoid}}
</style></head><body><main><header><b>PlayerMind / Offline review</b><h1>Journey matrix</h1>${note}</header>
${warnings.map((w) => `<aside>${esc(w)}</aside>`).join("")}
<p>${rows.length} pairs · ${rows.filter((r) => r.estimate === "risk").length} risks · ${rows.filter((r) => r.studio === "PASS").length} current Studio passes. Time to first purchase uses the model.</p>
<div><table><thead><tr>${["Journey","Profile","Estimate","First item","Tests","Studio","Evidence and retest"].map((h) => `<th scope="col">${h}</th>`).join("")}</tr></thead><tbody>
${rows.map((r) => `<tr><th scope="row">${esc(r.journey)}</th><td>${esc(r.profile)}</td><td class="${r.estimate}">${r.level[0]} · ${r.estimate}<br>${r.confidence}</td><td>${label(r.firstItemSeconds)}</td><td class="${r.tests}">${r.tests}</td><td class="${r.studio}">${r.studio}</td><td>${esc(r.reason)}<code>${esc(r.retest)}</code></td></tr>`).join("")}
</tbody></table></div></main></body></html>`;
}

export async function opMatrix(root: string, opts: MatrixOptions = {}): Promise<OpResult> {
  const engine = new Engine(root);
  const snapshot = await engine.current();
  const { journeys, index } = snapshot;
  const { profiles, errors } = await loadProfiles(engine.ws);
  check(opts.journeys, journeys.map((j) => j.id), "journey");
  check(opts.profiles, profiles.map((p) => p.id), "profile");
  const selected = journeys.filter((j) => !opts.journeys || opts.journeys.includes(j.id));
  const pairs = selected.flatMap((j) => (opts.profiles ?? j.profiles).map((profileId) => ({ journeyId: j.id, profileId })));
  if (!pairs.length) throw new Error("No grounded journeys. Review the project scan.");
  const previews = await engine.previewBatch(snapshot, profiles, pairs, opts.signal);
  const runs = await engine.listRuns();
  const staleRuns = runs.filter((r) => !engine.checkValidity(r.validity, index, profiles, r.profileId).valid).map((r) => r.id);
  const { executed } = assess({ ...snapshot, findings: [], runs, staleRuns }, []);
  const rows = previews.map((run) => describe(run, selected.find((j) => j.id === run.journeyId)!, executed));
  const warnings = index.unknowns.filter((s) => s.startsWith("Partial analysis:"));
  if (errors.length) warnings.push(`${errors.length} invalid profile(s). Run doctor.`);
  const risks = rows.filter((r) => r.estimate === "risk").length;
  const lines = [`${rows.length} pairs, ${risks} estimated risks. ${note}`, ...warnings.slice(0, 4),
    "Journey · profile · estimate · first item · tests / Studio",
    ...rows.slice(0, 32).map((r) => `${r.journey} · ${r.profile} · ${r.level[0]} ${r.estimate} · ${label(r.firstItemSeconds)} · ${r.tests} / ${r.studio}`)];
  if (rows.length > 32) lines.push("Showing 32 pairs. Filter the selection or request the full HTML report.");
  let report: string | undefined;
  if (opts.report) {
    opts.signal?.throwIfAborted();
    const name = timestampId("matrix") + ".html";
    await engine.ws.assertSafe();
    await writeTextAtomic(engine.ws.p("reports", name), render(rows, warnings));
    report = ".playermind/reports/" + name;
    lines.push("Saved " + report);
  }
  return { text: lines.join("\n"), data: { rows, risks, warnings, report } };
}
