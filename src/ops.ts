// High-level operations shared by the CLI and the MCP server. Each returns
// compact text for Claude plus structured data for programs.

import { studioAvailable } from "./studio/project.js";
import { overview, shortJourneys, shortMechanic } from "./report/brief.js";
import { assess } from "./gate.js";
import { timestampId } from "./util/hash.js";
import { stripControl } from "./util/redact.js";
import * as path from "node:path";
import { promises as fs } from "node:fs";
import { Engine, EngineError, FindingsFile, LevelRequest } from "./engine.js";
import { compare, CompareOptions, METRICS, Metric } from "./compare/index.js";
import { loadProfiles, saveProfile } from "./profiles/index.js";
import { indexSummary, frictionMarkdown, runMarkdown, comparisonMarkdown, findingLine, where, LEVEL_LEGEND } from "./report/markdown.js";
import { renderFrictionHtml } from "./report/html.js";
import { writeTextAtomic, readJson, exists, readFileNoFollow } from "./util/fsSafe.js";
import { isGitRepo } from "./compare/sources.js";
import { isTrusted, testsHash, trustTests, revokeTests, describeCommands, trustFilePath } from "./checks/trust.js";
import { ENGINE_VERSION } from "./version.js";
import { listSnapshots, diffStored, clearHistory, diffMarkdown } from "./history/index.js";
import type { Comparison, Outcome } from "./types.js";
import type { Overrides } from "./economy/simulate.js";

export interface OpResult {
  tools?: string[];
  images?: { type: "image"; mimeType: "image/png"; data: string }[];
  text: string;
  data?: unknown;
}

export async function opInit(root: string, brief = false): Promise<OpResult> {
  const e = new Engine(root);
  const { created } = await e.ws.init();
  const r = await e.analyze();
  return {
    text: brief ? `${created.length ? "Initialised" : "Refreshed"} .playermind/ · Game type: ${r.index.gameType.type} (${r.index.gameType.confidence}) · ${r.index.stats.luauFiles} Luau · ${r.findings.length} findings${r.index.unknowns.some((u) => u.startsWith("Partial analysis:")) ? " · INCOMPLETE" : ""}` : [
      created.length ? `Created: ${created.join(", ")}` : "playermind was already initialised; refreshed the index.",
      "Analysis data stays in .playermind/. No telemetry. Automatic release checks are optional and separate from project analysis.",
      `Indexed ${r.index.stats.filesScanned} files (${r.index.stats.luauFiles} Luau), excluded ${r.index.excluded.length}.`,
      `Game type: ${r.index.gameType.type} (${r.index.gameType.confidence}). Mechanics: ${r.index.mechanics.length}. Findings: ${r.findings.length}. Journeys: ${r.journeys.length}.`,
      "Next: /playermind:start analyze for the full picture, or /playermind:experiment journeys to pick what to test.",
    ].join("\n"),
    data: { created, stats: r.index.stats },
  };
}

export async function opAnalyze(root: string, opts: { force?: boolean; brief?: boolean } = {}): Promise<OpResult> {
  const e = new Engine(root);
  const r = await e.analyze(opts);
  const top = r.findings.slice(0, 8).map((f) => `- ${findingLine(f)}`);
  let since = "";
  if (r.recorded) {
    const d = await diffStored(e.ws).catch(() => null);
    if (d) since = `\n\nSince the previous different scan (${d.from.at.slice(0, 16).replace("T", " ")} UTC): ${d.introduced.length} new finding(s)${d.returned.length ? `, ${d.returned.length} of them back after a fix` : ""}, ${d.fixed.length} gone; ${d.files.added.length} file(s) added, ${d.files.removed.length} removed, ${d.files.changed.length} changed. Details: /playermind:verify history.`;
  }
  return {
    text: opts.brief ? overview(r) + since : `${indexSummary(r.index, r.journeys)}\n\n## Top static findings (${r.findings.length} total; /playermind:start friction for the full map)\n${top.join("\n") || "- none"}${since}`,
    data: { gameType: r.index.gameType, mechanics: r.index.mechanics.length, findings: r.findings.length, journeys: r.journeys.map((j) => j.id) },
  };
}

