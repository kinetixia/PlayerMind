// Economy intelligence (execution level B): arithmetic on the values read from
// the game's config, under assumptions every result repeats. It answers the
// questions a designer asks before shipping a balance change: how long does each
// upgrade take, which upgrades pay back, which ones are useless, does one way of
// buying beat all others, can a player loop currency, what do drop odds cost,
// and how much slower is free-to-play. It never observes real players.
import { shortId } from "../util/hash.js";
import { sanitizeModel } from "./simulate.js";
export const INTEL_ASSUMPTIONS = [
    "Income is constant: rewardPerAction x actionsPerMinute / 60 plus passive income per second, from the profile's pace.",
    "Multipliers from items don't stack: the highest owned applies (same as the timeline model).",
    "Income items add their income per second as soon as they're bought.",
    "Items without an effect next to their price are treated as unlocks: they cost money and change nothing in the model.",
    "Robux items are kept out of the in-game timeline; free-to-play means none of them.",
    "Drop chances are normalised within their table (weights or percentages both work).",
];
const round = (n) => Math.round(n * 100) / 100;
/** Walk one buying strategy; returns when each item was bought. */
function walk(model, o) {
    const reward = model.rewardPerAction && model.rewardPerAction > 0 ? model.rewardPerAction : 0;
    const active = reward && o.apm ? (reward * o.apm) / 60 : 0;
    const passive = model.passiveIncomePerSecond && model.passiveIncomePerSecond > 0 ? model.passiveIncomePerSecond : 0;
    let mult = Math.max(1, o.baseMultiplier ?? 1);
    let extra = 0;
    let t = 0;
    let balance = model.startingAmount;
    const left = [...model.items];
    const bought = [];
    const changes = [{ at: 0, income: active * mult + passive }];
    const gainOf = (it) => {
        const fx = it.effect;
        if (!fx || !(fx.value > 0))
            return 0;
        if (fx.kind === "multiplier")
            return fx.value > mult ? active * (fx.value - mult) : 0;
        return fx.value;
    };
    while (left.length && t <= o.horizon) {
        let idx = 0;
        if (o.order === "payback") {
            // the best gain per price first; items that change nothing wait until the end, cheapest first
            let best = 0;
            for (let i = 0; i < left.length; i++) {
                const score = gainOf(left[i]) / Math.max(left[i].cost, 1e-9);
                if (score > best) {
                    best = score;
                    idx = i;
                }
            }
        }
        const it = left.splice(idx, 1)[0];
        const income = active * mult + passive + extra;
        if (!(income > 0))
            break;
        t += Math.max(0, it.cost - balance) / income;
        if (t > o.horizon)
            break;
        balance = Math.max(balance, it.cost) - it.cost;
        const fx = it.effect;
        if (fx && fx.value > 0) {
            if (fx.kind === "multiplier" && fx.value > mult)
                mult = fx.value;
            else if (fx.kind === "income")
                extra += fx.value;
        }
        bought.push({ item: it, at: t });
        changes.push({ at: t, income: active * mult + passive + extra });
    }
    const incomeAt = (time) => {
        let v = changes[0].income;
        for (const c of changes)
            if (c.at <= time)
                v = c.income;
        return v;
    };
    return { bought, incomeAt };
}
export function economyIntel(input, profiles) {
    const { model, ignored } = sanitizeModel(input);
    const notes = [...ignored];
    const reward = model.rewardPerAction && model.rewardPerAction > 0 ? model.rewardPerAction : 0;
    const passive = model.passiveIncomePerSecond && model.passiveIncomePerSecond > 0 ? model.passiveIncomePerSecond : 0;
    if (!reward && !passive)
        notes.push("No per-action reward or passive income was found, so times can't be computed; prices, loops and odds still can.");
    // --- value of each item, at a reference pace (the progression profile, or the first one) ---
    const ref = profiles.find((p) => p.id === "progression") ?? profiles[0];
    const refActive = ref && reward ? (reward * ref.params.actionsPerMinute) / 60 : 0;
    const items = [];
    let mult = 1;
    for (const it of model.items) {
        const fx = it.effect ?? null;
        let gain = null;
        let useless;
        if (fx && fx.value > 0) {
            if (fx.kind === "multiplier") {
                if (fx.value <= mult)
                    useless = `its x${fx.value} multiplier is not higher than the x${mult} from a cheaper item, and multipliers are assumed not to stack`;
                else if (!refActive)
                    useless = "it multiplies the per-action reward, but no per-action reward was found";
                gain = fx.value > mult && refActive ? refActive * (fx.value - mult) : 0;
                if (fx.value > mult)
                    mult = fx.value;
            }
            else
                gain = fx.value;
        }
        items.push({
            name: it.name,
            path: it.path,
            cost: it.cost,
            effect: fx,
            gainPerSecond: gain === null ? null : round(gain),
            paybackSeconds: gain && gain > 0 ? round(it.cost / gain) : null,
            ...(useless ? { useless } : {}),
            source: it.source,
        });
    }
    // dominated: another item of the same kind costs no more and does at least as much (strictly better in one)
    for (const a of items) {
        if (!a.effect)
            continue;
        const b = items.find((x) => x !== a && x.effect && x.effect.kind === a.effect.kind && x.cost <= a.cost && x.effect.value >= a.effect.value && (x.cost < a.cost || x.effect.value > a.effect.value));
        if (b)
            a.dominatedBy = b.name;
    }
    // --- strategies per profile ---
    const out = [];
    for (const p of profiles) {
        const session = p.params.sessionMinutes * 60;
        const horizon = Math.max(session * 50, 3600);
        const apm = Math.max(0, p.params.actionsPerMinute);
        const income = (reward * apm) / 60 + passive;
        if (!(income > 0) || model.items.length === 0)
            continue;
        const strategies = [];
        const effectItems = model.items.filter((i) => i.effect && i.effect.value > 0).length;
        for (const order of ["shop", "payback"]) {
            const w = walk(model, { apm, horizon, session, order });
            const upgradesOwned = w.bought.filter((b) => b.item.effect && b.item.effect.value > 0);
            strategies.push({
                id: order === "shop" ? "shop-order" : "best-payback",
                label: order === "shop" ? "Cheapest first (shop order)" : "Best payback first",
                secondsToAllUpgrades: effectItems && upgradesOwned.length === effectItems ? round(upgradesOwned.at(-1).at) : null,
                itemsInSession: w.bought.filter((b) => b.at <= session).length,
                incomeAtSessionEnd: round(w.incomeAt(session)),
                order: w.bought.slice(0, 12).map((b) => b.item.name),
            });
        }
        const shop = walk(model, { apm, horizon, session, order: "shop" });
        out.push({
            profileId: p.id,
            incomePerSecond: round(income),
            sessionSeconds: session,
            strategies,
            allItemsAt: shop.bought.length === model.items.length ? round(shop.bought.at(-1).at) : null,
        });
    }
    // --- loops: buy for less than it sells for ---
    const loops = (input.extras?.sells ?? []).filter((s) => s.cost !== undefined && s.cost > 0 && s.sell >= s.cost).map((s) => ({ name: s.name, cost: s.cost, sell: s.sell, source: s.source }));
    // --- drop odds ---
    const odds = [];
    for (const g of input.extras?.odds ?? []) {
        const entries = g.entries.filter((e) => Number.isFinite(e.weight) && e.weight > 0);
        if (entries.length < 2)
            continue;
        const total = entries.reduce((a, e) => a + e.weight, 0);
        const scale = Math.abs(total - 100) < 0.5 ? "percent" : Math.abs(total - 1) < 0.005 ? "fraction" : "weights";
        const rare = entries.reduce((a, e) => (e.weight < a.weight ? e : a));
        const chance = rare.weight / total;
        const r = { group: g.group, total: round(total), scale, rarest: { name: rare.name, chance: Math.round(chance * 1e6) / 1e6, expectedOpens: round(1 / chance) }, source: g.source };
        if (g.price !== undefined && g.price > 0) {
            r.price = g.price;
            const currency = g.price / chance;
            const secondsByProfile = {};
            for (const p of profiles) {
                const inc = (reward * Math.max(0, p.params.actionsPerMinute)) / 60 + passive;
                if (inc > 0)
                    secondsByProfile[p.id] = round(currency / inc);
            }
            r.expected = { currency: round(currency), secondsByProfile };
        }
        odds.push(r);
    }
    // --- free-to-play vs the best paid multiplier ---
    const paid = (input.extras?.paid ?? []).map((p) => ({ name: p.name, robux: p.robux, ...(p.effect ? { effect: p.effect } : {}), source: p.source }));
    const pass = paid.filter((p) => p.effect?.kind === "multiplier" && p.effect.value > 1).sort((a, b) => b.effect.value - a.effect.value)[0];
    let freeVsPaid = null;
    if (pass && reward && model.items.length) {
        const byProfile = profiles.map((p) => {
            const session = p.params.sessionMinutes * 60;
            const horizon = Math.max(session * 50, 3600);
            const apm = Math.max(0, p.params.actionsPerMinute);
            const free = walk(model, { apm, horizon, session, order: "shop" });
            const paidRun = walk(model, { apm, horizon, session, order: "shop", baseMultiplier: pass.effect.value });
            const done = (w) => (w.bought.length === model.items.length ? round(w.bought.at(-1).at) : null);
            return { profileId: p.id, free: done(free), paid: done(paidRun) };
        });
        freeVsPaid = { pass: pass.name, robux: pass.robux, multiplier: pass.effect.value, byProfile };
    }
    return {
        ...(input.currency ? { currency: input.currency } : {}),
        items,
        profiles: out,
        loops,
        odds,
        paid,
        freeVsPaid,
        assumptions: INTEL_ASSUMPTIONS,
        notes: [...input.notes, ...notes],
    };
}
const dur = (s) => {
    if (s === null || s === undefined)
        return "not reached";
    if (s < 90)
        return `${Math.round(s)} s`;
    if (s < 5400)
        return `${Math.round(s / 60)} min`;
    return `${round(s / 3600)} h`;
};
export function economyIntelMarkdown(x) {
    const L = ["# Economy intelligence (level B: calculated from your config, not observed)"];
    L.push("");
    if (x.profiles.length) {
        L.push("## Time to progress, per profile");
        L.push("| profile | income/s | items in one session (shop order) | everything bought | all upgrades, shop order | all upgrades, best payback |");
        L.push("|---|---|---|---|---|---|");
        for (const p of x.profiles) {
            const [shop, best] = p.strategies;
            L.push(`| ${p.profileId} | ${p.incomePerSecond} | ${shop?.itemsInSession ?? 0} in ${dur(p.sessionSeconds)} | ${dur(p.allItemsAt)} | ${dur(shop?.secondsToAllUpgrades)} | ${dur(best?.secondsToAllUpgrades)} |`);
        }
        L.push("");
    }
    const withFx = x.items.filter((i) => i.effect);
    if (withFx.length) {
        L.push("## Upgrades and what they pay back (reference pace: progression profile)");
        for (const i of withFx.slice(0, 25)) {
            const flags = [i.useless ? `adds nothing: ${i.useless}` : "", i.dominatedBy ? `dominated by ${i.dominatedBy}` : ""].filter(Boolean).join("; ");
            L.push(`- ${i.name} (${i.cost}, ${i.effect.kind} ${i.effect.value} via ${i.effect.key}): +${i.gainPerSecond ?? 0}/s, pays back in ${dur(i.paybackSeconds)}${flags ? ` | ${flags}` : ""} (${i.source.file}:${i.source.lineStart})`);
        }
        L.push("");
    }
    if (x.loops.length) {
        L.push("## Currency loops");
        for (const l of x.loops)
            L.push(`- ${l.name}: costs ${l.cost}, sells for ${l.sell} (${l.source.file}:${l.source.lineStart}). Buying and selling it again and again makes money.`);
        L.push("");
    }
    if (x.odds.length) {
        L.push("## Drop odds");
        for (const o of x.odds)
            L.push(`- ${o.group}: rarest is ${o.rarest.name} at ${(o.rarest.chance * 100).toFixed(o.rarest.chance < 0.01 ? 3 : 1)}% (about ${Math.round(o.rarest.expectedOpens)} opens on average)${o.expected ? `, ${Math.round(o.expected.currency)} currency at ${o.price} each; ${Object.entries(o.expected.secondsByProfile).map(([p, s]) => `${p} ${dur(s)}`).join(", ")}` : ""} (${o.source.file}:${o.source.lineStart})`);
        L.push("");
    }
    if (x.paid.length) {
        L.push("## Robux items (kept out of the timeline)");
        L.push(x.paid.slice(0, 15).map((p) => `${p.name} ${p.robux} R$${p.effect ? ` (${p.effect.kind} ${p.effect.value})` : ""}`).join(", "));
        if (x.freeVsPaid) {
            L.push("");
            L.push(`Free-to-play vs ${x.freeVsPaid.pass} (x${x.freeVsPaid.multiplier}, ${x.freeVsPaid.robux} R$), time to buy everything: ${x.freeVsPaid.byProfile.map((b) => `${b.profileId} ${dur(b.free)} free vs ${dur(b.paid)} paid`).join("; ")}`);
        }
        L.push("");
    }
    L.push("## Assumptions");
    for (const a of x.assumptions)
        L.push(`- ${a}`);
    if (x.notes.length) {
        L.push("");
        L.push("## Notes");
        for (const n of x.notes)
            L.push(`- ${n}`);
    }
    return L.join("\n");
}
/** Findings worth a creator's attention, each tied to the numbers that produced it. */
export function economyIntelFindings(x) {
    const out = [];
    const mk = (rule, key, f) => {
        const { sources, status, confidence, ...rest } = f;
        return { id: `F-${shortId(rule, key)}`, rule, level: "B-deterministic", provenance: { sources, method: "economy-model", confidence, status, limits: "Calculated from config values under the assumptions listed by /playermind:economy. Not observed in a running game." }, ...rest };
    };
    for (const l of x.loops) {
        out.push(mk("economy/sell-loop", `${l.source.file}:${l.source.lineStart}`, {
            title: l.sell > l.cost ? `${l.name} sells for ${l.sell} but costs ${l.cost}: buying and selling makes money` : `${l.name} sells for its full price (${l.cost})`,
            category: "integrity",
            severity: l.sell > l.cost ? "high" : "medium",
            profiles: ["adversarial", "competitive"],
            scenario: "shop",
            evidence: `In the config, ${l.name} has a price of ${l.cost} and a sell value of ${l.sell}. ${l.sell > l.cost ? `If the game lets a player buy and sell it repeatedly, every cycle earns ${round(l.sell - l.cost)} currency.` : "Buying and selling it breaks even, so any sell bonus or multiplier turns it into a money loop."}`,
            sources: [l.source],
            status: "inferred",
            confidence: "medium",
            suggestedFix: "Keep every sell value below the price (a common rule is 30 to 60%), and compute both on the server from config.",
            retest: "Run /playermind:economy again; the loop disappears from the list.",
        }));
    }
    const useless = x.items.filter((i) => i.useless && i.effect?.kind === "multiplier");
    if (useless.length) {
        out.push(mk("economy/upgrade-adds-nothing", useless.map((u) => u.path).join(","), {
            title: `${useless.length === 1 ? `"${useless[0].name}" adds` : `${useless.length} upgrades add`} nothing under the game's multiplier rules`,
            category: "confusing-economy",
            severity: "low",
            profiles: ["progression", "competitive"],
            scenario: "progression",
            evidence: useless.slice(0, 4).map((u) => `${u.name} (${u.cost}): ${u.useless}`).join("; ") + ". If your code multiplies them together instead, this doesn't apply.",
            sources: useless.slice(0, 3).map((u) => u.source),
            status: "inferred",
            confidence: "low",
            suggestedFix: "Give later upgrades a higher multiplier than earlier ones, or make them stack, so every purchase is a visible step up.",
            retest: "Run /playermind:economy again.",
        }));
    }
    const dominated = x.items.filter((i) => i.dominatedBy && !i.useless);
    if (dominated.length) {
        out.push(mk("economy/dominated-upgrade", dominated.map((u) => u.path).join(","), {
            title: `${dominated.length === 1 ? `"${dominated[0].name}" is` : `${dominated.length} upgrades are`} worse than a cheaper option`,
            category: "confusing-economy",
            severity: "low",
            profiles: ["progression", "competitive"],
            scenario: "progression",
            evidence: dominated.slice(0, 4).map((u) => `${u.name} (${u.cost}, ${u.effect.kind} ${u.effect.value}) is matched or beaten by ${u.dominatedBy}`).join("; ") + ".",
            sources: dominated.slice(0, 3).map((u) => u.source),
            status: "confirmed",
            confidence: "medium",
            suggestedFix: "Raise the effect of the dearer item or lower its price, so a higher price always buys more.",
            retest: "Run /playermind:economy again.",
        }));
    }
    const prog = x.profiles.find((p) => p.profileId === "progression");
    const [shop, best] = prog?.strategies ?? [];
    if (shop?.secondsToAllUpgrades && best?.secondsToAllUpgrades && shop.secondsToAllUpgrades >= best.secondsToAllUpgrades * 1.5 && shop.secondsToAllUpgrades - best.secondsToAllUpgrades > 120) {
        out.push(mk("economy/dominant-strategy", "best-payback", {
            title: `Buying by payback is ${round(shop.secondsToAllUpgrades / best.secondsToAllUpgrades)}x faster than buying in shop order`,
            category: "inconsistent-progression",
            severity: "low",
            profiles: ["competitive", "casual"],
            scenario: "progression",
            evidence: `At the progression profile's pace, owning every upgrade takes ${dur(shop.secondsToAllUpgrades)} buying the cheapest first and ${dur(best.secondsToAllUpgrades)} buying the best gain per price first (${best.order.slice(0, 5).join(", ")}...). Players who find the second order progress much faster; players who follow the shop's order fall behind.`,
            sources: x.items.filter((i) => i.effect).slice(0, 2).map((i) => i.source),
            status: "inferred",
            confidence: "low",
            suggestedFix: "Price upgrades so their payback grows with price (later items should take longer to earn back, not less), or sort the shop by value.",
            retest: "Run /playermind:economy again and compare the two columns.",
        }));
    }
    if (prog?.allItemsAt !== null && prog?.allItemsAt !== undefined && prog.allItemsAt < prog.sessionSeconds * 0.25 && x.items.length >= 3) {
        out.push(mk("economy/content-runs-out", "all-items", {
            title: `Everything in the shop is bought within ${dur(prog.allItemsAt)} at a steady pace`,
            category: "dead-end",
            severity: "low",
            profiles: ["progression", "competitive"],
            scenario: "progression",
            evidence: `With ${x.items.length} priced items and an income of ${prog.incomePerSecond}/s, the progression profile owns everything after ${dur(prog.allItemsAt)}, a quarter of its ${dur(prog.sessionSeconds)} session. After that there's nothing left to buy in the scanned config. A design hypothesis: rebirths, zones or content outside the config may continue the loop.`,
            sources: x.items.slice(-1).map((i) => i.source),
            status: "hypothetical",
            confidence: "low",
            suggestedFix: "Add later tiers, a rebirth, or raise late prices so the last purchase lands well into a long session.",
            retest: "Run /playermind:economy again.",
        }));
    }
    for (const o of x.odds) {
        const s = o.expected?.secondsByProfile.progression;
        if (s && s > 20 * 3600) {
            out.push(mk("economy/extreme-drop-odds", o.group, {
                title: `Getting ${o.rarest.name} takes about ${dur(s)} of play on average`,
                category: "slow-first-reward",
                severity: "info",
                profiles: ["collector", "progression"],
                scenario: "progression",
                evidence: `${o.rarest.name} has a ${(o.rarest.chance * 100).toFixed(3)}% chance in ${o.group}. At ${o.price} per open that's about ${Math.round(o.expected.currency)} currency on average, or ${dur(s)} at the progression profile's pace. Half of players need longer than the average.`,
                sources: [o.source],
                status: "inferred",
                confidence: "medium",
                suggestedFix: "If it's meant to be reachable without paying, add a pity counter or raise its chance; if it's meant to be ultra-rare, show the odds in the UI.",
                retest: "Run /playermind:economy again.",
            }));
        }
    }
    return out;
}
