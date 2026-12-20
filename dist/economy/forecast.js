import { applyOverrides, multiplierNote, simulateEconomy } from "./simulate.js";
import { economyIntel } from "./intel.js";
function integer(n, min, max, label) {
    if (!Number.isSafeInteger(n) || n < min || n > max)
        throw new Error(`${label} must be a whole number from ${min} to ${max}`);
    return n;
}
// Reproducible, non-cryptographic sampling. Midpoints avoid log(0).
function sampler(seed) {
    let state = seed;
    return () => {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        return (state + 0.5) / 4294967296;
    };
}
function percentiles(values) {
    if (!values.length)
        return null;
    values.sort((a, b) => a - b);
    const at = (p) => values[Math.ceil(values.length * p) - 1];
    return { p10: at(0.1), p50: at(0.5), p90: at(0.9) };
}
export function forecast(model, profile, options = {}) {
    const trials = integer(options.trials ?? 1000, 1, 10_000, "trials");
    const spread = integer(options.spread ?? 20, 0, 100, "spread");
    const seed = integer(options.seed ?? 42, 0, 0xffffffff, "seed");
    if (trials * model.items.length > 2_000_000)
        throw new Error("Over two million purchase steps. Reduce trials or narrow the shop scope.");
    const groups = model.extras?.odds ?? [];
    if ((model.items.length + groups.length) * trials > 2_000_000)
        throw new Error("Over two million purchase and drop steps. Reduce trials or narrow the shop scope.");
    const sample = sampler(seed);
    const pace = profile.params.actionsPerMinute;
    const rates = Array.from({ length: trials }, () => pace * (1 + (2 * sample() - 1) * spread / 100));
    const duration = profile.params.sessionMinutes * 60;
    const draws = economyIntel({ ...model, items: [] }, []).odds.filter((g) => g.price);
    if (!model.items.length && !draws.length)
        throw new Error("Forecast needs a priced item or a priced drop table.");
    // Each drop target gets its own independent sequence, paired across variants.
    const targets = draws.map((g) => {
        const logMiss = Math.log1p(-g.rarest.chance);
        const opens = rates.map(() => Math.max(1, Math.ceil(Math.log(sample()) / logMiss)));
        return { group: g.group, name: g.rarest.name, opens, price: g.price, source: g.source };
    });
    function simulate(input) {
        const first = [];
        const purchased = [];
        const milestones = input.items.slice(0, 50).map((item) => ({ name: item.name, path: item.path, cost: item.cost, source: item.source, reached: 0 }));
        let completed = 0;
        let inSession = 0;
        const drops = targets.map((target) => {
            const current = input.extras?.odds.find((o) => o.group === target.group && o.source.file === target.source.file);
            const price = current?.price ?? target.price;
            const hit = rates.filter((rate, i) => {
                const income = rate * (input.rewardPerAction ?? 0) / 60 + (input.passiveIncomePerSecond ?? 0);
                return (input.startingAmount + duration * income) >= price * target.opens[i];
            }).length;
            return { name: target.name, group: target.group, source: target.source, price, chanceInSession: hit / trials };
        });
        for (const actionsPerMinute of rates) {
            const result = simulateEconomy(input, { ...profile, params: { ...profile.params, actionsPerMinute } });
            if (result.secondsToFirstItem !== null)
                first.push(result.secondsToFirstItem);
            if (result.itemsAffordableInSession === null)
                continue;
            const count = result.itemsAffordableInSession;
            purchased.push(count);
            if (count > 0)
                inSession++;
            if (count === input.items.length)
                completed++;
            for (let i = 0; i < Math.min(count, milestones.length); i++)
                milestones[i].reached++;
        }
        const measurable = purchased.length === trials;
        return {
            firstItem: input.items[0]?.name ?? null,
            secondsToFirst: first.length === trials ? percentiles(first) : null,
            itemsInSession: measurable ? percentiles(purchased) : null,
            chanceOfFirst: measurable ? inSession / trials : null,
            chanceOfAll: measurable ? completed / trials : null,
            milestones: measurable ? milestones.map(({ reached, ...item }) => ({ ...item, chance: reached / trials })) : [],
            drops,
        };
    }
    const set = options.set ?? {};
    const variant = Object.keys(set).length ? applyOverrides(model, set) : undefined;
    if (!model.rewardPerAction && !model.passiveIncomePerSecond && !model.startingAmount && model.items[0]?.cost !== 0) {
        throw new Error("No earning rate or starting balance is available for this forecast.");
    }
    return {
        level: "B-deterministic", profile: profile.id, trials, seed, spread, pace, duration, confidence: model.confidence,
        baseline: simulate(model), ...(variant ? { variant: simulate(variant), overrides: set } : {}),
        assumptions: [
            `Uniform pace within ±${spread}% of ${pace} actions/min, constant for each ${duration}s session. Paired scenarios use the same samples.`,
            "Buy in price order. Each drop experiment independently spends the whole budget on one table, with replacement and no pity.",
            multiplierNote(model.multiplierMode), ...model.notes,
        ],
    };
}
export function forecastMarkdown(r) {
    const pct = (p) => p === null ? "unknown" : `${Number((100 * p).toFixed(2))}%`;
    const lines = [`# Session forecast · ${r.profile}`, `Model only, ${r.trials} trials, seed ${r.seed}. Input confidence ${r.confidence}.`];
    function show(label, result) {
        const t = result.secondsToFirst;
        const n = result.itemsInSession;
        lines.push("", `## ${label}`);
        if (result.firstItem) {
            lines.push(`First purchase (${result.firstItem}) within session · ${pct(result.chanceOfFirst)}. Whole shop · ${pct(result.chanceOfAll)}.`);
            if (t)
                lines.push(`Seconds to first purchase, P10 / P50 / P90 · ${t.p10} / ${t.p50} / ${t.p90}`);
            if (n)
                lines.push(`Purchases in one session, P10 / P50 / P90 · ${n.p10} / ${n.p50} / ${n.p90}`);
            for (const m of result.milestones.slice(0, 8))
                lines.push(`- ${m.name} (${m.cost}) · ${pct(m.chance)} reached (${m.source.file}:${m.source.lineStart})`);
        }
        for (const d of result.drops.slice(0, 8))
            lines.push(`- ${d.name} from ${d.group} · ${pct(d.chanceInSession)} in one session (${d.source.file}:${d.source.lineStart})`);
    }
    show("Baseline", r.baseline);
    if (r.variant)
        show("Variant " + JSON.stringify(r.overrides), r.variant);
    lines.push("", ...r.assumptions);
    return lines.join("\n");
}