export async function opQuery(root: string, q: { kind?: string; text?: string; file?: string; offset?: number; limit?: number; brief?: boolean }): Promise<OpResult> {
  const e = new Engine(root);
  const offset = q.offset ?? 0, limit = q.limit ?? 40;
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
    throw new Error("Use a nonnegative offset and a limit from 1 to 100.");
  }
  const { index } = await e.current();
  const text = q.text?.toLowerCase();
  const hits = index.mechanics.filter((m) =>
    (!q.kind || m.kind === q.kind) &&
    (!text || m.name.toLowerCase().includes(text) || (m.detail ?? "").toLowerCase().includes(text)) &&
    (!q.file || m.provenance.sources.some((s) => s.file === q.file)),
  );
  const page = hits.slice(offset, offset + limit);
  const rows = page.map((m) => q.brief ? `${m.kind}: ${shortMechanic(m)}`
    : `${m.id} | ${m.kind} | ${m.name} | ${m.provenance.status}/${m.provenance.confidence} via ${m.provenance.method} | ${m.provenance.sources.slice(0, 4).map(where).join(", ")}`);
  if (!hits.length) rows.push("No mechanics match. Try a broader query or rerun /playermind:start analyze.");
  else if (!page.length) rows.push(`Offset past ${hits.length} matches.`);
  else if (offset + page.length < hits.length) rows.push(`${hits.length} matches. Next offset ${offset + page.length}.`);
  if (index.unknowns.some((u) => u.startsWith("Partial analysis:"))) rows.unshift("INCOMPLETE scan. See analyze.");
  return { text: rows.join("\n"), data: q.limit === undefined && q.offset === undefined ? hits.slice(0, 100) : page };
}

export async function opJourneys(root: string, brief = false): Promise<OpResult> {
  const e = new Engine(root);
  const r = await e.current();
  if (brief) return { text: shortJourneys(r.journeys), data: r.journeys };
  const { profiles } = await loadProfiles(e.ws);
  const lines = [`${r.journeys.length} journeys grounded in this project's code. ${LEVEL_LEGEND}`, ""];
  for (const j of r.journeys) {
    lines.push(`## ${j.id}: ${j.title}`);
    lines.push(`Why: ${j.rationale}`);
    lines.push(`Profiles: ${j.profiles.join(", ")} | Runnable at: ${j.levels.join(", ")}`);
    for (const s of j.steps) lines.push(`  ${s.n}. ${s.intent} -> expect: ${s.expect}${s.evidence.length ? ` (evidence: ${s.evidence.slice(0, 3).join(", ")})` : " (no code evidence)"}`);
    for (const u of j.unknowns) lines.push(`  unknown: ${u}`);
    lines.push("");
  }
  lines.push(`Profiles available: ${profiles.map((p) => `${p.id}${p.builtin ? "" : " (custom)"}`).join(", ")}`);
  return { text: lines.join("\n"), data: r.journeys };
}

export async function opProfiles(root: string, add?: unknown): Promise<OpResult> {
  const e = new Engine(root);
  await e.requireInit();
  if (add !== undefined) {
    const p = await saveProfile(e.ws, add);
    return { text: `Saved profile ${p.id} to .playermind/profiles/${p.id}.json`, data: p };
  }
  const { profiles, errors } = await loadProfiles(e.ws);
  const lines = profiles.map((p) => `- ${p.id}${p.builtin ? "" : " (custom)"}: ${p.name}. ${p.summary} [pace ${p.params.actionsPerMinute}/min, patience ${p.params.patienceSeconds}s, session ${p.params.sessionMinutes}min]`);
  if (errors.length) lines.push("", "Profile errors:", ...errors.map((x) => `- ${x}`));
  lines.push("", "Profiles are editable test configurations, not models of real people.");
  return { text: lines.join("\n"), data: profiles };
}

