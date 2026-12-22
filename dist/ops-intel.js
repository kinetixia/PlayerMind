import { coverageLines } from "./report/coverage.js";
import { matchFindings } from "./compare/findings.js";
// Project-level intelligence on top of the engine: the security report, the
// economy report, the system map, update impact and the player swarm. Each
// returns compact text for Claude and structured data for programs, and each
// keeps code reading, calculation, hypothesis and live observation apart.
import { Engine, EngineError } from "./engine.js";
import { buildFlow } from "./analyze/flow.js";
import { runStaticChecks } from "./checks/static.js";
import { sameSource, snapshot } from "./compare/index.js";
import { economyIntel, economyIntelMarkdown, economyIntelFindings } from "./economy/intel.js";
import { forecast, forecastMarkdown } from "./economy/forecast.js";
import { simulateEconomy } from "./economy/simulate.js";
import { loadProfiles } from "./profiles/index.js";
import { certaintyOf, checkedBy } from "./report/verdict.js";
import { runAgents, agentsMarkdown } from "./agents/index.js";
import { where } from "./report/markdown.js";
const SECURITY_RULE = /^(integrity\/|monetization\/receipt|economy\/sell-loop|run\/(?:exploit|changes-other-player|paid-per-message|purchase|breaks-on-bad-input))/;
function findingBlock(f) {
    const L = [`- [${f.severity.toUpperCase()}] ${f.title}`];
    L.push(`  where: ${f.provenance.sources.slice(0, 4).map(where).join(", ") || "n/a"}`);
    L.push(`  why: ${f.evidence}`);
    if (f.chain?.length)
        L.push(`  path: ${f.chain.map((c) => `${c.label} (${c.file}:${c.line})`).join(" -> ")}`);
    if (f.attack)
        L.push(`  attacker needs: ${f.attack.preconditions.join(" ")}`, `  impact: ${f.attack.impact}`);
    L.push(`  certainty: ${certaintyOf(f)}, ${f.level === "C-live" ? "seen in a live playtest" : `${checkedBy(f)}, not reproduced in Studio`} (confidence ${f.provenance.confidence}, ${f.provenance.status}, rule ${f.rule})`);
    L.push(`  fix: ${f.suggestedFix}`);
    return L;
}
/** Security findings split by how they're known: reproduced live, certain from the code, or possible. */
export async function opSecurity(root) {
    const e = new Engine(root);
    await e.requireInit();
    const { findings, index } = await e.frictionFindings();
    const sec = findings.filter((f) => SECURITY_RULE.test(f.rule) || (f.level === "C-live" && f.scenario === "adversarial"));
    const live = sec.filter((f) => f.level === "C-live" && f.provenance.status === "observed");
    const confirmed = sec.filter((f) => !live.includes(f) && certaintyOf(f) === "CONFIRMED");
    const possible = sec.filter((f) => !live.includes(f) && !confirmed.includes(f));
    const c = index.contracts?.remotes;
    const receipts = index.contracts?.receipts ?? [];
    const L = ["# Security report", "Static coverage is limited. Permissions, ownership, retries and runtime validation require independent checks."];
    L.push(...coverageLines(index.contracts, 12));
    for (const rc of receipts.slice(0, 10))
        L.push(`Receipt at ${rc.file}:${rc.line} · ${rc.observation} · durable deduplication ${rc.durability}`);
    const played = sec.filter((f) => checkedBy(f) === "simulated run").length;
    if (played)
        L.push(`${played} issue(s) worked when a simulated player sent changed messages to the game's real server code.`);
    L.push(live.length ? `${live.length} issue(s) were reproduced in a live playtest.` : played ? "Nothing below was reproduced in Studio." : "Nothing below was reproduced in a running game. Everything comes from reading the code (level A) or calculating from config (level B).");
    if (c)
        L.push(`Coverage: ${c.handlers} server handler(s), ${c.followed} followed, ${c.allChecked} with recognized checks for each used argument. ${c.unfollowed.length ? `Not followed (forwarded with ... or defined elsewhere): ${c.unfollowed.slice(0, 6).join(", ")}${c.unfollowed.length > 6 ? ", ..." : ""}.` : ""}`);
    L.push("");
    const section = (title, list, empty) => {
        L.push(`## ${title} (${list.length})`);
        if (!list.length)
            L.push(empty);
        for (const f of list.slice(0, 25))
            L.push(...findingBlock(f));
        if (list.length > 25)
            L.push(`- ... ${list.length - 25} more in .playermind/findings.json`);
        L.push("");
    };
    if (live.length)
        section("Reproduced in a live playtest", live, "");
    section("Confirmed in code", confirmed, "None.");
    section("Possible: a pattern match a caller, wrapper or framework could cancel", possible, "None.");
    L.push("To reproduce one: /playermind:experiment J-adversarial adversarial --level C with Roblox Studio connected, in a test place. Never point exploit tests at a live game's DataStores.");
    return { text: L.join("\n"), data: { receipts, writes: index.contracts?.writes, unverifiedWrites: index.contracts?.unverifiedWrites, coverage: index.contracts?.coverage, handlers: c, live: live.length, confirmed: confirmed.length, possible: possible.length, findings: sec.map((f) => f.id) } };
}
export async function opForecast(root, opts) {
    const e = new Engine(root);
    const { index } = await e.current();
    if (index.unknowns.some((s) => s.startsWith("Partial analysis:")))
        throw new EngineError("Resolve partial analysis warnings before forecasting.");
    if (!index.economy)
        throw new EngineError("Forecast needs an economy model. Check the analysis summary.");
    const { profiles } = await loadProfiles(e.ws);
    const profile = profiles.find((p) => p.id === (opts.profile ?? "first-time"));
    if (!profile)
        throw new EngineError("Unknown forecast profile. Use playermind profiles.");
    const data = forecast(index.economy, profile, opts);
    return { text: forecastMarkdown(data), data };
}
export async function opEconomy(root) {
    const e = new Engine(root);
    await e.requireInit();
    const { index } = await e.current();
    if (!index.economy)
        return { text: "No economy values (prices, rewards, odds) were found in the scanned config modules, so there's nothing to calculate. See the unknowns in /playermind:start analyze.", data: null };
    const { profiles } = await loadProfiles(e.ws);
    const x = economyIntel(index.economy, profiles);
    const fs = economyIntelFindings(x);
    let text = economyIntelMarkdown(x);
    const costs = index.economy.costs ?? [];
    if (costs.length)
        text += "\n\n## Cost evidence\n" + costs.slice(0, 20).map(c => `- ${c.path} · ${c.amount} ${c.currency ?? "unit unknown"} · ${c.kind} (${c.issue ?? c.basis}, ${c.timed ? "modeled" : "excluded"}) · ${c.source.file}:${c.source.lineStart}` +
            (c.use ? ` · debited at ${c.use.file}:${c.use.lineStart}` : "") + (c.unlock ? " · requires " + c.unlock : "") +
            (c.effect ? ` · ${c.effect.kind} ${c.effect.value}` : "")).join("\n");
    text += "\n" + index.economy.notes.slice(0, 8).join("\n");
    if (fs.length)
        text += `\n\n## Findings\n${fs.map((f) => `- [${f.severity.toUpperCase()}] ${f.title} (${f.provenance.status})`).join("\n")}`;
    return { text, data: { ...x, costs, notes: index.economy.notes } };
}
function remoteMap(pa) {
    const flow = buildFlow(pa);
    const map = new Map();
    const get = (n) => {
        let r = map.get(n);
        if (!r)
            map.set(n, (r = { name: n, firedFrom: [], handledAt: [], checked: null, reaches: [] }));
        return r;
    };
    for (const m of pa.index.mechanics)
        if (m.kind === "remote" && m.provenance.method.startsWith("roblox-xml:"))
            get(m.name);
    for (const a of pa.analyses) {
        for (const f of a.facts.remotesFiredFromClient)
            if (f.named !== false)
                get(f.name).firedFrom.push(`${a.path}:${f.line}`);
        if (a.scriptType === "client")
            continue;
        for (const h of a.facts.remoteHandlers) {
            if (h.shared)
                continue;
            const r = get(h.remote);
            r.handledAt.push(`${a.path}:${h.line}`);
            const ok = h.followed !== false ? !!h.allChecked : null;
            r.checked = r.checked === false ? false : ok;
            for (const w of h.unvalidatedWrites)
                r.reaches.push(`${w.target ?? "a value"} at ${a.path}:${w.line} (unchecked "${w.param}")`);
            for (const fw of h.forwards ?? []) {
                const sink = flow.resolve(a.path, fw.fn, fw.qual);
                const chain = sink ? flow.reach(sink, fw.arg) : null;
                if (chain)
                    r.reaches.push(`${chain.map((c) => c.label).join(" -> ")} at ${chain.at(-1).file}:${chain.at(-1).line} (unchecked "${fw.param}")`);
            }
        }
    }
    return [...map.values()].sort((x, y) => x.name.localeCompare(y.name));
}
/** The game's architecture: remotes and what they reach, module hubs, data and money code; or one file's neighbourhood. */
export async function opMap(root, o = {}) {
    const e = new Engine(root);
    await e.requireInit();
    const { index, analysis } = await e.current();
    const flow = buildFlow(analysis);
    const L = [];
    if (o.file) {
        const rec = index.files.find((f) => f.path === o.file);
        if (!rec)
            throw new EngineError(`${o.file} isn't in the index. Use a project-relative path like src/server/Shop.server.luau.`);
        const deps = flow.requires(o.file);
        const users = flow.requiredBy(o.file);
        const affected = dependentsOf(analysis, [o.file]);
        const a = analysis.analyses.find((x) => x.path === o.file);
        L.push(`# ${o.file}${rec.instancePath ? ` [${rec.instancePath}]` : ""} (${rec.scriptType ?? rec.kind})`);
        L.push(`Requires (${deps.length}): ${deps.join(", ") || "nothing resolved"}`);
        L.push(`Required by (${users.length}): ${users.join(", ") || "nothing"}`);
        L.push(`A change here can reach ${affected.length - 1} other file(s) through requires and shared remotes.`);
        const xml = index.xml?.find((x) => x.file === o.file);
        if (xml) {
            L.push(`${xml.instances} instances, ${xml.parts} parts, ${xml.entries} controls, ${xml.hiddenControls} hidden or disabled. Embedded scripts skipped: ${xml.scripts}.`);
            for (const m of index.mechanics.filter((m) => m.provenance.sources.some((x) => x.file === o.file)).slice(0, 30)) {
                L.push(`- ${m.kind} ${m.name} (${m.provenance.status}) ${where(m.provenance.sources.find((x) => x.file === o.file))}`);
            }
        }
        if (a) {
            const mech = a.mechanics.map((m) => `${m.kind}:${m.name}`);
            if (mech.length)
                L.push(`Mechanics: ${mech.slice(0, 15).join(", ")}`);
            if (a.facts.remoteHandlers.length)
                L.push(`Handles: ${a.facts.remoteHandlers.map((h) => `${h.remote} (line ${h.line}${h.followed === false ? ", not followed" : h.allChecked ? ", checks its arguments" : ", unchecked arguments"})`).join("; ")}`);
            if (a.facts.remotesFiredFromClient.length)
                L.push(`Fires to server: ${[...new Set(a.facts.remotesFiredFromClient.map((r) => r.name))].join(", ")}`);
            if (a.facts.dataStoreCalls.length)
                L.push(`DataStore calls: ${a.facts.dataStoreCalls.map((c) => `${c.method}:${c.line}${c.protected ? "" : " (no pcall here)"}`).join(", ")}`);
        }
        return { text: L.join("\n"), data: { file: o.file, requires: deps, requiredBy: users, affected, xml } };
    }
    const remotes = remoteMap(analysis).filter((r) => !o.remote || r.name.toLowerCase().includes(o.remote.toLowerCase()));
    L.push(`# System map (${index.gameType.type}, ${index.stats.luauFiles} Luau files)`);
    L.push("");
    L.push(`## Remotes (${remotes.length}): client -> server -> what it reaches`);
    for (const r of remotes.slice(0, 40)) {
        const state = r.handledAt.length === 0 ? "NO SERVER HANDLER FOUND" : r.checked === null ? "handler not followed" : r.checked ? "every client argument checked" : "unchecked client arguments";
        L.push(`- ${r.name}: fired from ${r.firedFrom.slice(0, 3).join(", ") || (r.name.includes(".Client:") ? "(Knit: clients call it through KnitClient, not traced)" : "(no client call found)")} | handled at ${r.handledAt.slice(0, 3).join(", ") || "-"} | ${state}`);
        for (const x of r.reaches.slice(0, 3))
            L.push(`  reaches ${x}`);
    }
    if (remotes.length > 40)
        L.push(`- ... ${remotes.length - 40} more (filter with remote=...)`);
    const hubs = index.files.filter((f) => f.kind === "luau").map((f) => ({ f: f.path, n: flow.requiredBy(f.path).length })).filter((x) => x.n > 0).sort((a, b) => b.n - a.n).slice(0, 8);
    L.push("");
    L.push("## Most depended-on modules (a change here touches the most code)");
    for (const h of hubs)
        L.push(`- ${h.f}: required by ${h.n} file(s)`);
    const data = analysis.analyses.filter((a) => !a.library && (a.facts.dataStoreCalls.length || a.facts.usesSessionLibrary));
    L.push("");
    L.push(`## Saved data: ${data.length} file(s)`);
    for (const a of data.slice(0, 8))
        L.push(`- ${a.path}: ${a.facts.usesSessionLibrary ? "session library" : [...new Set(a.facts.dataStoreCalls.map((c) => c.method))].join(", ")}${a.facts.playerRemoving ? ", saves on leave" : ""}${a.facts.bindToClose ? ", BindToClose" : ""}`);
    const money = analysis.analyses.filter((a) => a.facts.processReceipt || a.facts.promptsProductPurchase.length || a.mechanics.some((m) => m.kind === "monetization"));
    if (money.length) {
        L.push("");
        L.push(`## Robux purchases: ${money.map((a) => a.path).join(", ")}`);
    }
    return { text: L.join("\n"), data: { remotes, hubs, dataFiles: data.map((a) => a.path) } };
}
/** Files reached from `changed` through reverse requires and shared remote names, changed files included. */
export function dependentsOf(pa, changed, maxDepth = 6) {
    const reverse = new Map();
    const namesByFile = new Map();
    const filesByName = new Map();
    for (const edge of pa.index.requires) {
        if (edge.status !== "resolved" || !edge.resolvedTo)
            continue;
        if (!reverse.has(edge.resolvedTo))
            reverse.set(edge.resolvedTo, new Set());
        reverse.get(edge.resolvedTo).add(edge.from);
    }
    for (const { path, facts } of pa.analyses) {
        const names = new Set([...facts.remotesHandledOnServer, ...facts.remotesFiredFromClient.map((r) => r.name), ...facts.remotesFiredToClient, ...facts.remotesListenedOnClient]);
        namesByFile.set(path, names);
        for (const name of names) {
            if (!filesByName.has(name))
                filesByName.set(name, new Set());
            filesByName.get(name).add(path);
        }
    }
    const seen = new Set(changed);
    let frontier = [...seen];
    for (let d = 0; d < maxDepth && frontier.length; d++) {
        const next = [];
        const visit = (file) => {
            if (seen.has(file))
                return;
            seen.add(file);
            next.push(file);
        };
        for (const file of frontier) {
            reverse.get(file)?.forEach(visit);
            for (const name of namesByFile.get(file) ?? []) {
                filesByName.get(name)?.forEach(visit);
                filesByName.delete(name);
            }
        }
        frontier = next;
    }
    return [...seen].sort();
}
/** What an update changes: files, systems reached, and the security / economy / reference picture before and after. */
export async function opImpact(root, o = {}) {
    const e = new Engine(root);
    const config = await e.requireInit();
    const baseSpec = o.base ?? "HEAD";
    const headSpec = o.head ?? "WORKTREE";
    const base = await snapshot(e, baseSpec);
    const head = await snapshot(e, headSpec);
    sameSource(base, head);
    const { profiles } = await loadProfiles(e.ws);
    const hashes = (idx) => new Map(idx.files.filter((f) => f.kind === "luau" || f.kind === "rojo-project" || f.kind === "roblox-xml").map((f) => [f.path, f.sha256]));
    const bh = hashes(base.pa.index);
    const hh = hashes(head.pa.index);
    const added = [...hh.keys()].filter((p) => !bh.has(p));
    const removed = [...bh.keys()].filter((p) => !hh.has(p));
    const modified = [...hh.keys()].filter((p) => bh.has(p) && bh.get(p) !== hh.get(p));
    const changed = [...added, ...modified];
    const touched = new Set([...dependentsOf(base.pa, [...removed, ...modified]), ...dependentsOf(head.pa, changed)]);
    const reach = [...touched].filter((file) => hh.has(file)).sort();
    const systems = new Map();
    for (const m of [...base.pa.index.mechanics, ...head.pa.index.mechanics]) {
        const files = [...new Set(m.provenance.sources.map((s) => s.file))].filter((f) => touched.has(f));
        if (files.length && m.kind !== "lifecycle")
            systems.set(`${m.kind}: ${m.name}`, files);
    }
    const allFindings = (pa) => [...runStaticChecks(pa, config), ...(pa.index.economy ? economyIntelFindings(economyIntel(pa.index.economy, profiles)) : [])];
    const bf = allFindings(base.pa);
    const hf = allFindings(head.pa);
    const { introduced, gone } = matchFindings(bf, hf);
    const partial = [...new Set([base, head].flatMap(({ pa }) => pa.index.unknowns.filter((x) => x.startsWith("Partial analysis:"))))];
    const resolved = partial.length ? [] : gone;
    const sec = (l) => l.filter((f) => SECURITY_RULE.test(f.rule));
    const broken = (pa) => pa.index.requires.filter((r) => r.status === "unresolved").length;
    const econRows = [];
    for (const id of ["first-time", "casual", "progression"]) {
        const p = profiles.find((x) => x.id === id);
        if (!p)
            continue;
        const b = base.pa.index.economy ? simulateEconomy(base.pa.index.economy, p) : null;
        const h = head.pa.index.economy ? simulateEconomy(head.pa.index.economy, p) : null;
        for (const m of ["secondsToFirstItem", "itemsAffordableInSession"]) {
            const before = b?.[m] ?? null;
            const after = h?.[m] ?? null;
            if (before !== after)
                econRows.push({ profile: id, metric: m, before, after });
        }
    }
    const priceChanges = [];
    const bItems = new Map((base.pa.index.economy?.items ?? []).map((i) => [`${i.source.file}|${i.path}`, i.cost]));
    for (const i of head.pa.index.economy?.items ?? []) {
        const before = bItems.get(`${i.source.file}|${i.path}`);
        if (before !== undefined && before !== i.cost)
            priceChanges.push(`${i.name}: ${before} -> ${i.cost}`);
    }
    const L = [`# Update impact: ${base.label} -> ${head.label}`];
    L.push(...partial.slice(0, 5));
    L.push(`Files: ${modified.length} changed, ${added.length} added, ${removed.length} removed. Reaches ${Math.max(0, reach.length - changed.length)} more file(s) through requires and shared remotes.`);
    if (!changed.length && !removed.length)
        L.push("No indexed script, XML or Rojo file differs between the two versions.");
    for (const f of [...modified.map((x) => `~ ${x}`), ...added.map((x) => `+ ${x}`), ...removed.map((x) => `- ${x}`)].slice(0, 20))
        L.push(`  ${f}`);
    L.push("");
    L.push(`## Systems touched (${systems.size})`);
    for (const [k, files] of [...systems].slice(0, 20))
        L.push(`- ${k} (${files.slice(0, 3).join(", ")})`);
    L.push("");
    L.push(`## Security: ${sec(resolved).length} resolved, ${sec(introduced).length} new (now ${sec(hf).length} in total)`);
    for (const f of sec(introduced).slice(0, 10))
        L.push(`- NEW [${f.severity.toUpperCase()}] ${f.title} (${where(f.provenance.sources[0])})`);
    for (const f of sec(resolved).slice(0, 10))
        L.push(`- resolved: ${f.title}`);
    const other = (l) => l.filter((f) => !SECURITY_RULE.test(f.rule));
    L.push("");
    L.push(`## Other findings: ${other(resolved).length} resolved, ${other(introduced).length} new`);
    for (const f of other(introduced).slice(0, 10))
        L.push(`- NEW [${f.severity.toUpperCase()}] ${f.title} (${where(f.provenance.sources[0])})`);
    for (const f of other(resolved).slice(0, 6))
        L.push(`- resolved: ${f.title}`);
    L.push("");
    L.push(`## Broken requires: ${broken(base.pa)} -> ${broken(head.pa)}`);
    L.push("");
    L.push(`## Economy (level B, calculated): ${priceChanges.length} price change(s)${priceChanges.length ? `: ${priceChanges.slice(0, 8).join(", ")}` : ""}`);
    for (const r of econRows)
        L.push(`- ${r.profile} ${r.metric}: ${r.before ?? "n/a"} -> ${r.after ?? "n/a"}`);
    const regressions = sec(introduced).length + other(introduced).filter((f) => f.severity === "high" || f.severity === "critical").length + Math.max(0, broken(head.pa) - broken(base.pa));
    const gains = sec(resolved).length + other(resolved).filter((f) => f.severity === "high" || f.severity === "critical").length;
    L.push("");
    if (partial.length)
        L.push("Coverage is incomplete. Resolve the scan warnings before judging regressions or fixes.");
    else
        L.push(`Summary: ${regressions ? `${regressions} possible regression(s)` : "no new high-impact problems found"}${gains ? `, ${gains} high-impact problem(s) fixed` : ""}. Static and calculated only: to confirm, run /playermind:verify (and your own tests with --allow-exec), then replay the affected journeys in Studio.`);
    return { text: L.join("\n"), data: { partial, added, removed, modified, reach, systems: Object.fromEntries(systems), introduced: introduced.map((f) => f.id), resolved: resolved.map((f) => f.id), economy: econRows, priceChanges } };
}
const SWARM = [
    { agent: "New player", profile: "first-time", strategy: "Doesn't know the game. Looks for the first reward and the first upgrade, and gives up when nothing tells it what to do." },
    { agent: "Casual player", profile: "casual", strategy: "Short sessions, buys in shop order, doesn't optimise. Notices slow progress and repetition." },
    { agent: "Competitive player", profile: "competitive", strategy: "Buys by payback, looks for the fastest route and for anything overpowered or exploitable." },
    { agent: "Exploit hunter", profile: "adversarial", strategy: "Fires any remote with any arguments, as often as it likes; looks for money, item and permission exploits." },
    { agent: "Free-to-play player", profile: "free-to-play", strategy: "Never pays Robux. Measures how far progression goes without passes and how long rare drops take." },
    { agent: "Advanced player", profile: "advanced", strategy: "Long sessions at a high pace, best buying order. Looks for late-game walls and content that runs out." },
];
const dur = (s) => (s === null || s === undefined ? "not reached" : s < 90 ? `${Math.round(s)} s` : s < 5400 ? `${Math.round(s / 60)} min` : `${Math.round((s / 3600) * 10) / 10} h`);
/** Six player agents, each with its own goal and strategy, reading the same evidence. No agent "plays": what needs a running game is listed as a live test. */
export async function opSwarm(root) {
    const e = new Engine(root);
    await e.requireInit();
    const { findings, index, journeys } = await e.frictionFindings();
    const { profiles } = await loadProfiles(e.ws);
    const x = index.economy ? economyIntel(index.economy, profiles) : null;
    const byProfile = (id) => findings.filter((f) => f.profiles.includes(id));
    const reports = [];
    for (const a of SWARM) {
        const p = profiles.find((q) => q.id === a.profile);
        if (!p)
            continue;
        const r = { agent: a.agent, profile: a.profile, strategy: a.strategy, conclusions: [], liveTests: [] };
        const econ = index.economy ? simulateEconomy(index.economy, p) : null;
        const pe = x?.profiles.find((q) => q.profileId === p.id);
        const tagOf = (f) => (f.level === "C-live" ? "seen live" : f.provenance.status === "hypothetical" ? "hypothesis" : f.level === "B-deterministic" ? "calculated" : "code");
        const addFindings = (list, n = 4) => {
            for (const f of list.slice(0, n))
                r.conclusions.push({ tag: tagOf(f), text: `${f.title} [${certaintyOf(f)}]`, evidence: where(f.provenance.sources[0]) });
        };
        if (a.profile === "first-time" || a.profile === "casual") {
            if (econ?.secondsToFirstReward != null)
                r.conclusions.push({ tag: "calculated", text: `First reward after about ${dur(econ.secondsToFirstReward)} at ${p.params.actionsPerMinute} actions/min.`, evidence: where(index.economy?.rewardSource) });
            if (econ?.secondsToFirstItem != null)
                r.conclusions.push({ tag: "calculated", text: `First purchase (${econ.firstItem}, ${econ.firstItemCost}) after ${dur(econ.secondsToFirstItem)} continuous${econ.discreteSecondsToFirstItem == null ? "" : `, ${dur(econ.discreteSecondsToFirstItem)} discrete`}. Patience assumed ${p.params.patienceSeconds} s.${econ.secondsToFirstItem > p.params.patienceSeconds * 3 ? " That's past the point this profile is assumed to give up." : ""}`, evidence: where(index.economy?.items[0]?.source) });
            if (econ?.itemsAffordableInSession != null)
                r.conclusions.push({ tag: "calculated", text: `${econ.itemsAffordableInSession} item(s) bought in a ${p.params.sessionMinutes}-minute session.` });
            const rewardSources = index.mechanics.filter((m) => ["reward", "quest", "zone", "egg", "round", "tycoon-dropper"].includes(m.kind)).length;
            if (a.profile === "casual" && index.economy && rewardSources <= 1)
                r.conclusions.push({ tag: "hypothesis", text: "Only one way to earn was found in the code, so play may feel repetitive once the first upgrades are bought. Content built in Studio isn't visible offline." });
            addFindings(byProfile(a.profile).filter((f) => f.category !== "integrity"));
            for (const j of journeys.filter((j) => ["onboarding", "first-reward", "shop"].includes(j.scenario) && j.profiles.includes(a.profile)).slice(0, 2))
                r.liveTests.push(`/playermind:experiment ${j.id} ${a.profile} --level C (${j.title})`);
        }
        else if (a.profile === "competitive") {
            const [shop, best] = pe?.strategies ?? [];
            if (shop && best)
                r.conclusions.push({ tag: "calculated", text: `All upgrades: ${dur(shop.secondsToAllUpgrades)} in shop order vs ${dur(best.secondsToAllUpgrades)} by best payback (${best.order.slice(0, 4).join(", ")}...), multiplier mode ${x?.multiplierMode}.` });
            const ranked = (x?.items ?? []).filter((i) => i.paybackSeconds !== null).sort((m, n) => m.paybackSeconds - n.paybackSeconds).slice(0, 3);
            if (ranked.length)
                r.conclusions.push({ tag: "calculated", text: `Best value: ${ranked.map((i) => `${i.name} (pays back in ${dur(i.paybackSeconds)})`).join(", ")}.`, evidence: where(ranked[0].source) });
            for (const i of (x?.items ?? []).filter((i) => i.useless || i.dominatedBy).slice(0, 3))
                r.conclusions.push({ tag: "calculated", text: `Skips ${i.name}: ${i.useless ? `${i.useless} (only if the game doesn't stack multipliers)` : `${i.dominatedBy} does as much for less`}.`, evidence: where(i.source) });
            addFindings(findings.filter((f) => ["integrity/reward-remote-no-cooldown", "economy/sell-loop", "integrity/check-then-spend-race", "economy/dominated-upgrade"].includes(f.rule)), 4);
        }
        else if (a.profile === "adversarial") {
            const sec = findings.filter((f) => SECURITY_RULE.test(f.rule));
            const c = index.contracts?.remotes;
            if (c)
                r.conclusions.push({ tag: "code", text: `${c.handlers} server handler(s): ${c.allChecked} with recognized checks, ${c.followed - c.allChecked} with incomplete checks, ${c.unfollowed.length} couldn't be followed.` });
            r.conclusions.push({ tag: "code", text: `${sec.filter((f) => certaintyOf(f) === "CONFIRMED").length} confirmed and ${sec.filter((f) => certaintyOf(f) !== "CONFIRMED").length} possible security problem(s). None reproduced unless a live run says so.` });
            addFindings(sec, 5);
            for (const f of sec.slice(0, 3))
                r.liveTests.push(`In a test place: ${f.retest}`);
        }
        else if (a.profile === "free-to-play") {
            if (x?.freeVsPaid) {
                const b = x.freeVsPaid.byProfile.find((q) => q.profileId === p.id);
                if (b)
                    r.conclusions.push({ tag: "calculated", text: `Buying everything takes ${dur(b.free)} without ${x.freeVsPaid.pass} and ${dur(b.paid)} with it (x${x.freeVsPaid.multiplier}, ${x.freeVsPaid.robux} R$).` });
            }
            else if (x?.paid.length)
                r.conclusions.push({ tag: "code", text: `${x.paid.length} Robux item(s) found (${x.paid.slice(0, 4).map((q) => q.name).join(", ")}), none with a multiplier next to its price, so the free path isn't slowed in the model.` });
            else
                r.conclusions.push({ tag: "code", text: "No Robux prices were found in config; passes sold through code only aren't visible here." });
            if (pe)
                r.conclusions.push({ tag: "calculated", text: `Without paying: ${pe.strategies[0]?.itemsInSession ?? 0} item(s) per ${p.params.sessionMinutes}-minute session, everything after ${dur(pe.allItemsAt)}.` });
            for (const o of (x?.odds ?? []).filter((q) => q.expected))
                r.conclusions.push({ tag: "calculated", text: `${o.rarest.name} from ${o.group}: ${Number((o.rarest.chance * 100).toPrecision(4))}% per open, about ${dur(o.expected.secondsByProfile[p.id])} of play on average.`, evidence: where(o.source) });
        }
        else if (a.profile === "advanced") {
            if (econ?.wallAt)
                r.conclusions.push({ tag: "calculated", text: `A wall at ${econ.wallAt}: that gap is ${econ.maxGapRatio}x the one before it.` });
            if (econ?.unreachableAfter)
                r.conclusions.push({ tag: "calculated", text: `${econ.unreachableAfter} is the first item out of reach in one ${p.params.sessionMinutes}-minute session.` });
            if (pe?.allItemsAt != null)
                r.conclusions.push({ tag: "calculated", text: `Owns everything after ${dur(pe.allItemsAt)}${pe.allItemsAt < pe.sessionSeconds ? ", inside one session: late-game content may run out" : ""}.` });
            const rebirth = index.mechanics.some((m) => m.kind === "upgrade" && /rebirth|prestige/i.test(m.detail ?? m.name));
            r.conclusions.push({ tag: rebirth ? "code" : "hypothesis", text: rebirth ? "Rebirth or prestige code exists, so progression can loop after the last item." : "No rebirth or prestige code was found; once the last item is bought, long-term goals have to come from elsewhere." });
            const rare = (x?.odds ?? []).filter((q) => q.expected).sort((m, n) => m.rarest.chance - n.rarest.chance)[0];
            if (rare)
                r.conclusions.push({ tag: "calculated", text: `Rarest drop: ${rare.rarest.name}, about ${Math.round(rare.rarest.expectedOpens)} opens.`, evidence: where(rare.source) });
        }
        if (!r.conclusions.length)
            r.conclusions.push({ tag: "hypothesis", text: "Nothing in the code or config gives this agent anything to measure; it needs a live playtest." });
        reports.push(r);
    }
    const L = ["# Player swarm", "Six agents read the same evidence with different goals. They don't play the game and don't predict real players: each line says whether it comes from the code, a calculation, or a hypothesis, and what would need a live test.", ""];
    for (const r of reports) {
        L.push(`## ${r.agent} (profile ${r.profile})`);
        L.push(`Strategy: ${r.strategy}`);
        for (const c of r.conclusions)
            L.push(`- [${c.tag}] ${c.text}${c.evidence && !c.evidence.startsWith("(no") ? ` (${c.evidence})` : ""}`);
        for (const t of r.liveTests)
            L.push(`- [live test needed] ${t}`);
        L.push("");
    }
    return { text: L.join("\n"), data: reports };
}
/** Player agents with explicit decision rules, played through the economy model (not the game). */
export async function opAgents(root, o = {}) {
    const e = new Engine(root);
    await e.requireInit();
    const { index } = await e.current();
    const { profiles } = await loadProfiles(e.ws);
    const r = runAgents(index.economy, profiles, { gameType: index.gameType.type });
    return { text: agentsMarkdown(r, o.decisions !== undefined ? { decisions: o.decisions } : {}), data: r };
}
