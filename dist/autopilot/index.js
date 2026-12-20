import { Engine } from "../engine.js";
import { assess } from "../gate.js";
import { loadProfiles } from "../profiles/index.js";
import { readJson, writeJsonAtomic } from "../util/fsSafe.js";
import { redact, stripControl } from "../util/redact.js";
import { baseline, focuses, plan, recommendations } from "./plan.js";
const safe = (v) => stripControl(redact(v)).replace(/\s+/g, " ").slice(0, 170);
const limit = 12_000_000;
async function load(path) {
    try {
        return baseline(await readJson(path, limit));
    }
    catch (error) {
        if (error instanceof SyntaxError)
            return null;
        throw error;
    }
}
// All entry points share this operation. The only runs created here are unsaved
// estimates. Never forward allowExec, infer a live pass or consume a capture.
export async function opAutopilot(root, opts = {}) {
    const focus = (opts.focus ?? "auto");
    const mode = opts.mode ?? process.env.PLAYERMIND_MODEL ?? "opus";
    if (!focuses.includes(focus))
        throw new Error("Choose a focus from " + focuses.join(", "));
    if (!["opus", "sonnet"].includes(mode))
        throw new Error("Choose opus or sonnet.");
    const e = new Engine(root);
    opts.signal?.throwIfAborted();
    const config = await e.requireInit();
    const path = e.ws.p("autopilot.json");
    const old = await load(path);
    const scan = await e.current();
    opts.signal?.throwIfAborted();
    const loaded = await loadProfiles(e.ws);
    const evidence = await e.frictionFindings(scan, loaded);
    const gate = assess(evidence, config.tests.map(t => t.name), {}, loaded.errors);
    const p = plan(scan, loaded.profiles, old, focus);
    const pending = old?.pending ?? [];
    const active = [...new Set([...pending, ...p.areas])];
    if (opts.fromEdit && active.length)
        p.next.pending = active;
    const previews = await e.previewBatch(scan, loaded.profiles, p.run, opts.signal);
    const rows = previews.map(r => ({
        journey: r.journeyId, profile: r.profileId, level: r.level,
        estimate: r.outcome === "fail" ? "risk" : r.outcome === "pass" ? "supported" : "unknown",
        firstItemSeconds: typeof r.metrics.secondsToFirstItem === "number" ? r.metrics.secondsToFirstItem : null,
    }));
    const journeys = new Set(rows.map(r => r.journey));
    const tests = config.tests.filter(t => t.covers?.some(s => scan.journeys.some(j => journeys.has(j.id) && j.scenario === s))).length;
    const retests = scan.journeys.filter(j => journeys.has(j.id)).map(j => ({
        journey: j.id, profile: rows.find(row => row.journey === j.id).profile,
    }));
    const needsSenses = focus === "live" || active.some(a => a === "shop" || a === "audio" || a === "ui");
    const issues = evidence.findings.filter(f => f.level !== "C-live").slice(0, mode === "opus" ? 5 : 2).map(f => {
        const source = f.provenance.sources[0];
        return { severity: f.severity, title: safe(f.title), at: source ? safe(source.file) + ":" + source.lineStart : undefined,
            fix: safe(f.suggestedFix), rule: safe(f.rule) };
    });
    const partial = !!gate.gaps.length || !!scan.index.stats.analysisFailed;
    const risk = rows.filter(r => r.estimate === "risk").length;
    const tools = recommendations(active, focus, gate.decision === "HOLD", !!tests);
    const total = p.changes.added + p.changes.edited + p.changes.removed;
    const summary = [
        `Autopilot · ${p.initial ? "baseline" : total + (total === 1 ? " source change" : " source changes")} · ${p.areas.join(", ") || (p.global ? "general" : focus)}`,
        `Offline estimates ${rows.length}/${p.total} refreshed · ${risk} risks · ${p.retired} retired. Gate ${gate.decision} · ${gate.blockers.length} blockers, ${gate.failures.length} failed/blocked runs, ${gate.gaps.length} gaps.`,
        ...(!p.initial && !partial ? [`Static findings · ${p.introduced} new, ${p.absent} no longer flagged. Confirm fixes separately.`] : []),
        ...(partial ? ["Incomplete review. Previous baseline retained. Check doctor and scan warnings."] : []),
        ...(tests ? [`${tests} matching test commands deferred.`] : []),
        ...(needsSenses ? ["Studio follow-up · check visual and sound feedback before and after the action."] : []),
        "No game edits, project commands or Studio runs.",
    ].join("\n");
    const lines = [summary];
    if (pending.length && !opts.fromEdit)
        lines.push("Earlier automatic checks · " + pending.join(", "));
    if (journeys.size)
        lines.push("Checked " + [...journeys].join(", "));
    for (const f of issues)
        lines.push(`- ${f.severity} · ${f.title}${f.at ? " · " + f.at : ""} · ${f.fix}`);
    for (const f of gate.failures.slice(0, 3))
        lines.push(`- ${f.status} ${f.journey}/${f.profile}`);
    const first = rows.find(row => row.journey === "J-first-upgrade" && row.firstItemSeconds !== null);
    if (first)
        lines.push(`Modeled first item · ${first.profile} · ${first.firstItemSeconds.toFixed(1)} s`);
    const priorities = {
        shop: "J-shop", economy: "J-first-upgrade", saves: "J-session-flow", audio: "J-first-reward",
        inventory: "J-inventory", multiplayer: "J-multiplayer", ui: "J-onboarding", gameplay: "J-progression",
    };
    const ranked = [focus, ...active].map(tag => priorities[tag]);
    const target = ranked.map(id => retests.find(t => t.journey === id)).find(Boolean) ?? retests[0];
    if (target)
        lines.push(`Suggested live retest · /playermind:experiment ${target.journey} ${target.profile} --level C`);
    if (p.retired)
        lines.push("Review removed coverage. A missing journey cannot establish a fix.");
    opts.signal?.throwIfAborted();
    if (!partial && JSON.stringify(old) !== JSON.stringify(p.next)) {
        await e.ws.assertSafe();
        opts.signal?.throwIfAborted();
        await writeJsonAtomic(path, p.next, false);
    }
    return {
        text: lines.join("\n"), summary, tools,
        data: { focus, mode, initial: p.initial, global: p.global, partial, changes: p.changes, areas: p.areas, earlierChecks: pending, total: p.total, rows, risk, retired: p.retired,
            introduced: p.introduced, absent: partial ? null : p.absent, gate: gate.decision, blockers: gate.blockers.length, failed: gate.failures.length,
            gaps: gate.gaps.length, issues, testsDeferred: tests, needsSenses, retests, tools },
    };
}