export async function opExperiment(root: string, o: { journeyId: string; profileId: string; level?: LevelRequest; overrides?: Overrides; allowExec?: boolean; fresh?: boolean; brief?: boolean; signal?: AbortSignal; device?: import("./experiments/playtest.js").Device; players?: number }): Promise<OpResult> {
  const e = new Engine(root);
  const res = await e.experiment(o);
  let text = runMarkdown(res.run, res.reused, o.brief && !o.allowExec);
  if (res.plan) {
    const p = res.plan;
    text += `\n\n## Live protocol (follow with the Roblox Studio MCP tools, then record)\nPrerequisites:\n${p.prerequisites.map((x) => `- ${x}`).join("\n")}\nRules:\n${p.rules.map((x) => `- ${x}`).join("\n")}\nSteps:\n${p.steps
      .map((s) => `${s.n}. ${s.intent} | needs: ${s.capability} | tools: ${s.suggestedTools.join(", ")} | observe: ${s.observe}${s.probe ? `\n   probe (Server datamodel, read-only):\n${s.probe.split("\n").map((l) => `     ${l}`).join("\n")}` : ""}`)
      .join("\n")}\nWhen done: playermind_finish_run with run_id=${res.run.id}.`;
  }
  return { text, data: { run: res.run, reused: res.reused, plan: res.plan } };
}

export async function opObserve(root: string, runId: string, obs: { source: string; summary: string; data?: Record<string, unknown>; status?: "observed" | "inferred" }): Promise<OpResult> {
  const e = new Engine(root);
  const run = await e.recordObservation(runId, obs);
  return { text: `Recorded observation #${run.observations.length} on ${runId}.`, data: { count: run.observations.length } };
}

export async function opFinish(root: string, runId: string, outcome: Outcome, notes?: string, metrics?: Record<string, number | string>): Promise<OpResult> {
  const e = new Engine(root);
  const run = await e.finishRun(runId, outcome, notes, metrics);
  return { text: runMarkdown(run), data: run };
}

export async function opCompare(root: string, o: CompareOptions): Promise<OpResult> {
  const e = new Engine(root);
  const c = await compare(e, o);
  return { text: comparisonMarkdown(c), data: c };
}

export async function opFriction(root: string, opts: { html?: boolean } = {}): Promise<OpResult> {
  const e = new Engine(root);
  await e.requireInit();
  const { findings, index, runs, journeys, profiles, staleRuns, dismissed } = await e.frictionFindings();
  const name = path.basename(e.ws.root);
  const gate = assess({ findings, index, runs, journeys, staleRuns, dismissed }, (await e.ws.config()).tests.map((t) => t.name), {}, (await loadProfiles(e.ws)).errors);
  const md = frictionMarkdown(findings, index, runs, name, staleRuns) +
    `\n## Default release gate · ${gate.decision}\n\n${gate.blockers.length} high or critical findings, ${gate.failures.length} failed or blocked runs, ${gate.gaps.length} evidence gaps. Coverage is optional by default.\n`;
  const stamp = timestampId("friction");
  const mdPath = e.ws.p("reports", `${stamp}.md`);
  await writeTextAtomic(mdPath, stripControl(md));
  const written = [path.relative(e.ws.root, mdPath)];
  if (opts.html !== false) {
    const comparisons: Comparison[] = [];
    for (const n of (await e.ws.listJson("comparisons")).slice(-5)) {
      const c = await readJson<Comparison>(e.ws.p("comparisons", n));
      if (c) comparisons.push(c);
    }
    const html = renderFrictionHtml({ projectName: name, index, findings, runs, staleRuns, journeys, profiles, comparisons, gate, generatedAt: new Date().toISOString(), engineVersion: ENGINE_VERSION });
    const htmlPath = e.ws.p("reports", `${stamp}.html`);
    await writeTextAtomic(htmlPath, html);
    await writeTextAtomic(e.ws.p("reports", "latest.html"), html);
    written.push(path.relative(e.ws.root, htmlPath));
  }
  const counts = ["critical", "high", "medium", "low"].map((s) => `${findings.filter((f) => f.severity === s).length} ${s}`).join(", ");
  const top = findings.slice(0, 10).map((f) => `- ${findingLine(f)}\n  fix: ${f.suggestedFix}`);
  return {
    text: `Friction map: ${counts}.\nWritten: ${written.join(", ")} (open the .html in a browser; it makes no network requests).\n\n${top.join("\n")}${findings.length > 10 ? `\n... ${findings.length - 10} more in the report` : ""}${dismissed.length ? `\n${dismissed.length} finding(s) left out, because the creator marked them wrong.` : ""}`,
    data: { written, findings: findings.length, dismissed: dismissed.length },
  };
}

