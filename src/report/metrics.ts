// Static report of aggregate counts. No external resources, scripts, CSV rows or filenames.
import type { Cohorts, compareMetrics, calibrate } from "../metrics.js";
import { esc } from "./html.js";

const pct = (p?: number | null) => p == null ? "Unknown" : (100 * p).toFixed(2) + "%";
const sign = (p: number | null, unit = "pp") => p === null ? "Unknown" : (p > 0 ? "+" : "") + p.toFixed(2) + " " + unit;
const num = (v: number) => v.toLocaleString("en-US");
const time = (v: number | null) => v === null ? "Unknown" : v.toFixed(1) + " s";

function header(c: Cohorts, name: string) {
  return `<article><h2>${name}</h2><p>${esc(c.cohorts[0]?.date)} &ndash; ${esc(c.cohorts.at(-1)?.date)}</p>
    <dl><div><dt>Players</dt><dd>${num(c.players)}</dd></div><div><dt>Cohorts</dt><dd>${num(c.cohorts.length)}</dd></div>
    <div><dt>Sessions</dt><dd>${c.sessions ? num(c.sessions) : "—"}</dd></div><div><dt>Mean session</dt><dd>${time(c.meanSessionSeconds)}</dd></div></dl></article>`;
}

function rate(row: Cohorts["retention"][number] | undefined, variant: boolean) {
  if (row?.rate == null || !row.interval95) return `<p>No eligible cohorts</p>`;
  const { low, high } = row.interval95;
  return `<div class="rate${variant ? " alt" : ""}"><span>${variant ? "Variant" : "Baseline"}</span><b>${pct(row.rate)}</b>
    <div class="track" aria-hidden="true"><div style="width:${row.rate * 100}%"></div></div>
    <small>${num(row.returned)} / ${num(row.eligible)} eligible · 95% interval ${pct(low)}–${pct(high)}</small></div>`;
}

function funnel(c: Cohorts, name: string) {
  if (!c.steps.length) return "";
  return `<article><h2>${name}</h2><p>Bars show the share of the original cohort. Loss is relative to the preceding step.</p>
    ${c.steps.map((s) => `<div class="rate${name === "Variant" ? " alt" : ""}"><span>${esc(s.journey)}${s.available ? "" : " · unavailable"}</span><b>${num(s.reached)}</b>
      <div class="track" aria-hidden="true"><div style="width:${100 * s.reached / c.players}%"></div></div>
      <small>${pct(s.reached / c.players)} reached · ${num(s.lost)} lost (${pct(s.lossRate)})</small></div>`).join("")}</article>`;
}

function calibration(c: Cohorts, preview: ReturnType<typeof calibrate>, title:string) {
  if (!c.calibration) return "";
  const data = c.calibration;
  return `<article><h2>${title} · calibration</h2><p>Tutorial ${pct(data.tutorial?.rate)} · first purchase among buyers ${time(data.meanPurchaseSeconds)}</p>
    ${preview ? `<p>First affordable item ${time(preview.modeled)} · model minus observed ${sign(preview.drift,"s")}</p>
    ${preview.scenarios.map(s=>`<p>${s.actionsPerMinute.toFixed(2)} actions/min · ${time(s.seconds)}</p>`).join("")}` : ""}
    <small>Scenarios use weighted cohort quartiles where available. Purchase timing is conditional on buying. No retention forecast.</small></article>`;
}
export function metricReport(a: Cohorts, b?: Cohorts, delta?: ReturnType<typeof compareMetrics>, preview:ReturnType<typeof calibrate>=null, after:ReturnType<typeof calibrate>=null) {
  const rows = ["d1", "d7", "d30"].map((day) => {
    const before = a.retention.find((r) => r.day === day);
    const after = b?.retention.find((r) => r.day === day);
    if (!before && !after) return "";
    const change = delta?.retention.find((r) => r.day === day);
    return `<article><h2>${day.toUpperCase()} ${change ? `<em>${sign(change.deltaPoints)}</em>` : ""}</h2>
      ${rate(before, false)}${b ? rate(after, true) : ""}</article>`;
  }).join("");
  const funnels = funnel(a, "Baseline") + (b ? funnel(b, "Variant") : "");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>playermind · Cohort report</title>
<style>
*{box-sizing:border-box}body{margin:0;color:#122c3a;background:#f2f5f6;font:16px/1.5 system-ui,sans-serif;font-variant-numeric:tabular-nums}
main{width:min(1120px,93%);margin:36px auto}header{background:#102e3a;color:white;padding:28px 32px;border-radius:16px}
header span,h3{font:bold 12px/1.6 system-ui;letter-spacing:.13em;text-transform:uppercase}header span{color:#7ee9cc}
h1{font-size:clamp(28px,5vw,45px);letter-spacing:-.04em;margin:4px 0}h2{font-size:20px;margin:0}h3{margin:28px 0 10px}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,290px),1fr));gap:14px}
article{min-width:0;background:white;border:1px solid #d5dfe2;border-radius:14px;padding:20px;break-inside:avoid}
p,small,footer,dt{font-size:14px;color:#516675;margin:4px 0}dl{display:grid;grid-template-columns:1fr 1fr;gap:14px;margin-bottom:0}
dd{font-size:24px;font-weight:650;margin:0;overflow-wrap:anywhere}em{font:600 14px system-ui;padding:5px 9px;border-radius:6px;color:#24406b;background:#e8effb;float:right}
.rate{margin-top:19px;display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:4px 10px}
.rate span{font-size:15px;overflow-wrap:anywhere}.rate b{font-size:19px}.track,small{grid-column:1/-1}
.track{border-radius:8px;overflow:hidden;height:10px;background:#edf2f2}.track div{background:#00836f;height:100%}.alt .track div{background:#4367c1}
aside{padding:10px 16px;background:#fff2ce;color:#764622;margin:10px 0;border-radius:10px}
footer{padding:20px 2px}h3+p{margin-bottom:12px}strong{font-weight:650}article p+p{margin-top:12px}
@media print{body{background:white}main{margin:0;width:100%}*{print-color-adjust:exact}header{padding:12px 20px}}
</style></head>
<body><main><header><span>playermind / Local analytics</span><h1>Cohort ${b ? "comparison" : "report"}</h1>
${b ? "All changes show the variant minus the baseline." : "Aggregate daily cohorts from the supplied export."}</header>
${delta?.warnings.map((w) => `<aside>${esc(w)}</aside>`).join("") ?? ""}
<h3>Population and sessions</h3><section class="grid">${header(a, "Baseline")}${b ? header(b, "Variant") : ""}</section>
${delta?.meanSessionDeltaSeconds != null ? `<p>Mean session change <strong>${sign(delta.meanSessionDeltaSeconds, "seconds")}</strong></p>` : ""}
${rows ? `<h3>Retention</h3><p>Each day includes only cohorts with a reported count. Missing values stay unknown.</p><section class="grid">${rows}</section>` : ""}
${a.calibration || b?.calibration ? `<section class="grid">${calibration(a,preview,"Baseline")}${b ? calibration(b,after,"Variant") : ""}</section>` : ""}
${funnels ? `<h3>Journey funnel</h3><section class="grid">${funnels}</section>` : ""}
${delta?.steps.length ? `<h3>Change in drop-off</h3><article>${delta.steps.map((s) => `<p>${esc(s.journey)} <strong>${sign(s.deltaPoints)}</strong></p>`).join("")}</article>` : ""}
<footer>pp = percentage points. Wilson 95% intervals assume independent players and apply to individual rates. Interpret differences as descriptive. They cannot establish why players left.</footer>
</main></body></html>`;
}
