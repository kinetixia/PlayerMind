// Project-level analysis: combines per-file results, resolves requires
// through the Rojo tree, builds the economy model and guesses game type.
import { classifyCosts } from "../economy/costs.js";
import { analyzeLuauFile } from "./fileAnalysis.js";
import { parseRojoProject, instancePathFor, allInstancePathsFor, scriptTypeOf, isRojoDataFile, DEFAULT_TEMPLATE_MAPPINGS } from "../scan/rojo.js";
import { readInstances } from "../scan/xml.js";
import { joinShared } from "./shared.js";
import { sha256 } from "../util/hash.js";
import { ALWAYS_SKIP_DIRS } from "../util/redact.js";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ENGINE_VERSION } from "../version.js";
let analyzerFingerprint = null;
/** Hash of the analyser's own code, so an updated plugin never reuses stale per-file results. */
function analyzerVersion() {
    if (analyzerFingerprint)
        return analyzerFingerprint;
    try {
        const parts = ["./fileAnalysis.js", "./callbacks.js", "./declarations.js", "./guards.js", "./habits.js", "./rewards.js", "./values.js", "./halves.js", "./lifecycle.js", "./shared.js", "./slips.js", "../luau/ast.js", "../luau/classes.js", "../luau/lexer.js", "../luau/table.js"].map((rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url))));
        analyzerFingerprint = sha256(Buffer.concat(parts)).slice(0, 16);
    }
    catch {
        analyzerFingerprint = ENGINE_VERSION;
    }
    return analyzerFingerprint;
}
function cacheKey(f, instancePath, scriptType) {
    return sha256([ENGINE_VERSION, analyzerVersion(), f.path, f.sha256, instancePath ?? "", scriptType].join("|"));
}
export async function analyzeProject(root, files, opts = {}) {
    const unknowns = [];
    // say plainly when the scan stopped early: every result below is then partial
    for (const e of opts.excluded ?? [])
        if (/^(more than|nested deeper|unreadable|larger than)/.test(e.reason))
            unknowns.push(`Partial analysis: ${e.path}: ${e.reason}.`);
    // Rojo mappings
    // One Rojo project per folder: a repo can hold several places (Lobby/, Game/), each
    // with its own default.project.json. Within a folder prefer default > build > serve.
    const pref = (p) => {
        const base = p.slice(p.lastIndexOf("/") + 1);
        return base === "default.project.json" ? 0 : base === "build.project.json" ? 1 : base === "serve.project.json" ? 2 : 3;
    };
    const dirOf = (p) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
    const rojoFiles = files.filter((f) => f.kind === "rojo-project").sort((a, b) => dirOf(a.path).localeCompare(dirOf(b.path)) || pref(a.path) - pref(b.path) || a.path.localeCompare(b.path));
    let mappings = [];
    let mappingSource = "none";
    const doneDirs = new Set();
    for (const rf of rojoFiles) {
        if (rf.text === undefined || doneDirs.has(dirOf(rf.path)))
            continue;
        // a project nested inside a folder another project already syncs is part of that place
        const d = dirOf(rf.path);
        if (d && mappings.some((m) => m.fsPath === "" || d === m.fsPath || d.startsWith(m.fsPath + "/")))
            continue;
        const proj = parseRojoProject(rf.path, rf.text);
        if (proj.errors.length)
            unknowns.push(...proj.errors.map((e) => `Partial analysis: ${rf.path}: ${e}`));
        const real = proj.mappings.filter((m) => !m.fsPath.endsWith(".project.json"));
        if (real.length) {
            mappings.push(...real);
            mappingSource = "rojo";
            doneDirs.add(dirOf(rf.path));
        }
    }
    mappings.sort((a, b) => b.fsPath.length - a.fsPath.length);
    const luau = files.filter((f) => f.kind === "luau" || f.kind === "test");
    if (opts.studio) {
        mappingSource = "studio";
    }
    else if (mappingSource === "none" && luau.some((f) => f.path.startsWith("src/"))) {
        mappings = DEFAULT_TEMPLATE_MAPPINGS;
        mappingSource = "default-template-guess";
        unknowns.push("No Rojo project file found; instance paths are guessed from the default Rojo template (src/server, src/client, src/shared).");
    }
    else if (mappingSource === "none") {
        unknowns.push("No Rojo project file found; Roblox instance paths are unknown, so require() targets cannot be verified.");
    }
    const records = [];
    const analyses = [];
    const failed = [];
    const xml = [];
    const instanceMechanics = [];
    let xmlCount = 0;
    const cache = opts.cache;
    for (const f of files) {
        const rec = { path: f.path, size: f.size, sha256: f.sha256, kind: f.kind };
        if (f.kind === "roblox-xml") {
            try {
                if (xmlCount >= 100_000 || instanceMechanics.length >= 20_000)
                    throw new Error("project XML limit reached");
                const parsed = readInstances(f.path, f.text ?? "");
                if (xmlCount + parsed.summary.instances > 100_000 || instanceMechanics.length + parsed.mechanics.length > 20_000)
                    throw new Error("project XML limit reached");
                xmlCount += parsed.summary.instances;
                xml.push(parsed.summary);
                instanceMechanics.push(...parsed.mechanics);
            }
            catch {
                unknowns.push(`Partial analysis: ${f.path} skipped. Malformed or unsupported Roblox XML, or instance limit reached.`);
            }
        }
        if (f.kind === "luau" || f.kind === "test") {
            const ip = f.instance?.path ?? instancePathFor(f.path, mappings);
            const st = f.instance?.type ?? scriptTypeOf(f.path);
            if (ip)
                rec.instancePath = ip;
            rec.scriptType = st;
            if (f.kind === "luau") {
                const key = cacheKey(f, ip, st);
                let a = cache?.get(key);
                if (!a || a.path !== f.path) {
                    a = undefined;
                    // One file must never stop the whole scan: a file that vanished or was swapped since the
                    // scan, or input the analyser can't handle, is reported as not analysed and skipped.
                    try {
                        let text = f.text;
                        if (text === undefined) {
                            if (!opts.loadText)
                                throw new Error(`internal: missing text for ${f.path}`);
                            text = await opts.loadText(f.path);
                        }
                        a = analyzeLuauFile(f.path, text, st, ip);
                        cache?.set(key, a);
                    }
                    catch (e) {
                        failed.push(`${f.path}: ${e instanceof Error ? e.name : "error"}${e?.code ? ` ${e.code}` : ""}`);
                    }
                }
                if (a)
                    analyses.push(a);
            }
        }
        records.push(rec);
    }
    // instance path -> file
    const byInstance = new Map();
    // Studio allows siblings with the same name. Indexing returns the first one.
    for (const r of records)
        if (r.instancePath && !(opts.studio && byInstance.has(r.instancePath)))
            byInstance.set(r.instancePath, r.path);
    // a file can be synced to more than one place (a shared folder AND an explicit node)
    for (const r of records)
        for (const ip of allInstancePathsFor(r.path, mappings))
            if (!byInstance.has(ip))
                byInstance.set(ip, r.path);
    // JSON/TOML modules and model files are instances too (require(script.Parent.Config) can be Config.json)
    if (mappingSource === "rojo") {
        for (const d of [...(opts.dataFiles ?? []), ...(opts.excluded ?? []).map((e) => e.path), ...records.filter((r) => r.kind === "doc").map((r) => r.path)]) {
            if (!isRojoDataFile(d))
                continue;
            for (const ip of allInstancePathsFor(d, mappings))
                if (!byInstance.has(ip))
                    byInstance.set(ip, d);
        }
    }
    const mappedRoots = mappings.map((m) => m.instancePath).filter(Boolean);
    const recordByPath = new Map(records.map((r) => [r.path, r]));
    // every ancestor of every known instance, for "is the parent folder in this checkout?"
    const instancePrefixes = new Set();
    for (const ip of byInstance.keys()) {
        const parts = ip.split(".");
        for (let i = 1; i <= parts.length; i++)
            instancePrefixes.add(parts.slice(0, i).join("."));
    }
    const mappingHasFiles = new Map(mappings.map((m) => [m, records.some((r) => r.path === m.fsPath || !m.fsPath || r.path.startsWith(m.fsPath + "/"))]));
    const requires = [];
    for (const a of analyses) {
        const selfPath = recordByPath.get(a.path)?.instancePath;
        for (const r of a.requires) {
            const edge = { from: a.path, expression: r.expression, line: r.line, status: "dynamic", ...(r.waits ? { waits: true } : {}), ...(r.alias ? { alias: r.alias } : {}) };
            if (r.segments) {
                let segs = [];
                for (const s of r.segments) {
                    if (s === "<script>") {
                        if (!selfPath) {
                            segs = null;
                            break;
                        }
                        segs.push(...selfPath.split("."));
                    }
                    else if (s === "<parent>")
                        segs.pop();
                    else
                        segs.push(s);
                }
                if (segs && segs.length) {
                    const target = segs.join(".");
                    const hit = byInstance.get(target);
                    if (hit) {
                        edge.status = "resolved";
                        edge.resolvedTo = hit;
                    }
                    else if (mappingSource === "studio") {
                        // Every script is listed, so a missing sibling of a known script is a broken
                        // reference. Anything else can be a package or created while the game runs.
                        edge.status = segs.length > 1 && instancePrefixes.has(segs.slice(0, -1).join(".")) ? "unresolved" : "external";
                        edge.resolvedTo = target;
                    }
                    else if (mappingSource === "rojo" && mappedRoots.some((root) => target.startsWith(root + ".") && root.length > 0)) {
                        // Inside a Rojo-managed folder but nothing maps there. Only call it broken
                        // when the folder that should hold it is really in this checkout;
                        // otherwise it's a package, submodule or Studio-only instance we can't see.
                        const parent = segs.slice(0, -1).join(".");
                        const parentPresent = instancePrefixes.has(parent);
                        const covering = mappings.filter((m) => target === m.instancePath || target.startsWith(m.instancePath + ".")).sort((x, y) => y.instancePath.length - x.instancePath.length)[0];
                        const viaSkipped = !!covering && covering.fsPath.split("/").some((seg) => ALWAYS_SKIP_DIRS.has(seg));
                        // the Rojo node that should hold it points at a path with nothing in this checkout (e.g. a submodule)
                        const mappedButAbsent = !!covering && !mappingHasFiles.get(covering);
                        edge.status = parentPresent && !viaSkipped && !mappedButAbsent ? "unresolved" : "external";
                        edge.resolvedTo = target;
                    }
                    else {
                        edge.status = "dynamic";
                        edge.resolvedTo = target;
                    }
                }
            }
            requires.push(edge);
        }
    }
    joinShared(analyses, requires);
    const external = requires.filter((r) => r.status === "external");
    if (external.length) {
        const roots = [...new Set(external.map((r) => (r.resolvedTo ?? "").split(".").slice(0, 2).join(".")))].slice(0, 5);
        unknowns.push(`${external.length} require() call(s) point into folders that aren't in this checkout (packages, submodules or Studio-only content: ${roots.join(", ")}); they weren't checked.`);
    }
    if (failed.length)
        unknowns.push(`Partial analysis: ${failed.length} script(s) could not be analysed and are missing from every result below (${failed.slice(0, 5).join("; ")}${failed.length > 5 ? "; ..." : ""}).`);
    if (xml.some((s) => s.scripts))
        unknowns.push("Embedded scripts in XML exports were counted only. Export their Luau sources separately for code analysis.");
    const mechanics = mergeMechanics(analyses.flatMap((a) => a.mechanics).concat(instanceMechanics));
    const economy = buildEconomy(analyses, mechanics, opts.multiplierMode, requires, opts.economyReview);
    const candidates = guessGameTypes(mechanics, analyses.length);
    const gameType = candidates[0] ?? { type: "unknown", score: 0, confidence: "low", evidence: [] };
    if (!mechanics.some((m) => m.kind === "currency"))
        unknowns.push("No currency leaderstat detected; economy journeys may not apply or currency is stored elsewhere (e.g. attributes or a data module).");
    if (!economy)
        unknowns.push("No economy constants (prices, rewards) found in data modules; first-upgrade timing cannot be computed.");
    if (records.filter((r) => r.kind === "luau").length === 0)
        unknowns.push("No Luau source files found. For a Studio-only project open the place in Roblox Studio with its MCP server enabled and use playermind_studio.");
    const index = {
        engineVersion: ENGINE_VERSION,
        root: ".",
        indexedAt: new Date().toISOString(),
        files: records,
        mechanics,
        ...(xml.length ? { xml } : {}),
        requires,
        gameType,
        gameTypeCandidates: candidates,
        economy,
        excluded: opts.excluded ?? [],
        unknowns,
        stats: { filesScanned: records.length, filesReused: opts.reused ?? 0, luauFiles: analyses.length, bytesRead: opts.bytesRead ?? 0, ...(failed.length ? { analysisFailed: failed.length } : {}) },
    };
    if (opts.revision)
        index.revision = opts.revision;
    return { index, analyses, mappings, mappingSource };
}
function mergeMechanics(all) {
    // keep one entry per (kind, name) but union their sources; confirmed beats inferred
    const map = new Map();
    const rank = { high: 3, medium: 2, low: 1 };
    for (const m of all) {
        const key = `${m.kind}:${m.name.toLowerCase()}`;
        const prev = map.get(key);
        if (!prev) {
            map.set(key, { ...m, id: `${m.kind}:${m.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`, provenance: { ...m.provenance, sources: [...m.provenance.sources] } });
            continue;
        }
        prev.provenance.sources.push(...m.provenance.sources);
        if (m.provenance.status === "confirmed" && prev.provenance.status !== "confirmed") {
            prev.provenance.method = m.provenance.method;
            prev.provenance.limits = m.provenance.limits;
            prev.provenance.sources = [...m.provenance.sources, ...prev.provenance.sources.slice(0, -m.provenance.sources.length)];
        }
        if (rank[m.provenance.confidence] > rank[prev.provenance.confidence])
            prev.provenance.confidence = m.provenance.confidence;
        if (m.provenance.status === "confirmed")
            prev.provenance.status = "confirmed";
        // multiple independent files mentioning the same inferred mechanic raises confidence one notch
        if (prev.provenance.status === "inferred" && prev.provenance.sources.length >= 3 && prev.provenance.confidence === "low")
            prev.provenance.confidence = "medium";
    }
    return [...map.values()].sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name));
}
function pick(cands) {
    const rank = { high: 3, medium: 2, low: 1 };
    return [...cands].sort((a, b) => rank[b.confidence] - rank[a.confidence] || (a.method.startsWith("config") ? -1 : 1) - (b.method.startsWith("config") ? -1 : 1) || a.path.localeCompare(b.path))[0];
}
export function buildEconomy(analyses, mechanics, policy = "auto", edges = [], review) {
    const all = analyses.flatMap((a) => a.economy.map((e) => ({ ...e, file: a.path })));
    if (all.length === 0)
        return null;
    // a "cost" below 1 (CostMultiplier = 0.03, a discount rate) is a rate, not a price anyone pays
    const detected = [...new Set(mechanics.filter(m => m.kind === "currency").map(m => m.name))];
    const classified = classifyCosts(all, analyses, edges, review, detected.length === 1 ? detected[0] : undefined, detected.length > 1);
    const { costs, currency } = classified;
    const sameUnit = (e) => {
        const named = e.method.startsWith("luau:") ? e.name : e.path.match(/(?:^|\.)(?:starting|start)_?(coins|gems|cash|money)$/i)?.[1];
        if (!named)
            return detected.length <= 1 || !!review?.currency;
        return !currency ? detected.length <= 1 : named.toLowerCase() === currency.toLowerCase();
    };
    // purchases and gamepasses grant currency too; those aren't what a player earns per action
    const paidFiles = new Set(analyses.filter((a) => a.mechanics.some((m) => m.kind === "monetization")).map((a) => a.path));
    const rewards = all.filter((e) => e.role === "reward" && sameUnit(e) && e.value > 0 && !(e.method.startsWith("luau:") && paidFiles.has(e.file)));
    // income that comes with a purchasable item (a dropper's Income next to its Price) is an item effect, not the base income
    const passives = all.filter((e) => e.role === "passive" && e.value > 0 && !e.itemIncome);
    const starts = all.filter((e) => e.role === "start" && sameUnit(e) && e.value >= 0);
    if (classified.rows.length === 0 && rewards.length === 0 && passives.length === 0 && !all.some((e) => e.role === "odds" || e.role === "paid"))
        return null;
    const notes = [];
    const passive = pick(passives);
    let reward = pick(rewards);
    if (passive && reward && reward.method.startsWith("luau:")) {
        notes.push(`Code increments ${reward.name} by ${reward.value} (${reward.file}:${reward.line}); with a configured passive income this is treated as part of that income, not a per-action reward.`);
        reward = pick(rewards.filter((r) => !r.method.startsWith("luau:")));
    }
    const start = pick(starts);
    const disputed = classified.rows.filter(row => row.issue);
    for (const row of disputed.slice(0, 5))
        notes.push(`${row.issue} · ${row.source.file} · ${row.path} excluded. Check the debit and creator settings.`);
    if (classified.unmatched)
        notes.push(`${classified.unmatched} creator cost override(s) no longer match the source.`);
    if (classified.rows.some(r => !r.timed))
        notes.push("Only unlocked shop prices in the modeled currency enter the timeline. Check excluded prices and uncertain units.");
    if (reward || passive)
        notes.push(`Assumed income · ${reward ? reward.value + " per action from " + reward.file + ":" + reward.line : "no action income"} · ${passive ? passive.value + " per second from " + passive.file + ":" + passive.line : "no passive income"}.`);
    const seen = new Set();
    const items = costs
        .filter((c) => {
        const k = `${c.file}:${c.path}`;
        if (seen.has(k))
            return false;
        seen.add(k);
        return true;
    })
        .map((c) => ({ path: c.path, name: c.name, cost: c.value, ...(currency ? { currency } : {}), ...(c.effect ? { effect: c.effect } : {}), source: { file: c.file, lineStart: c.line, lineEnd: c.line } }))
        .sort((a, b) => a.cost - b.cost || a.path.localeCompare(b.path));
    if (rewards.length > 1)
        notes.push(`Multiple reward values found (${rewards.map((r) => `${r.path}=${r.value}`).slice(0, 5).join(", ")}); using ${reward?.path}.`);
    if (!reward && !passive)
        notes.push("No base earning rate found. Only purchases funded by the starting balance or income from affordable items can be timed.");
    const confidence = disputed.length || classified.unmatched ? "low" : reward && reward.confidence === "high" && items.length > 0 ? "high" : reward || passive ? "medium" : "low";
    const model = {
        costs: classified.rows,
        startingAmount: start?.value ?? 0,
        items,
        confidence,
        notes,
    };
    if (items.some((item) => item.effect?.kind === "multiplier")) {
        const evidence = analyses.filter((a) => !a.library).flatMap((a) => (a.multipliers ?? []).map(({ mode, line }) => ({
            mode, source: { file: a.path, lineStart: line, lineEnd: line },
        })));
        const modes = new Set(evidence.map((e) => e.mode));
        if (evidence.length)
            model.multiplierEvidence = evidence.slice(0, 20);
        const first = evidence[0];
        if (policy !== "auto") {
            model.multiplierMode = policy;
            notes.push(`Multiplier mode set to ${policy} in .playermind/config.json.`);
        }
        else if (first && modes.size === 1) {
            model.multiplierMode = first.mode;
            notes.push(`Multiplier mode ${first.mode} inferred from ${first.source.file}:${first.source.lineStart}. Check that it applies to all upgrades.`);
        }
        else {
            model.multiplierMode = "highest";
            notes.push(`${modes.size ? "Conflicting" : "No"} multiplier evidence. Assuming only the highest applies. Set multiplierMode to override.`);
        }
    }
    if (!start)
        notes.push("Starting balance not found; assuming 0.");
    if (currency)
        model.currency = currency;
    const src = (c) => ({ file: c.file, lineStart: c.line, lineEnd: c.line });
    const paid = classified.purchases;
    const sells = all.filter((e) => e.role === "sell" && e.value >= 0);
    const oddsGroups = new Map();
    for (const o of all.filter((e) => e.role === "odds" && Number.isFinite(e.value) && e.value >= 0)) {
        const k = `${o.file}|${o.group ?? ""}`;
        const entries = oddsGroups.get(k);
        if (entries)
            entries.push(o);
        else
            oddsGroups.set(k, [o]);
    }
    const odds = [];
    for (const list of oddsGroups.values()) {
        if (list.length < 2)
            continue;
        const group = list[0].group ?? "";
        // the price of what is opened: a cost key next to the drop table (Eggs.Basic.Price beside Eggs.Basic.Pets)
        const parent = group.replace(/(\.[^.\[]+|\[[^\]]+\])$/, "");
        const price = costs.find((c) => c.file === list[0].file && (parent === "" || c.path.startsWith(parent + ".")) && c.path.slice(parent.length).replace(/^\./, "").split(/\.|\[/).length === 1);
        odds.push({ group, entries: list.map((o) => ({ name: o.name, weight: o.value, path: o.path })), source: src(list[0]), ...(price ? { price: price.value, pricePath: price.path } : {}) });
    }
    if (paid.length || sells.length || odds.length) {
        model.extras = {
            paid: paid.slice(0, 50).map((p) => ({ path: p.path, name: p.name, robux: p.value, ...(p.effect ? { effect: p.effect } : {}), source: src(p) })),
            sells: sells.slice(0, 100).map((x) => ({ path: x.path, name: x.name, sell: x.value, ...(x.pairedCost !== undefined ? { cost: x.pairedCost } : {}), source: src(x) })),
            odds: odds.slice(0, 30),
        };
    }
    if (start)
        model.startingAmountSource = { file: start.file, lineStart: start.line, lineEnd: start.line };
    if (reward) {
        model.rewardPerAction = reward.value;
        model.rewardSource = { file: reward.file, lineStart: reward.line, lineEnd: reward.line };
    }
    if (passive) {
        model.passiveIncomePerSecond = passive.value;
        model.passiveSource = { file: passive.file, lineStart: passive.line, lineEnd: passive.line };
    }
    return model;
}
const WEIGHTS = {
    simulator: { pet: 3, egg: 3, upgrade: 1, zone: 2, currency: 1, inventory: 1 },
    tycoon: { "tycoon-dropper": 4, "tycoon-button": 3, currency: 1, upgrade: 1 },
    obby: { checkpoint: 4, hazard: 3 },
    "round-based": { round: 4, team: 2 },
};
export function guessGameTypes(mechanics, luauFiles = 0) {
    // A keyword that shows up in 2 of 450 files says little about the genre. Weight
    // each mechanic by how much of the code base mentions it (full weight from 5%).
    const needed = Math.max(1, 0.05 * luauFiles);
    const out = [];
    for (const [type, weights] of Object.entries(WEIGHTS)) {
        let score = 0;
        const evidence = [];
        for (const m of mechanics) {
            const w = weights[m.kind];
            if (!w)
                continue;
            const factor = m.provenance.status === "confirmed" ? 1 : m.provenance.confidence === "low" ? 0.5 : 0.75;
            const strength = m.provenance.status === "confirmed" ? 1 : Math.min(1, new Set(m.provenance.sources.map((x) => x.file)).size / needed);
            score += w * factor * strength;
            evidence.push(m.id);
        }
        if (type === "obby" && mechanics.some((m) => m.kind === "leaderstat" && /^stage$/i.test(m.name))) {
            score += 3;
            evidence.push(mechanics.find((m) => m.kind === "leaderstat" && /^stage$/i.test(m.name)).id);
        }
        if (score > 0)
            out.push({ type, score: Math.round(score * 100) / 100, confidence: "low", evidence });
    }
    out.sort((a, b) => b.score - a.score);
    const top = out[0];
    const second = out[1]?.score ?? 0;
    if (top) {
        top.confidence = top.score >= 6 && top.score - second >= 3 ? "high" : top.score >= 4 && top.score - second >= 1.5 ? "medium" : "low";
        if (top.score < 3)
            return [{ type: "unknown", score: 0, confidence: "low", evidence: [] }, ...out];
    }
    return out;
}