export async function opVerify(root: string, opts: { allowExec?: boolean; signal?: AbortSignal } = {}): Promise<OpResult> {
  const e = new Engine(root);
  const v = await e.verify(opts);
  const lines: string[] = ["# Verify"];
  if (v.partial.length) lines.push(...v.partial.slice(0, 5), `Coverage incomplete. ${v.unverified.length} previous finding(s) could not be verified.`);
  lines.push(`Findings: ${v.resolved.length} resolved, ${v.introduced.length} new, ${v.persisting.length} still present.`);
  for (const f of v.resolved.slice(0, 10)) lines.push(`- resolved: ${f.title} (${where(f.provenance.sources[0])})`);
  for (const f of v.introduced.slice(0, 10)) lines.push(`- NEW: ${findingLine(f)}`);
  lines.push(`Re-ran ${v.rerun.length} stale experiment(s):`);
  for (const r of v.rerun) {
    const keys = Object.keys(r.after.metrics).filter((k) => typeof r.after.metrics[k] === "number" && r.before.metrics[k] !== r.after.metrics[k]);
    lines.push(`- ${r.after.journeyId}/${r.after.profileId} ${r.after.level}: ${r.before.outcome} -> ${r.after.outcome}${keys.length ? ` (${keys.map((k) => `${k} ${r.before.metrics[k]} -> ${r.after.metrics[k]}`).join(", ")})` : ""}`);
  }
  if (opts.allowExec) {
    const cfg = await e.ws.config();
    if (cfg.tests.length && !(await isTrusted(e.ws.root, cfg.tests))) lines.push(`Test commands were NOT run because they are not approved on this machine:\n${describeCommands(cfg.tests)}\nShow them to the creator; if they agree, approve with playermind_trust_tests hash=${await testsHash(e.ws.root, cfg.tests)}.`);
  }
  for (const s of v.skipped) lines.push(`- Skipped ${s.id}: ${s.reason}`);
  for (const s of v.staleLive) lines.push(`- live run ${s.run.id} is stale (${s.reasons.slice(0, 3).join("; ")}); rerun it in Studio with /playermind:experiment ${s.run.journeyId} ${s.run.profileId} --level C`);
  return { text: lines.join("\n"), data: { partial: v.partial, unverified: v.unverified.length, skipped: v.skipped, resolved: v.resolved.length, introduced: v.introduced.length, persisting: v.persisting.length, rerun: v.rerun.map((r) => r.after.id), staleLive: v.staleLive.map((s) => s.run.id) } };
}

/** Show the test commands and their approval state, or approve them when the hash matches. */
export async function opTrustTests(root: string, hash?: string, revoke = false): Promise<OpResult> {
  if (revoke) {
    if (hash !== undefined) throw new Error("Choose either approval or revocation.");
    const removed = await revokeTests(root);
    return { text: removed ? "Revoked test approval for this project." : "No approval stored for this project.", data: { trusted: false, removed } };
  }
  const e = new Engine(root);
  const cfg = await e.requireInit();
  if (cfg.tests.length === 0) return { text: "No test commands are configured in .playermind/config.json.", data: { tests: 0 } };
  const current = await testsHash(e.ws.root, cfg.tests);
  if (!hash) {
    const trusted = await isTrusted(e.ws.root, cfg.tests);
    return {
      text: `Test commands in .playermind/config.json (approval ${trusted ? "GIVEN" : "NOT given"} on this machine):\n${describeCommands(cfg.tests)}\nThey run without a shell, inside the project, with a minimal environment (no API keys or tokens). To approve exactly these commands: hash=${current}`,
      data: { trusted, hash: current },
    };
  }
  await trustTests(e.ws.root, cfg.tests, hash);
  return { text: `Approved ${cfg.tests.length} test command(s) for this project on this machine (stored outside the project in ${trustFilePath()}). Any change to them needs a new approval.`, data: { trusted: true, hash: current } };
}

export async function opMemory(root: string): Promise<OpResult> {
  const e = new Engine(root);
  const m = await e.memory();
  const lines = [`${m.valid.length} still-valid fact(s), ${m.stale.length} stale.`];
  for (const f of m.valid.slice(-25)) lines.push(`- [${f.level}/${f.status}] ${f.statement} (${f.evidence.join(", ")})`);
  for (const s of m.stale.slice(-10)) lines.push(`- STALE: ${s.fact.statement} because ${s.reasons.slice(0, 2).join("; ")}`);
  return { text: lines.join("\n"), data: m };
}

