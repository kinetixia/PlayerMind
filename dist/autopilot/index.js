import * as path from "node:path";
import { promises as fs } from "node:fs";
import { readFeedback } from "../feedback.js";
import { studioAvailable } from "../studio/project.js";
import { INTERFACE_FOCUS, describeView, flagEntry, saveView, takeView, viewState } from "./view.js";
import { decide, describe } from "./decision.js";
import { checkTiming, comparePace } from "./pace.js";
import { Engine } from "../engine.js";
import { assess } from "../gate.js";
import { loadProfiles } from "../profiles/index.js";
import { readJson, writeJsonAtomic } from "../util/fsSafe.js";
import { redact, stripControl } from "../util/redact.js";
import { baseline, focuses, plan, recommendations } from "./plan.js";
/** A folder with Luau or a Rojo project, or an empty folder next to an open Studio. */
async function looksRoblox(root) {
    const queue = [root];
    let left = 2000, visible = 0;
    for (const dir of queue)
        for (const f of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
            if (left-- <= 0)
                return false;
            if (f.name.startsWith(".") || f.name === "node_modules")
                continue;
            visible++;
            if (f.isFile() && (/\.(?:luau|rbxlx?|rbxmx?)$/i.test(f.name) || f.name.endsWith(".project.json")))
                return true;
            if (f.isDirectory() && path.relative(root, dir).split(path.sep).length < 5)
                queue.push(path.join(dir, f.name));
        }
    return !visible && studioAvailable();
}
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
    if (opts.fromEdit)
        e.waits = false;
    opts.signal?.throwIfAborted();
    if (opts.setup && !await e.ws.isInitialized() && await looksRoblox(e.ws.root))
        await e.ws.init();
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
        discreteSeconds: typeof r.metrics.discreteSecondsToFirstItem === "number" ? r.metrics.discreteSecondsToFirstItem : null,
        firstItemSeconds: typeof r.metrics.secondsToFirstItem === "number" ? r.metrics.secondsToFirstItem : null,
    }));
    const journeys = new Set(rows.map(r => r.journey));
    const tests = config.tests.filter(t => t.covers?.some(s => scan.journeys.some(j => journeys.has(j.id) && j.scenario === s))).length;
    const { state, comparisons } = comparePace(scan.index.economy, loaded.profiles, rows, old?.pace, opts.fromEdit);
    if (Object.keys(state).length)
        p.next.pace = state;
    const needsSenses = focus === "live" || active.some(a => a === "shop" || a === "audio" || a === "ui");
    const issues = evidence.findings.filter(f => f.level !== "C-live").slice(0, mode === "opus" ? 5 : 2).map(f => {
        const source = f.provenance.sources[0];
        return { id: f.id, severity: f.severity, title: safe(f.title), at: source ? safe(source.file) + ":" + source.lineStart : undefined,
            fix: safe(f.suggestedFix), rule: safe(f.rule) };
    });
    const partial = gate.incomplete || !!scan.index.stats.analysisFailed;
    const risk = rows.filter(r => r.estimate === "risk").length;
    const timing = checkTiming(scan.index.economy, loaded.profiles, evidence.runs, gate.executed);
    const decision = decide({ timing, journeys: scan.journeys, index: scan.index, gate, findings: evidence.findings,
        focus, active, rows, pace: comparisons, retired: p.retired, partial });
    const tools = recommendations(active, focus, gate.decision === "HOLD", !!tests);
    if (!tools.includes("*") && !tools.includes(decision.tool))
        tools.push(decision.tool);
    const retests = scan.journeys.filter(j => journeys.has(j.id)).map(j => {
        const candidates = rows.filter(r => r.journey === j.id);
        const chosen = candidates.find(r => decision.target?.journey === j.id && r.profile === decision.target.profile)
            ?? candidates.find(r => r.estimate === "risk") ?? candidates[0];
        return { journey: j.id, profile: chosen.profile };
    });
    const total = p.changes.added + p.changes.edited + p.changes.removed;
    // Look before anything is reported, so that the picture leads the answer.
    let view;
    const eyes = await viewState(e.ws), viewMode = config.view?.mode ?? "auto";
    const wantsView = opts.look === "always" || opts.look === "auto" && viewMode !== "off" && (!!eyes.due || INTERFACE_FOCUS.includes(focus));
    const player = wantsView ? loaded.profiles.find(p => p.id === (opts.profile ?? config.view?.profile ?? "casual")) : undefined;
    if (wantsView && !player)
        throw new Error("Unknown player profile. Choose from " + loaded.profiles.map(p => p.id).join(", "));
    if (player && (studioAvailable() || eyes.due || opts.look === "always")) {
        const wrong = new Set((await readFeedback(e.ws)).filter(i => i.verdict === "wrong").map(i => i.target));
        view = await takeView(e, eyes, { profile: player, image: viewMode !== "numbers", edge: mode === "opus" ? 1024 : 768, allow: opts.allowPlaytest === true,
            ignore: r => wrong.has(flagEntry(r.key).target), ...(opts.expect ? { expect: opts.expect } : {}), ...(opts.press ? { press: opts.press } : {}), ...(opts.signal ? { signal: opts.signal } : {}) });
        if (view.status === "seen")
            await saveView(e.ws, eyes);
    }
    const summary = [
        `Autopilot · ${p.initial ? "baseline" : total + (total === 1 ? " source change" : " source changes")} · ${p.areas.join(", ") || (p.global ? "general" : focus)}`,
        `Offline estimates ${rows.length}/${p.total} refreshed · ${risk} risks · ${p.retired} retired. Gate ${gate.decision} · ${gate.blockers.length} blockers, ${gate.failures.length} failed/blocked runs, ${gate.gaps.length} gaps.`,
        ...(!p.initial && !partial ? [`Static findings · ${p.introduced} new, ${p.absent} no longer flagged. Confirm fixes separately.`] : []),
        ...(partial ? ["Incomplete review. Previous baseline retained. Check doctor and scan warnings."] : []),
        ...(tests ? [`${tests} matching test commands deferred.`] : []),
        ...(needsSenses && !view?.screens.length ? ["Studio follow-up · check visual and sound feedback before and after the action."] : []),
        `Next review · ${decision.action} · ${decision.tool}. No game edits or project commands.${view?.screens.length ? "" : " No Studio runs."}`,
    ].join("\n");
    const lines = [summary];
    if (view)
        lines.push(...describeView(view, player, mode === "opus" ? 8 : 4));
    if (view?.screens.some(s => s.remarks.length))
        lines.push("These points come from the running game, so fix those in scope first and call again to compare. After that:");
    lines.push(describe(decision, mode === "sonnet"));
    for (const reason of gate.gaps.slice(0, 2))
        lines.push("- " + safe(reason));
    if (pending.length && !opts.fromEdit)
        lines.push("Earlier automatic checks · " + pending.join(", "));
    if (journeys.size)
        lines.push("Checked " + [...journeys].join(", "));
    for (const f of issues)
        lines.push(`- ${f.id} · ${f.severity} · ${f.title}${f.at ? " · " + f.at : ""} · ${f.fix}`);
    for (const f of gate.failures.slice(0, 3))
        lines.push(`- ${f.status} ${f.journey}/${f.profile}`);
    const first = rows.find(row => row.journey === "J-first-upgrade" && row.firstItemSeconds !== null && (!decision.target || row.profile === decision.target.profile));
    if (first && decision.action !== "compare")
        lines.push(`Modeled first item · ${first.profile} · ${first.firstItemSeconds.toFixed(1)} s continuous${first.discreteSeconds == null ? "" : `, ${first.discreteSeconds} s in full actions`}`);
    const target = decision.target;
    const command = target && ["playtest", "inspect", "compare"].includes(decision.action) && decision.tool !== "security";
    if (command)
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
        text: lines.join("\n"), summary, tools, ...(view?.images.length ? { images: view.images } : {}),
        data: { ...(view ? { view: { status: view.status, profile: player.id, screens: view.screens, notes: view.lines } } : {}), focus, mode, decision, timing, pace: comparisons, initial: p.initial, global: p.global, partial, changes: p.changes, areas: p.areas, earlierChecks: pending, total: p.total, rows, risk, retired: p.retired,
            introduced: p.introduced, absent: partial ? null : p.absent, gate: gate.decision, blockers: gate.blockers.length, failed: gate.failures.length,
            gaps: gate.gaps.length, issues, testsDeferred: tests, needsSenses, retests, tools },
    };
}
