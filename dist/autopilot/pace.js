import { simulateEconomy, THRESHOLDS } from "../economy/simulate.js";
import { profileHash } from "../profiles/index.js";
import { sha256 } from "../util/hash.js";
export function validPace(value) {
    const valid = (v) => typeof v === "number" && Number.isFinite(v) && v >= 0;
    return !!value && typeof value === "object" && !Array.isArray(value) && Object.keys(value).length <= 100 &&
        Object.entries(value).every(([k, s]) => /^[0-9a-f]{64}$/.test(k) && s && typeof s === "object" &&
            valid(s.seconds) && (s.prior === undefined || valid(s.prior)));
}
// Keep only numeric observations of the deterministic model. Do not compare
// unrelated items, changed profile assumptions, currencies or missing inputs.
export function comparePace(model, profiles, rows, old = {}, fromEdit = false) {
    const state = {};
    const comparisons = [];
    const item = model?.items[0];
    if (!model || !item)
        return { state, comparisons };
    for (const p of profiles) {
        const key = sha256(JSON.stringify([profileHash(p), model.currency, item.currency, item.name, item.path, item.source.file]));
        const row = rows.find(r => r.journey === "J-first-upgrade" && r.profile === p.id);
        const previous = old[key];
        const seconds = row ? row.discreteSeconds : previous?.prior !== undefined
            ? simulateEconomy(model, p).discreteSecondsToFirstItem : previous?.seconds;
        if (seconds == null || !Number.isFinite(seconds))
            continue;
        // Several edit hooks may fire before the next MCP call. Compare against
        // the beginning of that change set and consume the prior value only once.
        const prior = previous?.prior ?? previous?.seconds;
        const shifted = prior !== undefined && prior !== seconds;
        state[key] = { seconds, ...(fromEdit && shifted ? { prior } : {}) };
        if (!row && !shifted)
            continue;
        const limit = p.params.patienceSeconds * THRESHOLDS.firstUpgradePatienceFactor;
        const actions = Math.floor(limit * p.params.actionsPerMinute / 60);
        const balance = model.startingAmount + actions * (model.rewardPerAction ?? 0) + limit * (model.passiveIncomePerSecond ?? 0);
        const valid = model.confidence !== "low" && Number.isFinite(balance) && balance >= 0 && balance <= Number.MAX_SAFE_INTEGER;
        comparisons.push({ profile: p.id, seconds, prior: shifted ? prior : undefined, limit,
            crossed: prior !== undefined && prior <= limit && seconds > limit,
            affordableBalance: valid ? Number(balance.toFixed(2)) : null,
            shortfall: valid ? Number(Math.max(0, item.cost - balance).toFixed(2)) : null,
            source: { file: item.source.file, line: item.source.lineStart } });
    }
    return { state, comparisons };
}
// Consume only the exact current Studio PASS selected by the gate. A human
// recording of a first-item time can expose a missing prerequisite or a
// bad pace assumption. A single discrepancy never rewrites a profile.
export function checkTiming(model, profiles, runs, executed) {
    const checks = [];
    if (!model?.items.length)
        return checks;
    const byId = new Map(runs.map(r => [r.id, r]));
    for (const e of executed) {
        if (e.level !== "C-live" || e.status !== "PASS" || e.journey !== "J-first-upgrade")
            continue;
        const run = byId.get(e.id);
        const p = profiles.find(p => p.id === e.profile);
        const seconds = run?.metrics.secondsToFirstItem;
        if (!p || typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 0)
            continue;
        const predicted = simulateEconomy(model, p).discreteSecondsToFirstItem;
        if (predicted === null)
            continue;
        const difference = Number((seconds - predicted).toFixed(2));
        const interval = p.params.actionsPerMinute > 0 ? 60 / p.params.actionsPerMinute : 0;
        checks.push({ profile: p.id, modelSeconds: predicted, observedSeconds: seconds, difference,
            investigate: Math.abs(difference) > Math.max(2, interval, predicted * 0.2) });
    }
    return checks.sort((a, b) => Math.abs(b.difference) - Math.abs(a.difference));
}