export async function opStatus(root: string): Promise<OpResult> {
  const e = new Engine(root);
  if (!(await e.ws.isInitialized())) return { text: "playermind is not initialised here. Run /playermind:start.", data: { initialized: false } };
  await e.ws.assertSafe();
  const prevIndex = await e.loadIndex();
  const { index, findings, journeys } = await e.current();
  const { profiles } = await loadProfiles(e.ws);
  const previous = new Map(prevIndex?.files.map((f) => [f.path, f.sha256]));
  let changed = 0;
  for (const f of index.files) {
    if (previous.get(f.path) !== f.sha256) changed++;
    previous.delete(f.path);
  }
  changed += previous.size;
  const runs = await e.listRuns();
  let stale = 0;
  for (const r of runs) if (!e.checkValidity(r.validity, index, profiles, r.profileId).valid) stale++;
  const byLevel = (l: string) => runs.filter((r) => r.level === l).length;
  const awaiting = runs.filter((r) => r.status === "awaiting-observations");
  const comparisons = (await e.ws.listJson("comparisons")).length;
  const lines = [
    `playermind ${ENGINE_VERSION} | project ${path.basename(e.ws.root)}${index.revision ? ` @ ${index.revision}` : ""}`,
    `Index: ${index.stats.filesScanned} files, ${changed} changed since the previous index, game type ${index.gameType.type} (${index.gameType.confidence}).`,
    `Findings: ${findings.length} (${findings.filter((f) => f.severity === "high" || f.severity === "critical").length} high+). Journeys: ${journeys.length}.`,
    `Runs: ${runs.length} (A ${byLevel("A-static")}, B ${byLevel("B-deterministic")}, C ${byLevel("C-live")}); ${stale} stale; ${awaiting.length} live run(s) awaiting observations${awaiting.length ? `: ${awaiting.map((r) => r.id).join(", ")}` : ""}.`,
    `Comparisons: ${comparisons}. Integrations: offline analysis always on; live runs need the Roblox Studio MCP in this Claude session.`,
  ];
  return { text: lines.join("\n"), data: { changed, stale, runs: runs.length, findings: findings.length } };
}

