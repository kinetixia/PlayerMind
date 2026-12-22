// Self-contained HTML friction map. No external fonts, scripts, images or
// requests: the file can be opened offline and shared as a single file.
//
// Visual language: a Roblox baseplate. Each finding is a part placed on the
// plate. Its length says how far it was tested (A = 1 stud, B = 2, C = 3)
// and its solidity says how sure we are: hypotheses render as ghost parts
// (Transparency 0.6), the way Studio shows things that aren't really there.

import type { Comparison, ExperimentRun, Finding, Journey, Profile, ProjectIndex, Severity } from "../types.js";
import { basisOf, certaintyOf, checkedBy, verificationOf, CERTAINTY_MEANING } from "./verdict.js";
import { createHash } from "node:crypto";
import { simulateEconomy, THRESHOLDS, multiplierNote } from "../economy/simulate.js";

// The page's only script (filters). The CSP allows exactly this script by
// hash, so even if some text slipped past escaping it could not run code.
const FILTER_JS = `
(function(){
  var parts=[].slice.call(document.querySelectorAll('.part'));
  var minis=[].slice.call(document.querySelectorAll('.plate-row li'));
  var search=document.getElementById('f-search');
  var content=parts.map(function(el){return el.textContent.toLowerCase();});
  var studs={'A-static':1,'B-deterministic':2,'C-live':3};
  function apply(){
    var p=document.getElementById('f-profile').value, l=+document.getElementById('f-level').value, g=document.getElementById('f-ghost').checked, shown=0;
    var q=search.value.toLowerCase().trim(), sev=document.getElementById('f-severity').value;
    parts.forEach(function(el,i){
      var ok=(!sev||el.classList.contains("sev-"+sev))&&(!q||content[i].includes(q))&&(!p||(' '+el.dataset.profiles+' ').indexOf(' '+p+' ')>=0)&&(studs[el.dataset.level]>=l)&&!(g&&el.dataset.status==='hypothetical');
      el.classList.toggle('hidden',!ok); if(minis[i]) minis[i].classList.toggle('hidden',!ok); if(ok) shown++;
    });
    document.querySelectorAll('.group').forEach(function(s){s.classList.toggle('hidden',!s.querySelector('.part:not(.hidden)'));});
    document.getElementById('f-count').textContent=shown+' of '+parts.length+' shown';
  }
  search.addEventListener('input',apply);
  document.getElementById('f-clear').addEventListener('click',function(){
    document.querySelector('.controls').reset(); apply(); search.focus();
  });
  ['f-profile','f-level','f-ghost','f-severity'].forEach(function(id){document.getElementById(id).addEventListener('change',apply);});
  var form=document.querySelector('.controls'); if(form) form.addEventListener('submit',function(e){e.preventDefault();});
  apply();
})();
`;
const FILTER_JS_HASH = `sha256-${createHash("sha256").update(FILTER_JS, "utf8").digest("base64")}`;

export interface HtmlInput {
  gate?: ReturnType<typeof import("../gate.js").assess>;
  projectName: string;
  index: ProjectIndex;
  findings: Finding[];
  runs: ExperimentRun[];
  /** ids of runs whose inputs changed since; shown as stale, never as a current verdict */
  staleRuns?: string[];
  journeys: Journey[];
  profiles: Profile[];
  comparisons: Comparison[];
  generatedAt: string;
  engineVersion: string;
}

