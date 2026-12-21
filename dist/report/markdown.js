// Compact text renderings meant for Claude's context and the terminal.
// Short by design: ids and file:line pointers instead of pasted source.
import { basisOf, certaintyOf, checkedBy, verificationOf } from "./verdict.js";
export const LEVEL_LEGEND = "Levels: A = static inspection of files | B = deterministic checks/models (no game running) | C = live Studio playtest. Status: observed > confirmed > inferred > hypothetical.";
export const HONESTY = "Profiles are test configurations, not real players. Nothing here predicts how real people will behave.";
export function where(s) {
    if (!s)
        return "(no source location)";
    return `${s.file}:${s.lineStart}${s.lineEnd !== s.lineStart ? `-${s.lineEnd}` : ""}${s.instancePath ? ` [${s.instancePath}]` : ""}`;
}
export function indexSummary(index, journeys) {
    const lines = [];
    const g = index.gameType;
    lines.push(`# PlayerMind analysis`);
    lines.push(`Game type: ${g.type} (confidence ${g.confidence}${g.score ? `, score ${g.score}` : ""})${index.gameTypeCandidates.length > 1 ? `; also scored: ${index.gameTypeCandidates.filter((c) => c !== g && c.type !== "unknown").map((c) => `${c.type} ${c.score}`).join(", ")}` : ""}`);
    lines.push(`Files: ${index.stats.filesScanned} indexed (${index.stats.luauFiles} Luau), ${index.stats.filesReused} reused from cache, ${index.excluded.length} excluded.${index.revision ? ` Revision ${index.revision}.` : ""}`);
    lines.push("");
    if (index.xml?.length) {
        lines.push(`Roblox XML exports (${index.xml.length}). Visibility reflects saved properties.${index.xml.length > 8 ? " Showing the first eight." : ""}`);
        for (const x of index.xml.slice(0, 8))
            lines.push(`- ${x.file} · ${x.instances} instances, ${x.parts} parts, ${x.entries} controls, ${x.hiddenControls} hidden or disabled, ${x.scripts} embedded scripts skipped`);
    }
    lines.push("## Mechanics (kind: name [status/confidence] where)");
    const byKind = new Map();
    for (const m of index.mechanics) {
        const group = byKind.get(m.kind);
        if (group)
            group.push(m);
        else
            byKind.set(m.kind, [m]);
    }
    for (const [kind, ms] of [...byKind].sort()) {
        const items = ms.slice(0, 8).map((m) => `${m.name} [${m.provenance.status}/${m.provenance.confidence}] ${where(m.provenance.sources[0])}${m.provenance.sources.length > 1 ? ` +${m.provenance.sources.length - 1}` : ""}`);
        lines.push(`- ${kind}: ${items.join("; ")}${ms.length > 8 ? `; +${ms.length - 8} more` : ""}`);
    }
    if (index.economy) {
        const e = index.economy;
        lines.push("");
        lines.push(`## Economy model (confidence ${e.confidence})`);
        lines.push(`currency ${e.currency ?? "?"}, start ${e.startingAmount}, reward/action ${e.rewardPerAction ?? "?"} (${where(e.rewardSource)}), passive/s ${e.passiveIncomePerSecond ?? 0}`);
        lines.push(`priced items (${e.items.length}): ${e.items.slice(0, 10).map((i) => `${i.name}=${i.cost}`).join(", ")}${e.items.length > 10 ? ", ..." : ""}`);
        for (const n of e.notes)
            lines.push(`note: ${n}`);
    }
    const contracts = index.contracts;
    if (contracts?.persistence.dataStores || contracts?.persistence.sessionLibrary) {
        lines.push(`Shutdown · ${contracts.persistence.shutdown ?? "unknown"} · completion NOT_VERIFIED`);
    }
    for (const rc of (contracts?.receipts ?? []).slice(0, 5)) {
        lines.push(`Receipt · ${rc.file}:${rc.line} · ${rc.observation} · deduplication ${rc.durability}`);
    }
    const unresolved = index.requires.filter((r) => r.status === "unresolved");
    lines.push("");
    lines.push(`## Dependencies: ${index.requires.length} require() calls, ${index.requires.filter((r) => r.status === "resolved").length} resolved, ${unresolved.length} broken, ${index.requires.filter((r) => r.status === "dynamic").length} not statically resolvable, ${index.requires.filter((r) => r.status === "external").length} into packages or folders outside this checkout`);
    for (const u of unresolved.slice(0, 5))
        lines.push(`- broken: ${u.expression} at ${u.from}:${u.line}`);
    if (journeys) {
        lines.push("");
        lines.push("## Proposed journeys");
        for (const j of journeys)
            lines.push(`- ${j.id}: ${j.title} | profiles ${j.profiles.join(", ")} | levels ${j.levels.join(", ")}`);
    }
    if (index.unknowns.length) {
        lines.push("");
        lines.push("## Unknowns");
        for (const u of index.unknowns)
            lines.push(`- ${u}`);
    }
    return lines.join("\n");
}
export function findingLine(f) {
    return `[${f.severity.toUpperCase()}] ${f.title} (${f.level}, ${f.provenance.status}/${f.provenance.confidence}) ${where(f.provenance.sources[0])} id=${f.id}`;
}
export function frictionMarkdown(findings, index, runs, projectName, staleRuns = []) {
    const stale = new Set(staleRuns);
    const lines = [];
    lines.push(`# Player friction map: ${projectName}`);
    lines.push("");
    lines.push(`> ${HONESTY}`);
    lines.push(`> ${LEVEL_LEGEND}`);
    lines.push("");
    const count = (s) => findings.filter((f) => f.severity === s).length;
    lines.push(`Game type: **${index.gameType.type}** (${index.gameType.confidence} confidence). Findings: ${count("critical")} critical, ${count("high")} high, ${count("medium")} medium, ${count("low")} low.`);
    const live = runs.filter((r) => r.level === "C-live" && r.status !== "awaiting-observations" && r.outcome !== "not-run" && r.observations.some((o) => o.status === "observed") && !stale.has(r.id));
    lines.push(`Live playtests recorded: ${live.length}. ${live.length === 0 ? "Nothing in this report was observed in a running game." : ""}`);
    if (stale.size)
        lines.push(`Stale experiments: ${stale.size} run(s) were made on code, profiles or settings that have changed since. Their outcomes are not used here; rerun them with /playermind:verify.`);
    lines.push("");
    for (const f of findings) {
        lines.push(`## [${f.severity.toUpperCase()}] ${f.title}`);
        lines.push(`- Certainty: **${certaintyOf(f)}** (${checkedBy(f)}${checkedBy(f) === "live playtest" ? "" : ", not reproduced in Studio"}), ${basisOf(f)} | Level ${f.level} | ${f.provenance.status} | confidence ${f.provenance.confidence} | rule \`${f.rule}\``);
        lines.push(`- Profiles: ${f.profiles.join(", ")} | Scenario: ${f.scenario}`);
        lines.push(`- Where: ${f.provenance.sources.map(where).join(", ") || "n/a"}`);
        lines.push(`- Evidence: ${f.evidence}`);
        if (f.chain?.length)
            lines.push(`- Path: ${f.chain.map((c) => `${c.label} (${c.file}:${c.line})`).join(" -> ")}`);
        if (f.attack)
            lines.push(`- Attacker needs: ${f.attack.preconditions.join(" ")} | They get: ${f.attack.impact}`);
        lines.push(`- Fix: ${f.suggestedFix}`);
        lines.push(`- Retest: ${f.retest}`);
        if (f.provenance.limits)
            lines.push(`- Limits: ${f.provenance.limits}`);
        lines.push("");
    }
    if (findings.length === 0)
        lines.push("No friction findings. This only means the static rules and models found nothing; it is not a guarantee.");
    if (index.unknowns.length) {
        lines.push("## What PlayerMind could not check");
        for (const u of index.unknowns)
            lines.push(`- ${u}`);
    }
    return lines.join("\n");
}
export function runMarkdown(r, reused = false, brief = false) {
    const lines = [];
    lines.push(`# Run ${r.id}${reused ? " (reused: inputs unchanged since this run)" : ""}`);
    const v = verificationOf(r);
    lines.push(`${r.journeyId} as ${r.profileId} | level ${r.level} | test status **${v.status}** (${v.basis}) | outcome ${r.outcome} | status ${r.status} | confidence ${r.confidence}`);
    if (brief && r.level !== "C-live" && !r.observations.some((o) => o.source.startsWith("test:"))) {
        if (r.validity.overrides)
            lines.push("What-if " + JSON.stringify(r.validity.overrides));
        const key = r.observations.filter((o) => o.source === "economy-model" || o.source === "code-contract");
        const others = r.observations.filter((o) => !key.includes(o));
        for (const o of [...key, ...others.slice(0, 3)])
            lines.push(`[${o.status}] ${o.source} · ${o.summary}`);
        if (others.length > 3)
            lines.push(`${others.length - 3} more observations. Request full=true.`);
        if (r.limitations.some((l) => l.startsWith("Partial analysis")))
            lines.push("INCOMPLETE scan. Resolve warnings and repeat.");
        if (r.resolveBy?.[0])
            lines.push("Next · " + r.resolveBy[0]);
        lines.push("Offline estimate. Full assumptions and evidence in .playermind/runs/" + r.id + ".json");
        return lines.join("\n");
    }
    const metrics = Object.entries(r.metrics).filter(([, v]) => v !== null && v !== undefined);
    if (metrics.length)
        lines.push(`Metrics: ${metrics.map(([k, v]) => `${k}=${v}`).join(", ")}`);
    if (Object.keys(r.startingConditions).length)
        lines.push(`Start: ${JSON.stringify(r.startingConditions)}`);
    if (r.observations.length) {
        lines.push("Observations:");
        for (const o of r.observations.slice(0, 15))
            lines.push(`- [${o.level}/${o.status}] ${o.source}: ${o.summary}`);
        if (r.observations.length > 15)
            lines.push(`- ... ${r.observations.length - 15} more in .playermind/runs/${r.id}.json`);
    }
    if (r.resolveBy?.length) {
        lines.push("To settle it:");
        for (const x of r.resolveBy)
            lines.push(`- ${x}`);
    }
    if (r.limitations.length) {
        lines.push("Limitations:");
        for (const l of r.limitations.slice(0, 8))
            lines.push(`- ${l}`);
    }
    return lines.join("\n");
}
export function comparisonMarkdown(c) {
    const lines = [];
    lines.push(`# Comparison ${c.id}`);
    lines.push(`Hypothesis: ${c.hypothesis.text ? `${c.hypothesis.text} ` : ""}(${c.hypothesis.metric} should ${c.hypothesis.expect})`);
    lines.push(`Baseline: ${c.baseline.label} | Variant: ${c.variant.label}${c.variant.overrides ? ` ${JSON.stringify(c.variant.overrides)}` : ""} | level ${c.level}`);
    lines.push(`Verdict: **${c.verdict.toUpperCase()}**. ${c.reasoning}`);
    lines.push("");
    lines.push("| journey | profile | metric | baseline | variant |");
    lines.push("|---|---|---|---|---|");
    for (const r of c.rows)
        lines.push(`| ${r.journeyId} | ${r.profileId} | ${r.metric} | ${r.baseline ?? "n/a"} | ${r.variant ?? "n/a"} |`);
    if (c.confounders.length) {
        lines.push("");
        lines.push("Confounders:");
        for (const x of c.confounders)
            lines.push(`- ${x}`);
    }
    lines.push("");
    lines.push("Limitations:");
    for (const l of c.limitations)
        lines.push(`- ${l}`);
    return lines.join("\n");
}