export async function opDoctor(root: string): Promise<OpResult> {
  const checks: { ok: boolean | null; name: string; detail: string }[] = [];
  const major = Number(process.versions.node.split(".")[0]);
  checks.push({ ok: major >= 20, name: "Node.js", detail: `${process.version} (needs >= 20)` });
  const e = new Engine(root);
  try {
    await e.ws.assertSafe();
  } catch {
    return { text: "FAIL: unsafe workspace folder. Check .playermind and its subfolders for links.", data: [{ ok: false, name: "Workspace", detail: "unsafe workspace folder" }] };
  }
  const init = await e.ws.isInitialized();
  checks.push({ ok: init, name: "Workspace", detail: init ? ".playermind/ present" : "not initialised; run /playermind:start" });
  if (init) {
    try {
      const cfg = await e.ws.config();
      checks.push({ ok: true, name: "Config", detail: `valid; ${cfg.exclude.length} exclusion(s), ${cfg.tests.length} test command(s)` });
      if (cfg.tests.length) {
        const trusted = await isTrusted(e.ws.root, cfg.tests).catch(() => false);
        checks.push({ ok: trusted ? true : null, name: "Test commands", detail: trusted ? "approved on this machine" : "not approved yet; they never run until the creator approves them (/playermind:verify asks)" });
      }
    } catch (err) {
      checks.push({ ok: false, name: "Config", detail: (err as Error).message });
    }
    const { errors } = await loadProfiles(e.ws);
    checks.push({ ok: errors.length === 0, name: "Profiles", detail: errors.length ? errors.join("; ") : "all valid" });
    const ignored = await readFileNoFollow(e.ws.p(".gitignore"), 100_000).then((buf) =>
      buf.toString("utf8").split(/\r?\n/).map((s) => s.trim()).filter((s) => s && !s.startsWith("#")).at(-1) === "*").catch(() => false);
    checks.push({ ok: ignored, name: "Privacy", detail: ignored ? "Workspace ignore file ends with *. Already tracked files remain tracked." : "Cannot confirm a blanket ignore rule in .playermind/.gitignore. Review before sharing." });
  }
  checks.push({ ok: await isGitRepo(e.ws.root), name: "Git", detail: "needed only for comparing against revisions (/playermind:experiment compare)" });
  let rojo = false;
  try {
    rojo = (await fs.readdir(e.ws.root)).some((n) => n.endsWith(".project.json"));
  } catch {
    /* ignore */
  }
  checks.push({ ok: rojo ? true : null, name: "Rojo project", detail: rojo ? "found" : "not found: instance paths will be guessed or unknown (fine for Studio-first projects with exported scripts)" });
  if (init) {
    const index = await e.loadIndex();
    if (index) {
      checks.push({ ok: index.stats.luauFiles > 0 ? true : null, name: "Luau sources", detail: `${index.stats.luauFiles} file(s) indexed` });
      const sensitive = index.excluded.filter((x) => x.reason.startsWith("sensitive")).length;
      checks.push({ ok: true, name: "Secret exclusion", detail: `${sensitive} sensitive file(s) skipped and never read` });
    }
  }
  checks.push({ ok: studioAvailable() ? true : null, name: "Roblox Studio", detail: process.env.PLAYERMIND_STUDIO === "off" ? "turned off by PLAYERMIND_STUDIO=off" : studioAvailable()
    ? "launcher found. Use playermind_studio to find the open place. Its MCP server must be enabled in Studio." : "MCP launcher not found on this computer. Reading from Studio and live runs need Roblox Studio on Windows or macOS." });
  checks.push({ ok: null, name: "Studio tools for Claude", detail: "playermind only reads from Studio. To play, Claude also needs its own Studio connection. Look for list_roblox_studios in its tool list." });
  const icon = (ok: boolean | null) => (ok === true ? "ok  " : ok === false ? "FAIL" : "note");
  return { text: checks.map((c) => `${icon(c.ok)} ${c.name}: ${c.detail}`).join("\n"), data: checks };
}

export function parseOverrides(pairs: string[]): Overrides {
  const out: Overrides = {};
  for (const p of pairs) {
    const i = p.lastIndexOf("=");
    if (i <= 0) throw new EngineError(`--set expects key=value, got ${p}`);
    const v = Number(p.slice(i + 1));
    if (!p.slice(i + 1).trim() || !Number.isFinite(v)) throw new EngineError(`--set value must be a number: ${p}`);
    out[p.slice(0, i)] = v;
  }
  return out;
}

export function isMetric(m: string): m is Metric {
  return (METRICS as readonly string[]).includes(m);
}

export type { FindingsFile };

/** Stored scans: list them, compare two, or delete them all. */
export async function opHistory(root: string, o: { from?: string; to?: string; clear?: boolean } = {}): Promise<OpResult> {
  const e = new Engine(root);
  await e.requireInit();
  if (o.clear) {
    const n = await clearHistory(e.ws);
    return { text: `Deleted ${n} stored scan(s) from .playermind/history/. The next analysis starts a new history.`, data: { deleted: n } };
  }
  await e.analyze();
  const all = await listSnapshots(e.ws);
  if (o.from || o.to) {
    const d = await diffStored(e.ws, o.from, o.to);
    return d ? { text: diffMarkdown(d), data: d } : { text: "Need two stored scans to compare.", data: null };
  }
  if (all.length < 2) return { text: `${all.length} scan stored so far. A new one is kept each time an analysis gives a different result (files or findings changed); compare them here once there are two.`, data: { scans: all.length } };
  const d = await diffStored(e.ws);
  const list = all.slice(-10).map((s, i, arr) => `${all.length - arr.length + i + 1}. ${s.id} | ${s.at.slice(0, 16).replace("T", " ")} UTC${s.revision ? ` | ${s.revision}` : ""} | ${s.findings.length} finding(s), ${Object.keys(s.files).length} source file(s)`);
  return { text: `${all.length} stored scan(s) (latest 10; at most 50 are kept):\n${list.join("\n")}\n\n${d ? diffMarkdown(d) : ""}`, data: { scans: all.map((s) => ({ id: s.id, at: s.at, revision: s.revision, findings: s.findings.length })), diff: d } };
}