export function esc(s: unknown): string {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

const SEV_LABEL: Record<Severity, string> = { critical: "Critical", high: "High", medium: "Medium", low: "Low", info: "Info" };
const LEVEL_STUDS: Record<string, number> = { "A-static": 1, "B-deterministic": 2, "C-live": 3 };
const LEVEL_NAME: Record<string, string> = { "A-static": "Read the code", "B-deterministic": "Checked by numbers or tests", "C-live": "Seen in a Studio playtest" };
const CERTAINTY_NAME: Record<string, string> = { CONFIRMED: "Confirmed", LIKELY: "Likely", POTENTIAL: "Potential", NOT_VERIFIED: "Not verified" };
const STATUS_NAME: Record<string, string> = { observed: "Observed", confirmed: "Confirmed", inferred: "Inferred", hypothetical: "Hypothesis" };

function studs(n: number): string {
  return `<span class="brick" style="--n:${n}" aria-hidden="true">${"<i></i>".repeat(n)}</span>`;
}

function where(f: Finding): string {
  const s = f.provenance.sources;
  if (!s.length) return "";
  return s.slice(0, 3).map((x) => `<code>${esc(x.file)}:${x.lineStart}${x.lineEnd !== x.lineStart ? `–${x.lineEnd}` : ""}</code>${x.instancePath ? ` <span class="ip">${esc(x.instancePath)}</span>` : ""}`).join("<br>");
}

function findingHtml(f: Finding): string {
  const ghost = f.provenance.status === "hypothetical" ? " ghost" : f.provenance.status === "inferred" ? " soft" : "";
  return `<article class="part sev-${f.severity}${ghost}" id="${esc(f.id)}" data-profiles="${esc(f.profiles.join(" "))}" data-level="${esc(f.level)}" data-status="${esc(f.provenance.status)}">
  <div class="part-face">
    <header>
      <h3>${esc(f.title)}</h3>
      <p class="meta"><span class="sev">${SEV_LABEL[f.severity]}</span>${studs(LEVEL_STUDS[f.level] ?? 1)}<span>${LEVEL_NAME[f.level]}</span><span class="status" title="${esc(CERTAINTY_MEANING[certaintyOf(f)])}. ${esc(STATUS_NAME[f.provenance.status] ?? "")}, ${esc(f.provenance.confidence)} confidence">${esc(CERTAINTY_NAME[certaintyOf(f)])}: ${esc(basisOf(f))}${checkedBy(f) === "live playtest" ? "" : ", not reproduced in Studio"}</span></p>
    </header>
    <p class="evidence">${esc(f.evidence)}</p>
    <dl>
      <div><dt>Where</dt><dd>${where(f) || "No single source location"}</dd></div>
      <div><dt>Who hits it</dt><dd>${f.profiles.map((p) => `<span class="chip">${esc(p)}</span>`).join(" ")} in the ${esc(f.scenario)} journey</dd></div>
      ${f.chain?.length ? `<div><dt>Path</dt><dd><ol class="chain">${f.chain.map((c) => `<li><code>${esc(c.file)}:${c.line}</code> ${esc(c.label)}</li>`).join("")}</ol></dd></div>` : ""}
      ${f.attack ? `<div><dt>Attacker needs</dt><dd>${f.attack.preconditions.map(esc).join(" ")}</dd></div><div><dt>They get</dt><dd>${esc(f.attack.impact)}</dd></div>` : ""}
      <div><dt>Fix</dt><dd>${esc(f.suggestedFix)}</dd></div>
      <div><dt>Retest</dt><dd><span class="retest">${esc(f.retest)}</span></dd></div>
      ${f.provenance.limits ? `<div><dt>Limits</dt><dd>${esc(f.provenance.limits)}</dd></div>` : ""}
    </dl>
    <p class="rule">Rule <code>${esc(f.rule)}</code> · ${esc(f.id)}</p>
  </div>
</article>`;
}

function plate(findings: Finding[]): string {
  if (!findings.length) return `<p class="empty-plate">Nothing placed on the plate. The rules found no friction, which is not the same as a guarantee.</p>`;
  return `<ol class="plate-row" aria-label="All findings, most severe first">${findings
    .map((f) => {
      const ghost = f.provenance.status === "hypothetical" ? " ghost" : f.provenance.status === "inferred" ? " soft" : "";
      return `<li><a class="mini sev-${f.severity}${ghost}" style="--n:${LEVEL_STUDS[f.level] ?? 1}" href="#${esc(f.id)}" title="${esc(`${SEV_LABEL[f.severity]}: ${f.title}`)}">${"<i></i>".repeat(LEVEL_STUDS[f.level] ?? 1)}<span class="sr">${esc(`${SEV_LABEL[f.severity]}: ${f.title}`)}</span></a></li>`;
    })
    .join("")}</ol>`;
}

function stairChart(index: ProjectIndex, profiles: Profile[]): string {
  const e = index.economy;
  if (!e || e.items.length === 0) return "";
  const p = profiles.find((x) => x.id === "first-time") ?? profiles[0];
  if (!p) return "";
  const r = simulateEconomy(e, p);
  const items = r.schedule.slice(0, 14);
  if (!items.length) return "";
  const W = 760, H = 260, padL = 56, padB = 48, padT = 16;
  const maxT = Math.max(...items.map((s) => s.atSecond), 1);
  const stepW = (W - padL - 12) / items.length;
  const y = (t: number) => H - padB - ((H - padB - padT) * t) / maxT;
  const blocks = items
    .map((s, i) => {
      const x = padL + i * stepW;
      const top = y(s.atSecond);
      const isWall = r.wallAt === s.name;
      const h = Math.max(2, H - padB - top);
      const out = `<g class="step${isWall ? " wall" : ""}"><rect x="${x.toFixed(1)}" y="${top.toFixed(1)}" width="${(stepW - 4).toFixed(1)}" height="${h.toFixed(1)}" rx="2"></rect>
<text x="${(x + (stepW - 4) / 2).toFixed(1)}" y="${(H - padB + 16).toFixed(1)}" class="xl">${esc(s.name.length > 10 ? s.name.slice(0, 9) + "…" : s.name)}</text>
<text x="${(x + (stepW - 4) / 2).toFixed(1)}" y="${(top - 5).toFixed(1)}" class="vl">${fmtTime(s.atSecond)}</text></g>`;
      return out;
    })
    .join("");
  const patience = p.params.patienceSeconds * THRESHOLDS.firstUpgradePatienceFactor;
  const line = patience <= maxT ? `<line class="limit" x1="${padL}" x2="${W - 8}" y1="${y(patience).toFixed(1)}" y2="${y(patience).toFixed(1)}"></line><text class="limit-label" x="${W - 10}" y="${(y(patience) - 6).toFixed(1)}">${esc(p.name)} patience ×${THRESHOLDS.firstUpgradePatienceFactor}</text>` : "";
  const rows = items.map((s) => `<tr><td>${esc(s.name)}</td><td>${s.cost}</td><td>${fmtTime(s.atSecond)}</td></tr>`).join("");
  return `<section class="sheet" id="economy">
  <h2>The climb to each purchase</h2>
  <p class="lede">Each step is one priced item, bought in price order by the ${esc(p.name.toLowerCase())} profile at an assumed ${p.params.actionsPerMinute} actions a minute. Step height is the total play time before it is affordable. A step that towers over the one before it is a wall.</p>
  <svg class="stairs" viewBox="0 0 ${W} ${H}" role="img" aria-label="Time until each item is affordable">
    <line class="axis" x1="${padL}" x2="${padL}" y1="${padT}" y2="${H - padB}"></line>
    <line class="axis" x1="${padL}" x2="${W - 8}" y1="${H - padB}" y2="${H - padB}"></line>
    <text class="yl" x="${padL - 8}" y="${padT + 10}">${fmtTime(maxT)}</text><text class="yl" x="${padL - 8}" y="${H - padB}">0</text>
    ${blocks}${line}
  </svg>
  <details><summary>Show as a table</summary><table><thead><tr><th>Item</th><th>Cost</th><th>Affordable after</th></tr></thead><tbody>${rows}</tbody></table></details>
  <p class="fine">Model only: constants from ${[...new Set([e.items[0]!.source.file, e.rewardSource?.file ?? e.passiveSource?.file].filter(Boolean))].map((f) => esc(f)).join(" and ")}. ${r.effectsApplied} income effects applied. ${multiplierNote(e.multiplierMode)}</p>
</section>`;
}

function fmtTime(s: number): string {
  if (s < 90) return `${Math.round(s)}s`;
  if (s < 5400) return `${Math.round(s / 60)}m`;
  return `${(s / 3600).toFixed(1)}h`;
}

function journeysHtml(journeys: Journey[], runs: ExperimentRun[], stale: Set<string>): string {
  if (!journeys.length) return "";
  const latest = (j: Journey) => runs.filter((r) => r.journeyId === j.id && r.status !== "awaiting-observations").at(-1);
  return `<section class="sheet" id="journeys">
  <h2>Journeys worth testing</h2>
  <p class="lede">Each journey is proposed only because the code contains what it needs. Steps run in order, like stages of an obby.</p>
  ${journeys
    .map((j) => {
      const r = latest(j);
      return `<div class="course">
      <h3>${esc(j.title)} <span class="jid">${esc(j.id)}</span></h3>
      <p class="why">${esc(j.rationale)}</p>
      <ol class="stages">${j.steps.map((s) => `<li class="${s.evidence.length ? "" : "no-ev"}"><b>${esc(s.intent)}</b><span>${esc(s.expect)}</span>${s.evidence.length ? "" : `<em>No code evidence for this stage</em>`}</li>`).join("")}</ol>
      <p class="runline">${r && stale.has(r.id) ? `Last run is stale: it was <strong class="out-inconclusive">${esc(r.outcome)}</strong> as ${esc(r.profileId)}, but the code or settings changed since. Rerun it.` : r ? `Last run: <strong class="out-${esc(verificationOf(r).status.toLowerCase())}" title="${esc(verificationOf(r).basis)}">${esc(verificationOf(r).status.replace("_", " ").toLowerCase())}</strong> (${esc(verificationOf(r).basis)}) as ${esc(r.profileId)}, ${esc(LEVEL_NAME[r.level] ?? r.level).toLowerCase()} (${esc(r.createdAt.slice(0, 10))})` : "Not run yet."} Profiles: ${j.profiles.map((p) => `<span class="chip">${esc(p)}</span>`).join(" ")}</p>
    </div>`;
    })
    .join("")}
</section>`;
}

function comparisonsHtml(cs: Comparison[]): string {
  if (!cs.length) return "";
  return `<section class="sheet" id="compare">
  <h2>Baseline against variant</h2>
  ${cs
    .slice()
    .reverse()
    .map(
      (c) => `<div class="cmp verdict-${esc(c.verdict)}">
    <h3>${esc(c.hypothesis.text ?? `${c.hypothesis.metric} should ${c.hypothesis.expect}`)}</h3>
    <p class="verdict">${c.verdict === "supports" ? "The model supports it" : c.verdict === "rejects" ? "The model rejects it" : "Can't tell from this evidence"}. ${esc(c.reasoning)}</p>
    <table><thead><tr><th>Profile</th><th>${esc(c.hypothesis.metric)}</th><th>${esc(c.baseline.label)}</th><th>${esc(c.variant.label)}</th></tr></thead><tbody>${c.rows.map((r) => `<tr><td>${esc(r.profileId)}</td><td>${esc(r.journeyId)}</td><td>${esc(r.baseline ?? "n/a")}</td><td>${esc(r.variant ?? "n/a")}</td></tr>`).join("")}</tbody></table>
    ${c.confounders.length ? `<p class="fine">Also changed: ${c.confounders.slice(0, 4).map(esc).join(" ")}</p>` : ""}
  </div>`,
    )
    .join("")}
</section>`;
}

import { coverageLines } from "./coverage.js";
export function renderFrictionHtml(input: HtmlInput): string {
  const { index, findings, runs, journeys, profiles, comparisons } = input;
  const stale = new Set(input.staleRuns ?? []);
  const liveRuns = runs.filter((r) => r.level === "C-live" && r.status !== "awaiting-observations" && r.outcome !== "not-run" && r.observations.some((o) => o.status === "observed") && !stale.has(r.id));
  const profileIds = [...new Set(findings.flatMap((f) => f.profiles))].sort();
  const groups: Severity[] = ["critical", "high", "medium", "low", "info"];
  const count = (s: Severity) => findings.filter((f) => f.severity === s).length;
  const honesty = liveRuns.length
    ? `${liveRuns.length} live Studio playtest${liveRuns.length > 1 ? "s" : ""} recorded. Everything else was worked out from files.`
    : "Nothing on this page was seen in a running game. It was worked out from your files.";

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src '${FILTER_JS_HASH}'; img-src data:; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer">
<title>${esc(input.projectName)} friction map</title>
<style>
:root{
  --plate:#a3a2a5; --plate-dark:#8f8e91; --sheet:#f8f8f8; --ink:#1b2a35; --ink-2:#4b5560; --line:#c9c8cb;
  --red:#c4281c; --orange:#da8541; --yellow:#f5cd30; --blue:#0d69ac; --sand:#74869d; --green:#4b974b; --grey:#635f62;
  --face:"Segoe UI Variable Display","Segoe UI","SF Pro Display",-apple-system,"Helvetica Neue",Arial,sans-serif;
  --text:"Segoe UI","SF Pro Text",-apple-system,"Helvetica Neue",Arial,sans-serif;
  --mono:ui-monospace,"Cascadia Code","SF Mono",Menlo,Consolas,monospace;
}
@media (prefers-color-scheme:dark){
  :root{--plate:#3a3c40; --plate-dark:#323438; --sheet:#25272b; --ink:#ececec; --ink-2:#b4b8bd; --line:#45484d; --sand:#8fa1b8}
}
*{box-sizing:border-box}
html{background:var(--plate)}
body{margin:0;color:var(--ink);font:16px/1.55 var(--text);
  background-color:var(--plate);
  background-image:radial-gradient(circle at 50% 45%, rgba(255,255,255,.22) 0 5px, rgba(0,0,0,.14) 5.5px 7px, transparent 7.5px);
  background-size:24px 24px;}
a{color:var(--blue)}
code{font:13px/1.4 var(--mono);overflow-wrap:anywhere}
.wrap{max-width:1080px;margin:0 auto;padding:40px 20px 80px}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}
:focus-visible{outline:3px solid var(--blue);outline-offset:3px}

/* hero */
.hero{background:var(--sheet);border-radius:6px;padding:32px 32px 28px;box-shadow:inset 0 -6px 0 rgba(0,0,0,.12), 0 6px 0 var(--plate-dark)}
.hero h1{font:800 clamp(34px,6vw,64px)/1 var(--face);letter-spacing:-.02em;margin:0 0 10px;overflow-wrap:anywhere}
.hero .sub{margin:0 0 22px;color:var(--ink-2);max-width:68ch}
.hero .sub strong{color:var(--ink)}
.plate-row{list-style:none;display:flex;flex-wrap:wrap;gap:10px 8px;margin:0;padding:18px;background:var(--plate) radial-gradient(circle at 50% 45%, rgba(255,255,255,.2) 0 4px, rgba(0,0,0,.12) 4.5px 5.5px, transparent 6px) 0 0/16px 16px;border-radius:4px;box-shadow:inset 0 3px 0 rgba(0,0,0,.12)}
.mini{display:flex;gap:4px;align-items:center;justify-content:center;height:30px;width:calc(var(--n) * 26px + 6px);border-radius:3px;
  background:var(--c);box-shadow:inset 0 -5px 0 rgba(0,0,0,.25), inset 0 2px 0 rgba(255,255,255,.35);text-decoration:none}
.mini i{width:14px;height:14px;border-radius:50%;background:var(--c);box-shadow:inset 0 -2px 0 rgba(0,0,0,.22), inset 0 2px 0 rgba(255,255,255,.4)}
.mini:hover{transform:translateY(-2px)}
.empty-plate{margin:0;padding:18px;background:var(--plate);border-radius:4px}
.honesty{margin:18px 0 0;font-weight:600}
.key{display:flex;flex-wrap:wrap;gap:18px 28px;margin:20px 0 0;padding:0;list-style:none;color:var(--ink-2);font-size:14px}
.key li{display:flex;align-items:center;gap:8px}

/* severity colours (BrickColor names in comments) */
.sev-critical{--c:var(--red)}      /* Bright red */
.sev-high{--c:var(--orange)}       /* Bright orange */
.sev-medium{--c:var(--yellow)}     /* Bright yellow */
.sev-low{--c:var(--sand)}          /* Sand blue */
.sev-info{--c:var(--grey)}         /* Dark stone grey */
.mini.soft{opacity:.8}
.mini.ghost{opacity:.45}
.mini.ghost{opacity:.4;outline:2px dashed var(--c);outline-offset:2px;background:transparent}
.mini.ghost i{background:transparent;box-shadow:inset 0 0 0 2px var(--c)}

.brick{display:inline-flex;gap:3px;padding:3px 4px;border-radius:2px;background:var(--ink-2);vertical-align:middle}
.brick i{width:9px;height:9px;border-radius:50%;background:var(--ink-2);box-shadow:inset 0 -1px 0 rgba(0,0,0,.35), inset 0 1px 0 rgba(255,255,255,.35)}

/* controls */
.controls{display:flex;flex-wrap:wrap;gap:10px 16px;align-items:center;margin:28px 0 14px;padding:12px 16px;background:var(--sheet);border-radius:6px}
.controls label{font-size:14px;color:var(--ink-2);display:flex;gap:8px;align-items:center}
.controls button{cursor:pointer}
.controls input[type="search"]{width:min(14em,52vw)}
.controls select,.controls input,.controls button{font:inherit;color:var(--ink);background:var(--sheet);border:2px solid var(--line);border-radius:4px;padding:4px 8px}

/* parts */
h2{font:800 30px/1.15 var(--face);letter-spacing:-.01em;margin:0 0 6px}
.group{margin:34px 0 0}
.group > h2{color:var(--ink);background:var(--sheet);display:inline-block;padding:6px 14px 8px;border-radius:6px 6px 0 0}
.group > h2 small{font:600 15px var(--text);color:var(--ink-2);margin-left:8px}
.part{position:relative;margin:0 0 18px;padding-top:12px}
.part::before{content:"";position:absolute;left:18px;right:18px;top:0;height:12px;
  background:radial-gradient(circle at 12px 12px, var(--c) 0 8px, transparent 8.5px) 0 0/34px 12px repeat-x}
.part-face{background:var(--sheet);border-radius:4px;border-top:10px solid var(--c);padding:18px 22px 14px;box-shadow:0 5px 0 var(--plate-dark)}
.part.ghost{opacity:1}
.part.ghost .part-face{border-top-style:dashed;background:repeating-linear-gradient(135deg,var(--sheet) 0 14px,color-mix(in srgb,var(--sheet) 92%,var(--c)) 14px 28px)}
.part.ghost::before{opacity:.45}
.part h3{font:700 21px/1.25 var(--face);margin:0 0 6px;max-width:60ch}
.meta{display:flex;flex-wrap:wrap;gap:6px 12px;align-items:center;margin:0 0 10px;font-size:14px;color:var(--ink-2)}
.sev{font-weight:700;color:var(--ink);background:var(--c);padding:1px 8px;border-radius:3px}
.sev-medium .sev{color:#1b2a35}
.sev-critical .sev,.sev-high .sev{color:#fff}
.sev-low .sev,.sev-info .sev{color:#fff}
.evidence{margin:0 0 12px;max-width:72ch}
dl{display:grid;grid-template-columns:1fr;gap:8px;margin:0}
dl div{display:grid;grid-template-columns:110px 1fr;gap:12px}
dt{font-weight:700;font-size:14px;color:var(--ink-2)}
dd{margin:0;max-width:70ch}
.ip{font-size:13px;color:var(--ink-2)}
.chip{display:inline-block;font-size:13px;padding:0 8px;border-radius:10px;border:2px solid var(--line);line-height:20px}
.retest{font-family:var(--mono);font-size:13px}
.chain{list-style:none;margin:0;padding:0;display:flex;flex-wrap:wrap;gap:4px 0;font-size:13px}
.chain li{display:inline-flex;align-items:center;gap:6px}
.chain li + li::before{content:"→";margin:0 8px;color:var(--ink-2)}
.chain code{font-family:var(--mono);background:color-mix(in srgb,var(--sheet) 85%,var(--c));padding:0 5px;border-radius:3px}
.rule{margin:12px 0 0;font-size:12px;color:var(--ink-2)}

/* sheets */
.sheet{background:var(--sheet);border-radius:6px;padding:26px 28px;margin:40px 0 0;box-shadow:0 6px 0 var(--plate-dark)}
.lede{color:var(--ink-2);max-width:70ch;margin:0 0 18px}
.fine{font-size:13px;color:var(--ink-2);max-width:80ch}
.course{border-top:2px solid var(--line);padding:16px 0 4px}
.course h3{font:700 19px/1.3 var(--face);margin:0 0 4px}
.jid{font:500 13px var(--mono);color:var(--ink-2);margin-left:6px}
.why{margin:0 0 10px;color:var(--ink-2);max-width:72ch}
.stages{list-style:none;counter-reset:st;display:flex;flex-wrap:wrap;gap:10px;margin:0 0 10px;padding:0}
.stages li{counter-increment:st;flex:1 1 200px;max-width:320px;padding:10px 12px 10px 46px;position:relative;background:color-mix(in srgb,var(--plate) 22%,var(--sheet));border-radius:4px;font-size:14px}
.stages li::before{content:counter(st);position:absolute;left:10px;top:10px;width:26px;height:26px;border-radius:3px;background:var(--green);color:#fff;font:800 14px/26px var(--face);text-align:center;box-shadow:inset 0 -3px 0 rgba(0,0,0,.25)}
.stages li.no-ev::before{background:var(--grey)}
.stages b{display:block}
.stages span{display:block;color:var(--ink-2)}
.stages em{display:block;color:var(--red);font-style:normal;font-size:13px;margin-top:4px}
.runline{font-size:14px;color:var(--ink-2)}
.out-pass{color:var(--green)} .out-fail{color:var(--red)} .out-inconclusive,.out-not_verified,.out-blocked{color:var(--ink-2)}
.stairs{width:100%;height:auto;max-width:760px}
.stairs .axis{stroke:var(--ink-2);stroke-width:2}
.stairs .step rect{fill:var(--blue)}
.stairs .step.wall rect{fill:var(--red)}
.stairs text{fill:var(--ink-2);font:12px var(--text);text-anchor:middle}
.stairs .yl{text-anchor:end}
.stairs .vl{fill:var(--ink);font-weight:700}
.stairs .limit{stroke:var(--orange);stroke-width:2;stroke-dasharray:6 5}
.stairs .limit-label{text-anchor:end;fill:var(--orange);font-weight:700}
table{border-collapse:collapse;margin:10px 0;font-size:14px}
th,td{text-align:left;padding:6px 14px 6px 0;border-bottom:2px solid var(--line)}
summary{cursor:pointer;color:var(--blue);font-weight:600}
.cmp{border-top:2px solid var(--line);padding:16px 0}
.cmp h3{font:700 19px/1.3 var(--face);margin:0 0 6px}
.verdict{font-weight:600}
.verdict-supports .verdict{color:var(--green)} .verdict-rejects .verdict{color:var(--red)}
ul.unknowns{max-width:76ch;padding-left:20px}
footer{margin-top:40px;font-size:13px;color:var(--ink);background:var(--sheet);padding:14px 18px;border-radius:6px}
.hidden{display:none}
@media (max-width:640px){
  .hero,.sheet{padding:22px 18px}
  dl div{grid-template-columns:1fr;gap:2px}
}
@media (prefers-reduced-motion:reduce){*{transition:none!important}.mini:hover{transform:none}}
</style>
</head>
<body>
<main class="wrap">
  <section class="hero" aria-labelledby="title">
    <h1 id="title">${esc(input.projectName)}</h1>
    <p class="sub">Player friction map. playermind thinks this is <strong>${esc(index.gameType.type === "unknown" ? "a game it can't classify yet" : `a ${index.gameType.type} game`)}</strong> (${esc(index.gameType.confidence)} confidence) and placed <strong>${findings.length} part${findings.length === 1 ? "" : "s"}</strong> on the plate: ${count("critical") + count("high")} high or critical, ${count("medium")} medium, ${count("low") + count("info")} low.</p>
    ${plate(groups.flatMap((s) => findings.filter((f) => f.severity === s)))}
    <p class="honesty">${esc(honesty)}</p>
    <ul class="key" aria-label="How to read the parts">
      <li>${studs(1)} read the code</li>
      <li>${studs(2)} checked by numbers or your tests</li>
      <li>${studs(3)} seen in a Studio playtest</li>
      <li><span class="mini sev-medium ghost" style="--n:1;height:20px;width:28px"><i></i></span> ghost part: a hypothesis, not a fact</li>
    </ul>
  </section>

  ${input.gate ? `<section class="sheet" id="gate">
    <h2>Release gate · ${input.gate.decision}</h2>
    ${coverageLines(index.contracts, 12).map(row => `<p>${esc(row)}</p>`).join("")}
    <p class="lede">${input.gate.blockers.length} high or critical findings, ${input.gate.failures.length} failed or blocked runs, ${input.gate.gaps.length} gaps. Coverage is optional by default. Use <code>gate --require-tests --require-live</code> for a stricter check.</p>
    ${input.gate.gaps.slice(0, 5).map((g) => `<p>${esc(g)}</p>`).join("")}
    ${input.gate.coverage.length ? `<details><summary>Passing profiles per journey</summary>
      <table><thead><tr><th>Journey</th><th>Tests</th><th>Studio</th><th>Failed or blocked</th></tr></thead>
      <tbody>${input.gate.coverage.map((row) => `<tr><td>${esc(row.journey)}</td><td>${row.tested}</td><td>${row.observed}</td><td>${row.failed}</td></tr>`).join("")}</tbody></table>
      <p class="fine">Only current runs count. Models and what-if scenarios are excluded.</p></details>` : ""}
  </section>` : ""}
  <form class="controls" aria-label="Filter findings">
    <label>Search <input type="search" id="f-search" maxlength="160" placeholder="File, title or evidence"></label>
    <label>Severity <select id="f-severity"><option value="">All</option>${groups.map((s) => `<option value="${s}">${SEV_LABEL[s]}</option>`).join("")}</select></label>
    <label>Profile <select id="f-profile"><option value="">Everyone</option>${profileIds.map((p) => `<option value="${esc(p)}">${esc(p)}</option>`).join("")}</select></label>
    <label>Tested at least <select id="f-level"><option value="0">Any level</option><option value="2">Numbers or tests</option><option value="3">Studio playtest</option></select></label>
    <label><input type="checkbox" id="f-ghost"> Hide hypotheses</label>
    <button type="button" id="f-clear">Clear filters</button>
    <span id="f-count" aria-live="polite"></span>
  </form>

  ${groups
    .filter((s) => count(s) > 0)
    .map((s) => `<section class="group" aria-labelledby="g-${s}"><h2 id="g-${s}">${SEV_LABEL[s]}<small>${count(s)}</small></h2>${findings.filter((f) => f.severity === s).map(findingHtml).join("")}</section>`)
    .join("")}

  ${index.xml?.length ? `<section class="sheet"><h2>Roblox exports</h2>
  <p class="lede">Saved visibility and enabled flags. Runtime behaviour requires Studio.</p>
  <table><thead><tr><th>File</th><th>Parts</th><th>Controls</th><th>Hidden or disabled</th><th>Skipped scripts</th></tr></thead>
  <tbody>${index.xml.map((x) => `<tr><td>${esc(x.file)}</td><td>${x.parts}</td><td>${x.entries}</td><td>${x.hiddenControls}</td><td>${x.scripts}</td></tr>`).join("")}</tbody></table></section>` : ""}
  ${stairChart(index, profiles)}
  ${journeysHtml(journeys, runs, stale)}
  ${comparisonsHtml(comparisons)}

  ${index.unknowns.length ? `<section class="sheet" id="unknowns"><h2>What playermind couldn't check</h2><ul class="unknowns">${index.unknowns.map((u) => `<li>${esc(u)}</li>`).join("")}</ul></section>` : ""}

  <footer>Made by playermind ${esc(input.engineVersion)} on ${esc(input.generatedAt.slice(0, 16).replace("T", " "))} UTC from ${index.stats.filesScanned} files${index.revision ? ` at ${esc(index.revision)}` : ""}. Profiles are test configurations, not real players, and nothing here predicts how real people will behave. This file makes no network requests.</footer>
</main>
<script>${FILTER_JS}</script>
</body>
</html>
`;
}
