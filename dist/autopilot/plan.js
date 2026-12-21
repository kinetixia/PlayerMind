// Route edits through the *current* dependency graph. Each area fingerprint also
// includes the old membership implicitly, so deleting a dependency invalidates it.
import { validPace } from "./pace.js";
import { profileHash } from "../profiles/index.js";
import { sha256, stableStringify } from "../util/hash.js";
import { ENGINE_VERSION } from "../version.js";
const routes = {
    shop: ["shop", "first-upgrade", "progression", "session-flow", "inventory"],
    economy: ["onboarding", "first-reward", "first-upgrade", "progression", "shop"],
    ui: ["onboarding", "shop", "first-upgrade", "inventory"],
    audio: ["onboarding", "first-reward", "shop"],
    saves: ["session-flow", "inventory"],
    inventory: ["inventory", "shop", "session-flow"],
    multiplayer: ["multiplayer", "onboarding"],
    gameplay: ["onboarding", "progression", "first-reward"],
    remotes: ["adversarial", "multiplayer"],
};
const areas = Object.keys(routes);
export const focuses = ["auto", "all", ...areas, "live"];
const kindArea = {
    shop: "shop", upgrade: "shop", monetization: "shop", "tycoon-button": "shop",
    currency: "economy", reward: "economy", leaderstat: "economy", "tycoon-dropper": "economy",
    "ui-entry": "ui", tutorial: "ui", inventory: "inventory", pet: "inventory", egg: "inventory",
    persistence: "saves", lifecycle: "saves", remote: "remotes", team: "multiplayer", round: "multiplayer",
    checkpoint: "gameplay", hazard: "gameplay", zone: "gameplay", quest: "gameplay",
};
const digest = (v) => sha256(stableStringify(v));
// Baseline data never controls commands, paths or printed text. Treat a malformed
// snapshot as a cold start. A partial analysis never replaces the last good one.
export function baseline(value) {
    const b = value;
    const hash = (v) => typeof v === "string" && /^[0-9a-f]{64}$/.test(v);
    const map = (v) => !!v && typeof v === "object" && !Array.isArray(v)
        && Object.values(v).every(hash);
    return b?.version === ENGINE_VERSION && hash(b.inputs) && map(b.files) && map(b.pairs) && map(b.areas)
        && Array.isArray(b.findings) && b.findings.every(hash)
        && (b.pace === undefined || validPace(b.pace))
        && (b.pending === undefined || (Array.isArray(b.pending) && b.pending.length <= areas.length
            && b.pending.every(tag => areas.includes(tag)))) ? b : null;
}
function memberships(scan) {
    const byFile = new Map();
    function mark(path, area) {
        if (!byFile.has(path))
            byFile.set(path, new Set());
        byFile.get(path).add(area);
    }
    for (const m of scan.index.mechanics) {
        const area = kindArea[m.kind];
        if (area)
            for (const s of m.provenance.sources)
                mark(s.file, area);
    }
    for (const file of scan.analysis.analyses) {
        const f = file.facts;
        if (file.economy.length)
            mark(file.path, "economy");
        if (f.audioSignal)
            mark(file.path, "audio");
        if (f.tutorialSignals.length || f.feedbackSignals.some(s => s.kind === "notification"))
            mark(file.path, "ui");
        if (f.dataStoreCalls.length || f.usesSessionLibrary)
            mark(file.path, "saves");
        if (f.promptsProductPurchase.length || f.processReceipt)
            mark(file.path, "shop");
        if (f.remotesFiredFromClient.length || f.remoteHandlers.length)
            mark(file.path, "remotes");
    }
    // Propagate the caller's areas down to its dependencies, including cycles.
    const deps = new Map();
    for (const e of scan.index.requires) {
        if (!e.resolvedTo)
            continue;
        if (!deps.has(e.from))
            deps.set(e.from, new Set());
        deps.get(e.from).add(e.resolvedTo);
    }
    for (const area of areas) {
        const queue = [...byFile].filter(([, tags]) => tags.has(area)).map(([p]) => p);
        for (const file of queue)
            for (const dep of deps.get(file) ?? []) {
                if (byFile.get(dep)?.has(area))
                    continue;
                mark(dep, area);
                queue.push(dep);
            }
    }
    return byFile;
}
export function plan(scan, profiles, old, focus) {
    const { index, journeys, findings } = scan;
    const byFile = memberships(scan);
    const files = {};
    const buckets = new Map([...areas, "general"].map(k => [k, []]));
    let added = 0, edited = 0;
    for (const file of index.files) {
        if (file.kind === "doc")
            continue;
        const id = sha256(file.path);
        files[id] = file.sha256;
        if (!old?.files[id])
            added++;
        else if (old.files[id] !== file.sha256)
            edited++;
        const tags = byFile.get(file.path);
        const key = id + file.sha256;
        if (!tags?.size || file.kind !== "luau")
            buckets.get("general").push(key);
        else
            for (const area of tags)
                buckets.get(area).push(key);
    }
    const removed = Object.keys(old?.files ?? {}).filter(k => !Object.hasOwn(files, k)).length;
    const hashes = Object.fromEntries([...buckets].map(([key, values]) => [key, digest(values.sort())]));
    const inputs = digest([index.inputHash, hashes.general]);
    const global = !old || inputs !== old.inputs;
    const changed = areas.filter(area => hashes[area] !== old?.areas[area] && (old || buckets.get(area).length));
    const selected = new Set(changed);
    if (focus === "all" || focus === "live" || global) {
        for (const area of areas)
            if (buckets.get(area).length)
                selected.add(area);
    }
    if (focus !== "auto" && focus !== "all" && focus !== "live")
        selected.add(focus);
    const affected = new Set([...selected].flatMap(a => routes[a]));
    const economy = digest(index.economy);
    const profileKeys = new Map(profiles.map(p => [p.id, profileHash(p)]));
    const pairs = {};
    const run = [];
    for (const j of journeys) {
        const relevant = findings.filter(f => f.scenario === j.scenario || (j.scenario === "adversarial" && f.category === "integrity"));
        const fingerprint = digest([j, relevant, ["onboarding", "first-reward", "first-upgrade", "progression"].includes(j.scenario) ? economy : null,
            j.scenario === "adversarial" ? [index.contracts?.remotes, index.contracts?.receipts] : j.scenario === "session-flow" ? index.contracts?.persistence : null]);
        for (const profileId of j.profiles) {
            const key = j.id + "/" + profileId;
            pairs[key] = digest([fingerprint, profileKeys.get(profileId)]);
            if (global || focus === "all" || focus === "live" || affected.has(j.scenario) || old?.pairs[key] !== pairs[key]) {
                run.push({ journeyId: j.id, profileId });
            }
        }
    }
    const ids = findings.map(f => digest([f.id, f.severity]));
    const previous = new Set(old?.findings);
    const current = new Set(ids);
    const next = { version: ENGINE_VERSION, inputs, files, areas: hashes, pairs, findings: ids };
    return {
        next, run, areas: [...selected], global, initial: !old, changes: { added, edited, removed },
        total: Object.keys(pairs).length, retired: Object.keys(old?.pairs ?? {}).filter(k => !Object.hasOwn(pairs, k)).length,
        introduced: old ? ids.filter(k => !previous.has(k)).length : 0,
        absent: [...previous].filter(k => !current.has(k)).length,
    };
}
// Small sessions only publish the tools appropriate to this turn. No names are
// derived from source text, the contents of a config file or a previous result.
export function recommendations(tags, focus, blockers, tests) {
    if (focus === "all")
        return ["*"];
    const names = new Set(["query", "gate", "feedback"]);
    if (tags.length || focus === "live") {
        for (const n of ["journeys", "experiment", "matrix", "verify"])
            names.add(n);
    }
    if (tags.some(t => t === "shop" || t === "economy")) {
        names.add("economy");
        names.add("forecast");
    }
    if (tags.some(t => t === "ui" || t === "audio" || t === "shop") || focus === "live")
        names.add("senses");
    if (tags.includes("remotes") || tags.includes("saves") || blockers)
        names.add("friction");
    if (tests)
        names.add("trust_tests");
    if (focus === "live") {
        for (const n of ["profiles", "record_observation", "finish_run", "doctor", "memory", "studio", "play"])
            names.add(n);
    }
    return [...names];
}
