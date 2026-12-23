const PURSE = new Set("balance bank buck candy cash coin credit crystal currency diamond dollar gem gold jewel money ruby shard soul ticket token wallet".split(" "));
const GOODS = new Set([...PURSE, ..."point star energy power xp exp experience".split(" ")]);
const RANK = new Set("level lvl rebirth prestige stage rank".split(" "));
const words = (name) => name.replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2").replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, "$1 $2").toLowerCase().match(/\p{L}+/gu)?.flatMap((w) => w.length > 3 && w.endsWith("s") ? [w, w.slice(0, -1)] : [w]) ?? [];
/** The last name in a path. The first sign says where the value is kept. */
export const leaf = (stat) => stat.replace(/#$/, "").split(/[.]/).at(-1).replace(/^[~@*^+]+/, "");
/** What the controls of the game in question ask for, besides the usual words. Set by whoever starts to read a run. */
let own = new Set();
const read = (raw) => { own = new Set(raw?.purses ?? []); };
const money = (stat) => !/^[*+^]/.test(stat) && !stat.endsWith("#") && words(leaf(stat)).some((w) => PURSE.has(w) || own.has(w)) && !words(leaf(stat)).some((w) => RANK.has(w));
export const short = (s) => s.replace(/^Players\.[^.]+\.(PlayerGui|Backpack|Character)\./, "");
export const amount = (n) => n === undefined ? "nothing" : typeof n === "number" ? n.toLocaleString("en-US", { maximumFractionDigits: 2 }) : n === true ? "yes" : n === false ? "no" : `"${n}"`;
const place = (stat) => stat.startsWith("leaderstats.") ? 0 : /^[A-Za-z]/.test(stat) ? 1 : stat.startsWith("@") ? 2 : 3;
/** Every change once. The leaderboard, an attribute and the server's table often hold the same number. */
export function moves(c) {
    const out = [];
    for (const [stat, v] of Object.entries(c || {}).sort((a, b) => place(a[0]) - place(b[0]) || a[0].localeCompare(b[0]))) {
        const numbers = (v.from === undefined || typeof v.from === "number") && typeof v.to === "number" || typeof v.from === "number" && v.to === undefined;
        const by = numbers ? Math.round(((v.to ?? 0) - (v.from ?? 0)) * 1e4) / 1e4 : undefined;
        const m = { stat, name: leaf(stat), from: v.from, to: v.to, ...(by !== undefined ? { by } : {}), about: v.about };
        if (out.some((x) => x.name.toLowerCase() === m.name.toLowerCase() && x.stat.endsWith("#") === stat.endsWith("#") && (x.by !== undefined ? x.by === m.by : m.by === undefined && x.to === m.to)))
            continue;
        out.push(m);
    }
    return out;
}
const some = (c) => !!c && Object.keys(c).length > 0;
/** What it does for somebody who can pay for it. */
export const effect = (d) => [d.fit, d.base, d.first, d.later, d.plenty, d.high || undefined].find(some);
/** Everything gone is a new beginning, not a price. */
const reset = (m) => !!m && m.to === 0 && typeof m.from === "number" && m.from >= 5e5;
const paid = (c) => moves(c).find((m) => m.by !== undefined && m.by < 0 && money(m.stat) && !(m.about && -m.by <= m.about * 10));
const earned = (c) => moves(c).find((m) => m.by !== undefined && m.by > 0 && money(m.stat));
const NUMBER = "(\\d+(?:\\.\\d+)?)\\s*([kmb](?![a-z]))?";
const plain = (text) => text.replace(/<[^<>]{1,80}>/g, " ").replace(/(\d)[,\u00a0 '](?=\d{3}(?!\d))/g, "$1").toLowerCase();
const size = (n, unit) => Number(n) * ({ k: 1e3, m: 1e6, b: 1e9 }[unit ?? ""] ?? 1);
/** Amounts of money that a text names, each with the word for the currency when there is one. */
export function prices(text) {
    const t = plain(text), out = [];
    const add = (n, unit, word, at) => {
        if (!out.some((x) => x.at === at))
            out.push({ n: size(n, unit), ...(word ? { word } : {}), rough: !!unit, at });
    };
    const start = (m) => m.index + m[0].search(/\d/);
    for (const m of t.matchAll(new RegExp(`(?<!r)\\$\\s*${NUMBER}`, "g")))
        add(m[1], m[2], undefined, start(m));
    for (const m of t.matchAll(new RegExp(`(?<![\\d.])${NUMBER}\\s*(\\$|\\p{L}+)`, "gu"))) {
        const word = words(m[3]).find((w) => GOODS.has(w) || own.has(w));
        if (m[3] === "$" || word)
            add(m[1], m[2], word, start(m));
        else if (/^(?:robux|r)$/.test(m[3]))
            out.push({ n: NaN, rough: true, at: start(m) });
    }
    for (const m of t.matchAll(new RegExp(`(?:price|costs?|buy for|for)\\s*[:=]?\\s*${NUMBER}(?![\\d.,]|\\s*(?:s\\b|sec|m\\b|min|h\\b|hour|day|%|x\\b|times|\\p{L}))`, "gu")))
        add(m[1], m[2], undefined, start(m));
    return out.filter((x) => !Number.isNaN(x.n));
}
/** Times that a text names, in seconds. */
export function times(text) {
    const out = [...plain(text).matchAll(/(\d+(?:\.\d+)?)\s*(s|secs?|seconds?|m|mins?|minutes?|h|hrs?|hours?|days?)(?![\p{L}\d])/gu)]
        .map((m) => Number(m[1]) * (m[2][0] === "s" ? 1 : m[2][0] === "m" ? 60 : m[2][0] === "h" ? 3600 : 86400));
    return [...new Set(out)];
}
const far = (a, b, loose = 0) => Math.abs(a - b) > Math.max(1e-6, loose);
const nameOf = (d) => d.text && d.kind !== "touch" ? `"${d.text.split(" | ")[0].trim().slice(0, 60)}"` : short(d.name);
/** What is wrong whatever the game is about. */
export function contradictions(raw, near, limit = () => undefined, maximum = () => undefined) {
    read(raw);
    const out = [], deeds = (raw.deeds ?? []).filter((d) => d.probed && !d.gone && !d.unsent), start = raw.start ?? {};
    const say = (d, t) => {
        const where = d.server ?? d.at, id = t.id ?? "";
        // Buttons made by one line and answered by one line have one cause.
        if (!out.some((x) => x.kind === t.kind && x.where === where && x.id === id))
            out.push({ ...t, where, id });
    };
    const rank = Object.entries(start).find(([k, v]) => typeof v === "number" && words(leaf(k)).some((w) => RANK.has(w)) && !words(leaf(k)).some((w) => PURSE.has(w)));
    for (const d of deeds) {
        const works = effect(d), what = nameOf(d), all = paid(works), cost = reset(all) ? undefined : all, gain = cost ? undefined : earned(works), steady = !d.varies;
        const poor = paid(d.poor);
        if (!works && poor) {
            say(d, { kind: "wrong-way", paid: poor.name, title: `${what} works only for players who can't pay`, detail: `With a full purse it was refused. With 0 ${poor.name} it went through and left ${amount(poor.to)}.`, fix: "Turn the comparison around: stop when the balance is lower than the price.", severity: "high", certainty: "sure" });
            continue;
        }
        if (!works)
            continue;
        const texts = [d.text, ...Object.values(d.says ?? {})];
        // The price on the button and the one that was taken when this text was on it.
        const now = d.first && some(d.first) ? d.first : works, paidNow = paid(now), took = reset(paidNow) ? undefined : paidNow, got = paidNow ? undefined : earned(now), bill = took ?? got;
        // Income that arrives in the same moment makes every amount uncertain.
        const loose = (bill?.about ?? 0) * 3;
        if (steady && bill?.by) {
            const asked = prices(d.text), own = words(bill.name);
            const same = asked.filter((p) => !p.word || own.includes(p.word)), n = Math.abs(bill.by);
            const p = same.length === 1 && asked.length === 1 ? same[0] : undefined;
            // "Rare: +90 tokens": the price was right, and something came back at once.
            const back = p && took && Object.values(d.says ?? {}).some((t) => (plain(t).match(/\d+(?:\.\d+)?/g) ?? []).some((x) => Number(x) > 0 && !far(p.n - Number(x), n, 0.5)));
            // A prize, a sale or money back names what the player gets. Otherwise the amount is a price, and prizes came on top.
            const meant = !!took || /\b(?:sell|sold|back|refund|reward|claim|get|gives?|earn|collect|free|bonus|gift|win|redeem)|\+\s*\$?\d/i.test(d.text);
            if (p && meant && !back && !/\b(?:up to|at least|at most|from|max(?:imum)?|between)\b/i.test(d.text) && p.n > 0 && far(p.n, n, Math.max(loose, p.rough ? n * 0.06 : 0.5)))
                say(d, { kind: "price-differs", title: `${what} says ${amount(p.n)} and ${took ? "takes" : "gives"} ${amount(n)}`, detail: `The text was read right before it was used. ${bill.name} went from ${amount(bill.from)} to ${amount(bill.to)}. Used again from the same state, it came out the same.`, fix: "Take the text and the payment from one place, for example one price table that server and client both read.", severity: "medium", certainty: "likely" });
        }
        // The next one costs more, and the button still shows the first price.
        const next = d.second && paid(d.second), shown = d.text2 && d.text2 === d.text ? prices(d.text2) : [];
        if (steady && cost?.by && next?.by && shown.length === 1 && next.stat === cost.stat && !far(shown[0].n, -cost.by, Math.max(0.5, loose)) && far(shown[0].n, -next.by, Math.max(0.5, loose * 2)))
            say(d, { kind: "price-differs", id: "next", title: `${what} still says ${amount(shown[0].n)} when it takes ${amount(-next.by)}`, detail: `The first one cost ${amount(-cost.by)}. Right before the second one the text was the same, and it took ${amount(-next.by)}.`, fix: "Send the new price to the player after every purchase and write it on the button.", severity: "medium", certainty: "likely" });
        // The same thing twice in the list, and it was put into use both times.
        if (steady && cost?.by && next?.by && d.double && `${d.text} ${d.name}`.toLowerCase().includes(d.double.toLowerCase()))
            say(d, { kind: "paid-again", id: "double", title: `${what} can be bought again by somebody who has it`, detail: `After two purchases "${d.double}" was in the player's list twice, and both were paid.`, fix: "On the server, stop before the payment when the player already has it.", severity: "medium", certainty: "likely" });
        // A second boost while the first one still runs.
        const until = moves(works).find((m) => m.stat.startsWith("^") && typeof m.to === "number" && m.to >= 20), later = until && d.second?.[until.stat]?.to;
        if (steady && until && cost?.by && next?.by && (later === undefined || typeof later === "number" && later <= until.to + 3) && moves(works).every((m) => money(m.stat) || m === until || m.name === until.name))
            say(d, { kind: "paid-again", id: "time", title: `A second ${what} is paid and adds no time`, detail: `The first one runs for ${span(until.to)}. Another one right after it took ${amount(-next.by)} ${next.name}, and the end stayed ${span(typeof later === "number" ? later : until.to)} away.`, fix: "Add the time to what is left, math.max(until, now) + seconds, or refuse while it runs.", severity: "medium", certainty: "likely" });
        // The second one is paid and changes nothing.
        const extra = moves(d.second).filter((m) => m !== next && !money(m.stat));
        if (steady && cost?.by && next?.by && !extra.length && !some(d.second && d.world) && moves(works).some((m) => !money(m.stat) && !/^[*^+]/.test(m.stat)) && !moves(works).some((m) => /^[*^]/.test(m.stat)) && !times(texts.join(" | ")).length)
            say(d, { kind: "paid-again", id: "nothing", title: `The second ${what} is paid and gives nothing`, detail: `The first one took ${amount(-cost.by)} ${cost.name} and changed ${moves(works).filter((m) => !money(m.stat)).slice(0, 2).map((m) => m.name).join(" and ")}. The second one took ${amount(-next.by)} and changed nothing.`, fix: "On the server, stop before the payment when the player already has it, or let every purchase add something.", severity: "medium", certainty: "likely" });
        // Material that is gone, and nothing was made.
        const given = d.full && some(d.full) ? works : d.fit;
        if (given && some(given) && !d.sated) {
            const before = d.full && some(d.full) ? d.full : [d.base, d.first, d.later, d.plenty].find(some), used = moves(before).filter((m) => m.by && m.by < 0), made = moves(given).find((m) => m.by === undefined || m.by > 0);
            if (used.length && made)
                say(d, { kind: "used-up", title: `${what} can take ${used.slice(0, 3).map((m) => m.name).join(" and ")} and give nothing`, detail: `With only the needed material it gave ${told(made)}. For a player who has a lot of other things it took ${used.slice(0, 3).map(told).join(", ")} and nothing came.`, fix: "Check first that there is room for the result, and take the material only then.", severity: "medium", certainty: "likely" });
        }
        if (d.sale) {
            const { stat, two, usedTwo, twenty, usedTwenty } = d.sale;
            if (usedTwo === usedTwenty && twenty > two * 3)
                say(d, { kind: "sell-profit", id: "all", title: `${what} pays for all ${leaf(stat)} and takes ${amount(usedTwenty)}`, detail: `With 2 it paid ${amount(two)}, with 20 it paid ${amount(twenty)}. Both times ${amount(usedTwenty)} went away.`, fix: "Multiply the price by the amount that is really taken.", severity: "high", certainty: "sure" });
            else if (usedTwo === 2 && usedTwenty === 20 && two === twenty)
                say(d, { kind: "sell-profit", id: "one", title: `${what} takes all ${leaf(stat)} and pays for one`, detail: `2 were paid with ${amount(two)}, and 20 as well.`, fix: "Multiply the price by the amount that is really taken.", severity: "high", certainty: "sure" });
        }
        if (d.same)
            say(d, { kind: "amount-differs", id: "same", title: `${what} promises more ${d.same.word}, and nothing brings more`, detail: `${short(d.same.source).split(".").at(-1)} gave ${amount(d.same.by)} before and ${amount(d.same.by)} afterwards.`, fix: `Use it in the place where the ${d.same.word} is counted.`, severity: "high", certainty: "likely" });
        if (d.stale)
            say(d, { kind: "not-shown", id: "text", title: `After ${what} the screen still says "${d.stale[1]}"`, detail: `The server had changed it to ${d.stale[2]}.`, fix: "Tell the player's game about the change, as the other actions do.", severity: "medium", certainty: "likely" });
        // "Refill to 5" that stops at four.
        for (const m of plain(d.text).matchAll(/(\p{L}+) to (\d+)(?![\d.%])/gu)) {
            const hit = moves(works).find((x) => typeof x.to === "number" && !money(x.stat) && words(x.name).some((w) => words(m[1]).includes(w)));
            if (steady && hit && hit.to !== Number(m[2]) && !/^(?:level|lvl)$/.test(m[1]))
                say(d, { kind: "amount-differs", id: "to", title: `${what} says ${m[2]} and sets ${hit.name} to ${amount(hit.to)}`, detail: `${hit.name} went from ${amount(hit.from)} to ${amount(hit.to)}.`, fix: "Use the same number for the text and for the effect.", severity: "medium", certainty: "likely" });
        }
        // The button names one thing and changes the one next to it.
        if (d.text && d.kind === "button") {
            const said = new Set(words([d.text, d.name.split(".").at(-1), ...(d.asks ?? [])].join(" "))), named = (k) => { const w = leaf(k).replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2").toLowerCase().match(/\p{L}{3,}/gu) ?? []; return w.length > 0 && w.every((x) => said.has(x) || said.has(x + "s") || said.has(x.replace(/s$/, ""))); };
            const hits = moves(works).filter((m) => m.stat.startsWith("~") && !m.stat.endsWith("#") && !money(m.stat) && !(m.by && m.by < 0) && m.stat.split(".").length >= 3);
            for (const m of hits) {
                const parent = m.stat.slice(0, m.stat.lastIndexOf(".") + 1), twin = Object.keys(start).find((k) => k.startsWith(parent) && !k.slice(parent.length).includes(".") && !k.endsWith("#") && !money(k) && typeof start[k] === typeof (m.to ?? m.from) && named(k) && !(k in works));
                if (steady && twin && !hits.some((x) => named(x.stat)) && !named(m.stat))
                    say(d, { kind: "other-name", id: "twin", title: `${what} changes ${m.name}, not ${leaf(twin)}`, detail: `${m.name} went from ${amount(m.from)} to ${amount(m.to)}. ${leaf(twin)} stayed ${amount(start[twin])}.`, fix: `Use the name that came with the request, or write ${leaf(twin)}.`, severity: "medium", certainty: "likely" });
            }
        }
        if (d.lacks)
            say(d, { kind: "unpaid", id: "lacks", title: `${what} also works with one ${leaf(d.lacks[0])} too few`, detail: `It uses ${amount(d.lacks[1])}. With ${amount(d.lacks[1] - 1)} it went through as well.`, fix: "Check the whole amount on the server before anything is taken.", severity: "medium", certainty: "likely" });
        // "2 wood" that takes three.
        for (const m of moves(works))
            if (steady && m.by && m.by < 0 && !money(m.stat) && !m.about && !/^[*^+]/.test(m.stat) && !m.stat.endsWith("#")) {
                const own = words(m.name), named = [...plain(d.text).matchAll(/(?<![\d.+])(\d+)\s*(?:x\s*)?(\p{L}+)/gu)].filter((x) => words(x[2]).some((w) => own.includes(w) || own.some((o) => o.replace(/s$/, "") === w)));
                if (named.length === 1 && Number(named[0][1]) > 0 && Number(named[0][1]) !== -m.by)
                    say(d, { kind: "price-differs", id: m.name, title: `${what} says ${named[0][1]} ${m.name} and takes ${amount(-m.by)}`, detail: `${m.name} went from ${amount(m.from)} to ${amount(m.to)}.`, fix: "Build the text from the same recipe that the server uses.", severity: "medium", certainty: "likely" });
            }
        // "3 copper, 1 coal" that leaves the coal.
        const recipe = [...plain(d.text).matchAll(/(?<![\d.+])(\d+)\s*(?:x\s*)?(\p{L}+)/gu)].filter((x) => Number(x[1]) > 0 && !words(x[2]).some((w) => PURSE.has(w) || own.has(w)));
        if (steady && recipe.length > 1 && !/\bneeds?\b|\brequire/i.test(d.text)) {
            const fits = (k, x) => !/^[*^+]/.test(k) && !k.endsWith("#") && words(leaf(k)).some((w) => words(x[2]).includes(w)), used = moves(works).filter((m) => m.by && m.by < 0);
            const left = recipe.filter((x) => !Object.keys(works).some((k) => fits(k, x)) && deeds.some((o) => o !== d && moves(o.first).some((m) => m.by && fits(m.stat, x))));
            if (left.length === 1 && recipe.length - 1 === recipe.filter((x) => used.some((m) => fits(m.stat, x))).length)
                say(d, { kind: "never-taken", id: left[0][2], title: `${what} asks for ${left[0][1]} ${left[0][2]} and never takes it`, detail: `It used up ${used.slice(0, 3).map((m) => m.name).join(" and ")}. The ${left[0][2]} was still there afterwards.`, fix: "Take everything that the recipe names in the same function that checks it.", severity: "medium", certainty: "likely" });
        }
        if (steady && cost?.by && d.exact === false)
            say(d, { kind: "exact-price", title: `Whoever has exactly ${amount(-cost.by)} ${cost.name} can't use ${what}`, detail: `It costs ${amount(-cost.by)}. With that amount it was refused, with more it worked.`, fix: "Refuse only when the balance is lower than the price (<, not <=).", severity: "medium", certainty: "sure" });
        if (steady && cost?.by && d.short)
            say(d, { kind: "unpaid", paid: cost.name, title: `${what} also works with too little ${cost.name}`, detail: `It costs ${amount(-cost.by)}. With ${amount(Math.max(0, -cost.by - 1))} the player got it as well.`, fix: "On the server, stop when the balance is lower than the price, before anything is given.", severity: "high", certainty: "likely" });
        const priced = prices(d.text);
        if (d.needs && !cost && !gain && priced.length === 1 && priced[0].n >= 1 && (!priced[0].word || PURSE.has(priced[0].word)) && !new RegExp(`\\([^)]*${priced[0].n}[^)]*\\)|\\bneeds?\\b|\\brequire`, "i").test(plain(d.text)) && !/\bget\b|\bback\b|\breward|\+\s*\$?\d/i.test(d.text))
            say(d, { kind: "never-taken", title: `${what} asks for ${amount(priced[0].n)} and never takes it`, detail: "Without money it was refused. With money it worked, and the money was still there afterwards.", fix: "Subtract the price in the same function that checks it. If it's only a condition, say so in the text, for example \"needs 2,000\".", severity: "medium", certainty: "likely" });
        // "+5 damage" that adds three.
        for (const m of plain(d.text).matchAll(/\+\s*(\d+(?:\.\d+)?)\s*([\p{L} ]{2,30})/gu)) {
            const promised = Number(m[1]), about = words(m[2]);
            const all = moves(d.second && some(d.second) ? d.second : works).filter((x) => x.by && x.by > 0 && x.from !== undefined && !money(x.stat) && !x.stat.startsWith("^") && words(x.name).some((w) => about.includes(w)));
            const real = all.find((x) => x.by !== 1);
            if (steady && real && !all.some((x) => !far(x.by, promised, 0.01)))
                say(d, { kind: "amount-differs", title: `${what} says +${amount(promised)} and adds ${amount(real.by)} ${real.name}`, detail: `${real.name} went from ${amount(real.from)} to ${amount(real.to)}.`, fix: "Use the same number for the text and for the effect.", severity: "medium", certainty: "likely" });
        }
        // "10 feed for 25 coins" that brings five.
        if (steady && cost?.by)
            for (const m of plain(d.text).matchAll(/(?<![\d.+$]|\p{L}\s?)(\d+)\s*(?:x\s*)?(\p{L}{3,})/gu)) {
                const got = moves(works).find((x) => x.by && x.by > 1 && x.from !== undefined && !x.about && !money(x.stat) && !/^[*^+]/.test(x.stat) && !x.stat.endsWith("#") && words(x.name).some((w) => words(m[2]).includes(w)));
                if (got && Number(m[1]) > 1 && far(got.by, Number(m[1])) && !out.some((x) => x.kind === "amount-differs" && x.title.startsWith(what)))
                    say(d, { kind: "amount-differs", id: "count", title: `${what} says ${m[1]} ${m[2]} and gives ${amount(got.by)}`, detail: `${got.name} went from ${amount(got.from)} to ${amount(got.to)}.`, fix: "Use the same number for the text and for the effect.", severity: "medium", certainty: "likely" });
            }
        // "Uses 1 taunt", and the number stays.
        for (const m of plain(d.text).matchAll(/\b(?:uses?|takes?|costs?)\s+(?:up\s+)?(\d+)\s+(\p{L}{3,})/gu)) {
            const fits = (k) => !/^[*^+]/.test(k) && !k.endsWith("#") && words(leaf(k)).some((w) => words(m[2]).includes(w));
            if (steady && Number(m[1]) > 0 && !Object.keys(works).some(fits) && Object.entries(start).filter(([k, v]) => typeof v === "number" && fits(k)).length === 1)
                say(d, { kind: "never-taken", id: m[2], title: `${what} says it uses ${m[1]} ${m[2]} and takes none`, detail: `It worked, and the number of ${m[2]} was the same afterwards.`, fix: "Subtract it in the same function that gives the result.", severity: "medium", certainty: "likely" });
        }
        // "Bag +10" that adds fifteen.
        for (const m of plain(d.text).matchAll(/(\p{L}[\p{L} ]{1,30}?)\s*\+\s*(\d+(?:\.\d+)?)(?![\d.%]|\s*\p{L})/gu)) {
            const about = words(m[1]), all = moves(works).filter((x) => x.by && x.by > 0 && x.from !== undefined && !x.about && !money(x.stat) && !x.stat.startsWith("^") && !x.stat.endsWith("#") && words(x.name).some((w) => about.includes(w)));
            const real = all.find((x) => x.by !== 1);
            if (steady && real && !out.some((x) => x.kind === "amount-differs" && x.id === "" && x.title.startsWith(what)) && !all.some((x) => !far(x.by, Number(m[2]), 0.01)))
                say(d, { kind: "amount-differs", id: "plus", title: `${what} says +${amount(Number(m[2]))} and adds ${amount(real.by)} ${real.name}`, detail: `${real.name} went from ${amount(real.from)} to ${amount(real.to)}.`, fix: "Use the same number for the text and for the effect.", severity: "medium", certainty: "likely" });
        }
        // "Sell all" that leaves everything there.
        const again = d.second && earned(d.second), nothing = [d.first, d.second].every((c) => c && some(c) && moves(c).every((m) => money(m.stat) && (m.by ?? 0) > 0));
        if (steady && gain?.by && again && again.by === gain.by && !gain.about && !again.about && nothing && !some(d.base) && !some(d.world) && !d.sale && /\bsell|\bsold/i.test(d.text))
            say(d, { kind: "sell-profit", id: "kept", title: `${what} pays and takes nothing away`, detail: `Used twice in a row, it paid ${amount(gain.by)} ${gain.name} both times. Nothing else of the player's data changed, and with nothing to sell it paid nothing.`, fix: "Remove what was sold in the same function that pays for it.", severity: "high", certainty: "likely" });
        // "Lasts 30 seconds."
        const l = d.lasts, promised = times(d.text).length ? times(d.text) : times(texts.join(" | "));
        const ahead = moves(now).filter((m) => m.stat.startsWith("^") && typeof m.to === "number");
        if (ahead.length === 1 && promised.length === 1 && far(ahead[0].to, promised[0], Math.max(2, promised[0] * 0.1))) {
            const said = texts.find((t) => times(t).length) ?? d.text;
            say(d, { kind: "time-differs", title: `The text says ${span(promised[0])}, the server uses ${span(ahead[0].to)}`, detail: `After ${what}, "${said.slice(0, 80)}" was on the screen, and ${ahead[0].name} lay ${span(ahead[0].to)} ahead.`, fix: "Build the text from the same number that the server counts with.", severity: "medium", certainty: "likely" });
        }
        else if (l && promised.length === 1 && !ahead.length) {
            const p = promised[0], back = Object.entries(l.back), wrong = back.find(([, t]) => far(t, p, Math.max(2, p * 0.1)));
            const stays = moves(l.stays).filter((m) => !(typeof m.to === "number" && m.to > 500 && !Number.isInteger(m.to)));
            if (back.length && wrong && back.every(([, t]) => far(t, p, Math.max(2, p * 0.1))))
                say(d, { kind: "time-differs", title: `${what} is over after ${span(wrong[1])}, not after ${span(p)}`, detail: `${leaf(wrong[0])} was back to normal ${span(wrong[1])} after it was used.`, fix: "Build the text from the same number that the server counts with.", severity: "medium", certainty: "likely" });
            else if (!back.length && stays.length && l.watched >= p * 1.2)
                say(d, { kind: "never-ends", title: `${what} never wears off`, detail: `It should last ${span(p)}. ${span(l.watched)} later ${stays[0].name} was still ${amount(stays[0].to)} instead of ${amount(stays[0].from ?? "nothing")}.`, fix: "When the time is up, set the value back to what it was before the effect, and test it with the player still in the game.", severity: "high", certainty: "likely" });
        }
        if (l?.twice)
            for (const m of moves(l.twice).slice(0, 1))
                say(d, { kind: "never-ends", id: "twice", title: `Using ${what} twice in a row makes it last forever`, detail: `Once it wears off. After two in a row ${m.name} stayed at ${amount(m.to)} instead of ${amount(m.from)}.`, fix: "Don't remember the value that is there at the moment, because an effect may already be in it. Set it back to the player's normal value when the last effect ends.", severity: "medium", certainty: "sure" });
        if (/\bheal|\bhp\b|\+\s*\d+\s*health/i.test(d.text))
            for (const m of moves(works))
                if (m.stat === "*Health" && m.by && m.by < 0)
                    say(d, { kind: "opposite", title: `${what} takes health away`, detail: `Health went from ${amount(m.from)} to ${amount(m.to)}.`, fix: "Add to the health instead of setting it, and stop at MaxHealth.", severity: "medium", certainty: "sure" });
        const level = /\b(?:level|lvl?|rank|stage|rebirths?)\.?\s*(\d+)|(\d+)\s*(?:rebirths?)\b/i.exec(d.text), needs = level ? Number(level[1] ?? level[2]) : undefined;
        if (d.high === false && (cost || needs))
            say(d, { kind: "wrong-way", id: "level", title: `${what} is refused when the ${rank ? leaf(rank[0]) : "level"} is high`, detail: `It worked with ${rank ? `${leaf(rank[0])} ${amount(rank[1])}` : "a low level"} and was refused with 1,000.`, fix: "Turn the comparison around: stop when the level is lower than the one that is needed.", severity: "high", certainty: needs ? "sure" : "likely" });
        else if (needs && needs > 1 && some(d.base) && rank && rank[1] < needs && (cost || gain) && !/\bto (?:level|lvl)|\blevel up/i.test(d.text))
            say(d, { kind: "level-ignored", title: `${what} works without ${leaf(rank[0])} ${needs}`, detail: `A new player with ${leaf(rank[0])} ${amount(rank[1])} used it.`, fix: "Check the level on the server before anything is given.", severity: "medium", certainty: "likely" });
        if (d.gate?.early || d.gate && !d.gate.exact)
            say(d, { kind: "too-early", title: d.gate.early ? `${what} pays before ${amount(d.gate.says)} ${leaf(d.gate.stat)}` : `${what} doesn't pay at ${amount(d.gate.says)} ${leaf(d.gate.stat)}`, detail: d.gate.early ? `With ${leaf(d.gate.stat)} at ${amount(d.gate.says - 1)} it already paid. With 0 it was refused.` : `With ${leaf(d.gate.stat)} at ${amount(d.gate.says)} it was refused. With more it paid.`, fix: "Compare with the same goal that the text shows, and use >= for \"reached\".", severity: "medium", certainty: "likely" });
        if (d.gate?.exact && d.gate.again)
            say(d, { kind: "claims-again", title: `${what} gives its prize again and again`, detail: `It needs ${amount(d.gate.says)} ${leaf(d.gate.stat)}. Used twice in a row, it gave the prize both times, and ${leaf(d.gate.stat)} stayed at ${amount(d.gate.says)}.`, fix: `Remember that it was claimed, or take the ${leaf(d.gate.stat)} away when it pays.`, severity: "medium", certainty: "likely" });
        const many = d.many;
        // local MAX_UNITS = 8, and it stops at nine.
        const bound = many?.stopped && many.max === undefined && many.times >= 3 && typeof many.reached === "number" && (many.stat.endsWith("#") || many.reached >= 4) && !limit(d.server, many.reached) ? limit(d.server, many.reached - 1) : undefined;
        if (bound)
            say(d, { kind: "over-limit", title: `${leaf(many.stat)} goes up to ${amount(many.reached)}, although ${bound} is ${amount(many.reached - 1)}`, detail: `${what} was used again and again. It stopped at ${amount(many.reached)}.`, fix: `Stop when the number has reached ${bound}, with >= instead of >.`, severity: "medium", certainty: "likely" });
        if (many?.max !== undefined && typeof many.reached === "number") {
            const begun = many.stat.endsWith("#") ? 0 : typeof works[many.stat]?.from === "number" ? works[many.stat].from : 0;
            // One use has to add one, or the number and the limit speak about different things.
            if (many.reached > many.max && many.reached === begun + many.times || many.stopped && many.stat.endsWith("#") && many.reached === many.max + 1)
                say(d, { kind: "over-limit", title: `${leaf(many.stat)} goes up to ${amount(many.reached)}${many.stopped ? "" : " and further"}, although ${many.from} is ${amount(many.max)}`, detail: `${what} was used again and again. ${many.stopped ? `It stopped at ${amount(many.reached)}.` : `After ${many.times} times nothing had stopped it.`}`, fix: many.stopped ? `Stop when the number has reached ${many.from}, with >= instead of >.` : `Check ${many.from} on the server before the payment.`, severity: "medium", certainty: "likely" });
        }
        // MAX_ENERGY = 20, and a drink brings it to thirty.
        if (many && typeof many.reached === "number" && !out.some((x) => x.kind === "over-limit" && x.title.startsWith(leaf(many.stat) + " "))) {
            const top = maximum(d.server, leaf(many.stat)), begun = [d.base, d.first, d.later].map((c) => c && c[many.stat]?.from).find((x) => x !== undefined);
            if (top && many.reached > top.n && (begun === undefined || typeof begun === "number" && begun <= top.n))
                say(d, { kind: "over-limit", id: many.stat, title: `${what} brings ${leaf(many.stat)} above ${top.name}`, detail: `${top.name} is ${amount(top.n)}. ${many.stopped ? `It stopped at ${amount(many.reached)}.` : `${leaf(many.stat)} went up to ${amount(many.reached)}, and nothing had stopped it.`}`, fix: `Use math.min(${top.name}, …) when it is added, and refuse with >= when it is full.`, severity: "medium", certainty: "likely" });
        }
        if (d.still)
            say(d, { kind: "still-used", id: d.still[0], title: `${d.still[1]} is gone after ${what} and still in use`, detail: `${leaf(d.still[0])} was still "${d.still[1]}" afterwards.`, fix: `When it is taken away, set ${leaf(d.still[0])} back to something the player still has.`, severity: "medium", certainty: "sure" });
        // A flag that is set once, such as "tutorial seen", is no switch. Its neighbours tell: same line, or the same list and on from the start.
        const turned = (x) => moves(effect(x)).filter((m) => typeof m.to === "boolean").map((m) => m.stat.slice(0, m.stat.lastIndexOf(".") + 1))[0];
        const list = turned(d), flag = moves(works)[0];
        if (d.returns === false && list && flag && !/done|seen|claim|unlock|own|finish|complete|accept|read|join|bought|open/i.test(flag.name) && !/\b(?:on|off|mute|hide|close|disable)\b/i.test(d.text) && deeds.some((x) => x !== d && x.returns && turned(x) === list && ((x.server ?? x.at) === (d.server ?? d.at) || flag.from === true)))
            say(d, { kind: "one-way", id: moves(works)[0]?.name ?? "", title: `${what} can be switched ${moves(works)[0]?.to ? "on" : "off"} and never back`, detail: `Used twice, ${moves(works)[0]?.name} stayed ${amount(moves(works)[0]?.to)}. The other switches here go back.`, fix: "Set it to the opposite of what it is, for this one too.", severity: "medium", certainty: "sure" });
        if (d.foreign && (cost || gain))
            say(d, { kind: "not-yours", title: `Players can use ${short(d.name).split(".").at(-1)} on a place that belongs to somebody else`, detail: `The place around it is marked with another player's name or id, and it still ${cost ? `sold something for ${amount(-cost.by)} ${cost.name}` : `gave ${amount(gain.by)} ${gain.name}`}.`, fix: "Compare the player with the owner of the place before anything happens.", severity: "medium", certainty: "likely" });
        if (d.stranger) {
            const m = [...moves(d.stranger.theirs), ...moves(d.stranger.mine)].find((x) => money(x.stat));
            if (m)
                say(d, { kind: "not-yours", title: `Another player can use ${short(d.name).split(".").at(-1)} on this player's place`, detail: `The place belongs to one player. When another one used it, ${m.name} changed by ${amount(m.by)}.`, fix: "Compare the player with the owner of the place before anything happens.", severity: "medium", certainty: "likely" });
        }
        for (const m of moves(works)) {
            if (m.by && m.by < 0 && typeof m.to === "number" && m.to < 0 && (m.from === undefined || typeof m.from === "number" && m.from >= 0) && !/^[*^+]/.test(m.stat) && !/(?:^|[^a-z])(?:x|y|z|offset|angle|rotation|delta|temperature|karma|score)$/i.test(m.name))
                say(d, { kind: "below-zero", id: m.name, title: `${m.name} falls below zero`, detail: `${what} took it from ${amount(m.from ?? 0)} to ${amount(m.to)}${gain ? ` and paid ${amount(gain.by)} ${gain.name}` : ""}.`, fix: `Stop when ${m.name} is already 0.`, severity: gain ? "high" : "medium", certainty: "likely" });
            // Paid for something that lands under a name nobody else uses.
            const cut = m.stat.lastIndexOf("."), parent = m.stat.slice(0, cut + 1);
            if (cost && cut > 0 && m.stat.startsWith("~") && m.from === undefined && !(m.stat in start) && !m.stat.endsWith("#")) {
                const sibling = near(m.name, Object.keys(start).filter((k) => k.startsWith(parent) && !k.slice(cut + 1).includes(".") && !(k in works) && typeof start[k] === typeof m.to).map((k) => k.slice(cut + 1)));
                if (sibling)
                    say(d, { kind: "other-name", title: `${what} writes ${m.name}, but the player has ${sibling}`, detail: `It cost ${amount(-cost.by)} ${cost.name}. ${m.name} is new and became ${amount(m.to)}. ${sibling} stayed ${amount(start[parent + sibling])}.`, fix: `Write ${sibling}, if that is what was meant.`, severity: "high", certainty: "likely" });
            }
        }
        // Put on or used without ever being bought.
        if (!cost && some(d.base))
            for (const m of moves(d.base))
                if (typeof m.to === "string" && typeof m.from === "string") {
                    const seller = deeds.find((x) => x !== d && paid(effect(x)) && moves(effect(x)).some((y) => leaf(y.stat) === m.to && y.to === true && !y.from));
                    if (seller && !Object.entries(start).some(([k, v]) => leaf(k) === m.to && v))
                        say(d, { kind: "not-owned", title: `${what} works without owning ${m.to}`, detail: `A new player who never bought ${m.to} had ${m.name} set to it. ${nameOf(seller)} sells it for ${amount(-paid(effect(seller)).by)}.`, fix: "On the server, check that the player owns it before it is used.", severity: "high", certainty: "sure" });
                }
        // Put into use by name, and the player has nothing of that name. The same slot is filled from the player's own things elsewhere.
        if (!cost)
            for (const [k, has] of Object.entries(d.holds ?? {}))
                if (!has && !out.some((x) => x.kind === "not-owned" && x.where === (d.server ?? d.at)) && deeds.some((x) => x !== d && x.holds?.[k]))
                    say(d, { kind: "not-owned", id: k, title: `${what} works without having ${amount(works[k]?.to ?? d.first?.[k]?.to)}`, detail: `${leaf(k)} was set to it, and nothing in the player's data names it. Other actions that set ${leaf(k)} also put the thing into the player's data.`, fix: "On the server, check that the player owns it before it is used.", severity: "high", certainty: "likely" });
        // The server's own value changed, and the copy that players see didn't. Elsewhere they move together.
        for (const c of [d.base, d.first, d.later])
            for (const m of moves(c))
                if (m.stat.startsWith("~") && !m.stat.endsWith("#") && m.by === undefined) {
                    const copy = Object.keys(start).concat(deeds.flatMap((x) => Object.keys(x.first ?? {}))).find((k) => !/^[~*^+]/.test(k) && leaf(k).toLowerCase() === m.name.toLowerCase());
                    const together = copy && deeds.some((x) => x !== d && [x.first, x.base].some((y) => y?.[copy] && y[m.stat] && y[copy].to === y[m.stat].to));
                    if (copy && together && !c[copy])
                        say(d, { kind: "not-shown", id: m.name, title: `${what} changes ${m.name}, and players still see the old one`, detail: `On the server ${m.name} went from ${amount(m.from)} to ${amount(m.to)}. The copy that the player's game reads didn't change.`, fix: `Update the copy in every place that changes ${m.name}.`, severity: "medium", certainty: "likely" });
                }
        // "110/100"
        for (const t of Object.values(d.says ?? {})) {
            const m = /(?<![\d/.])(\d+)\s*\/\s*(\d+)(?![\d/.])/.exec(plain(t));
            if (m && Number(m[2]) >= 5 && Number(m[1]) > Number(m[2]))
                say(d, { kind: "over-full", title: `After ${what} the screen shows ${m[1]} of ${m[2]}`, detail: `The text was "${t.slice(0, 60)}".`, fix: "Stop at the highest value with math.min, or don't show it as part of a whole.", severity: "low", certainty: "likely" });
        }
        // Bought and sold again with a gain.
        if (gain && steady)
            for (const m of moves(works))
                if (m.by && m.by < 0 || m.from === true && !m.to) {
                    const buy = deeds.find((x) => x !== d && !x.varies && paid(effect(x)) && moves(effect(x)).some((y) => y.stat === m.stat && (m.by !== undefined ? y.by !== undefined && y.by > 0 : y.to === true)));
                    const price = buy && paid(effect(buy)), many = buy && m.by !== undefined ? moves(effect(buy)).find((y) => y.stat === m.stat).by / -m.by : 1;
                    if (price && leaf(price.stat).toLowerCase() === gain.name.toLowerCase() && gain.by * many > -price.by)
                        say(d, { kind: "sell-profit", id: m.name, title: `${what} pays more than ${nameOf(buy)} costs`, detail: `Buying takes ${amount(-price.by)} ${price.name}, selling gives ${amount(gain.by * many)}. Doing both over and over makes endless ${price.name}.`, fix: "Give back less than the price.", severity: "high", certainty: "sure" });
                }
    }
    // Stage1 to Stage6 in the world, and the player's stage follows whichever is touched.
    const courses = new Map();
    for (const d of deeds) {
        const m = d.kind === "touch" ? /^(.*?)(\d+)$/.exec(d.name) : null, n = Number(m?.[2]);
        const hit = m && [d.base, d.first].flatMap((c) => moves(c)).find((x) => x.to === n && typeof x.from === "number" && x.from < n && !money(x.stat));
        if (m && hit)
            courses.set(m[1], [...courses.get(m[1]) ?? [], { d, n, stat: hit.stat, from: hit.from }]);
    }
    for (const [name, all] of courses) {
        const last = all.reduce((a, b) => b.n > a.n ? b : a), far = all.reduce((a, b) => b.n - b.from > a.n - a.from ? b : a);
        if (all.length < 3 || new Set(all.map((x) => leaf(x.stat).toLowerCase())).size > 1)
            continue;
        const stat = leaf(last.stat), one = short(name).split(".").at(-1);
        if (far.n - far.from >= 3)
            out.push({ kind: "too-early", id: name, where: far.d.server ?? far.d.at, title: `${one}${far.n} counts without the ones before it`, detail: `A player with ${stat} ${amount(far.from)} touched ${one}${far.n} and had ${stat} ${amount(far.n)} at once. Whoever flies or is thrown there skips the rest.`, fix: `Count a touch only when it is the next one, n == ${stat} + 1. If skipping is allowed in your game, keep it.`, severity: "low", certainty: "likely" });
        for (const d of deeds)
            if (d.many && !d.many.stopped && typeof d.many.reached === "number" && leaf(d.many.stat).toLowerCase() === stat.toLowerCase() && d.many.reached > last.n + 1) {
                out.push({ kind: "over-limit", id: name, where: d.server ?? d.at, title: `${nameOf(d)} goes past ${one}${last.n}, the last one`, detail: `Used again and again, it brought ${stat} to ${amount(d.many.reached)}. There is no ${one}${amount(last.n + 1)}.`, fix: "Stop at the last one before anything is paid.", severity: "medium", certainty: "likely" });
                break;
            }
    }
    for (const path of raw.shared ?? []) {
        const by = deeds.find((d) => Object.keys({ ...d.first, ...d.base }).some((k) => k.startsWith(path + ".") || k === path + "#"));
        if (by)
            out.push({ kind: "shared-data", id: path, where: by.server ?? by.at, title: `New players share one ${leaf(path)} table`, detail: `Two newcomers had the very same table in the server's data. ${nameOf(by)} changes it for one of them, and the other one has the change too.`, fix: "Give every player a copy of the start values, for example with table.clone, and copy tables inside it too.", severity: "high", certainty: "sure" });
    }
    // Paid with money that was there again, and gone all the same.
    if (raw.lost)
        for (const [k, c] of Object.entries(raw.lost.gone)) {
            const root = /^~[^.]+\./.exec(k)?.[0], { had, has } = raw.lost;
            const buy = deeds.find((d) => {
                const all = effect(d), m = paid(all);
                return (!!m && !reset(m) || !!d.needs) && !!all?.[k] && !times(d.text).length && !/\bround|\bmatch\b|\bsession/i.test(d.text)
                    && Object.keys(all).some((x) => root && x.startsWith(root) && money(x) && typeof has[x] === "number" && Math.abs(has[x] - had[x]) < 0.01 * had[x] && has[x] !== start[x]);
            });
            if (buy && !out.some((x) => x.kind === "not-kept"))
                out.push({ kind: "not-kept", id: "", where: buy.server ?? buy.at, title: `What ${nameOf(buy)} sells is gone at the next visit`, detail: `The player ${paid(effect(buy)) ? `paid ${amount(-paid(effect(buy)).by)} ${paid(effect(buy)).name}` : "used it"}, left and came back. The money was saved. ${k.slice(1).split(".").slice(-2).join(".")} was ${amount(c.from)} before and ${amount(c.to)} afterwards.`, fix: "Write this part of the data into the save too.", severity: typeof c.to === "number" && c.to > 0 ? "medium" : "critical", certainty: "likely" });
        }
    const [c1, c2, c3] = [raw.census?.[0], raw.census?.at(-2), raw.census?.at(-1)];
    if (c1 && c2 && c3 && c2 !== c1)
        for (const [key, n] of Object.entries(c3.many)) {
            const a = c1.many[key] ?? 0, b = c2.many[key] ?? 0, early = (b - a) / (c2.at - c1.at), late = (n - b) / (c3.at - c2.at);
            const [where, what] = key.split("|");
            if (n >= 40 && c3.at - c1.at >= 240 && early * 60 >= 4 && late >= early * 0.75 && late <= early * 1.35)
                out.push({ kind: "grows", id: key, where: "", title: `More and more ${what} in ${short(where)}`, detail: `${amount(a)}, then ${amount(b)}, then ${amount(n)} in ${span(c3.at - c1.at)}, at an even pace. None of the counts went down.`, fix: "Destroy them when they are done, for example with Debris:AddItem, or stop at a limit.", severity: "medium", certainty: "likely" });
        }
    if (raw.reserved)
        out.push({ kind: "still-reserved", id: "", where: "", title: `${short(raw.reserved.name)} still belongs to a player who left`, detail: `Its ${raw.reserved.key} names somebody who isn't in the server any more. When every place is taken this way, new players get none.`, fix: "In Players.PlayerRemoving, clear the owner of the player's place.", severity: "high", certainty: "likely" });
    if (raw.away)
        out.push({ kind: "away-unlimited", id: leaf(raw.away.stat), where: "", title: `Time away pays ${leaf(raw.away.stat)} without a limit`, detail: `Three days away paid ${amount(raw.away.three)}, ninety days paid ${amount(raw.away.ninety)}.`, fix: "Count only the first hours, for example math.min(away, 8 * 3600).", severity: "medium", certainty: "likely" });
    return out;
}
export const span = (s) => s < 120 ? `${amount(Math.round(s * 10) / 10)} s` : s < 7200 ? `${amount(Math.round(s / 6) / 10)} min` : s < 172800 ? `${amount(Math.round(s / 360) / 10)} h` : `${amount(Math.round(s / 8640) / 10)} days`;
function told(m) {
    if (m.stat.startsWith("^"))
        return `${m.name} in ${span(m.to)}`;
    const name = m.stat.endsWith("#") ? `number of ${m.name}` : m.stat.startsWith("+") ? `tool ${m.name}` : m.stat.startsWith("~") ? m.stat.slice(1).split(".").slice(-2).join(".") : m.name;
    if (m.by !== undefined)
        return `${name} ${m.by > 0 ? "+" : "−"}${m.about ? "about " : ""}${amount(Math.abs(m.by))}`;
    return m.from === undefined || typeof m.from === "boolean" ? `${name} = ${amount(m.to)}` : `${name} ${amount(m.from)} → ${amount(m.to)}`;
}
const list = (c) => moves(c).slice(0, 8).map(told).join(", ");
/** One action in words, without the texts of the game. Two runs of the same code give the same words. */
export function behaviour(d, raw) {
    read(raw);
    const works = effect(d), out = [], cost = paid(works);
    if (d.kicked)
        return ["the player is kicked"];
    if (!works) {
        if (some(d.poor))
            out.push(`only without money: ${list(d.poor)}`);
        if (!out.length && some(d.world))
            out.push(world(d));
        if (!out.length && d.probed)
            out.push("no effect in any try");
        return out;
    }
    const chance = d.varies && some(d.varies) ? moves(d.varies) : [];
    const parts = moves(works).slice(0, 8).map((m) => {
        const other = chance.find((x) => x.stat === m.stat);
        return other && m.by !== undefined && other.by !== m.by ? `${m.name} changes by a different amount each time` : told(m);
    });
    out.push(parts.join(", "));
    if (!some(d.base))
        out.push(some(d.fit) ? "" : some(d.high) && !some(d.first) && !some(d.later) && !some(d.plenty) ? "only with a high level" : some(d.plenty) && !some(d.first) && !some(d.later) ? "refused until the player's counters are high" : d.probed && !d.gone && !d.unsent ? "not for a new player" : "");
    if (cost && d.exact !== undefined && d.short !== undefined && !d.varies)
        out.push(d.exact && !d.short ? "works with exactly its price and not with less" : !d.exact ? "refused with exactly its price" : "also works with less than its price");
    if ((some(d.fit) || some(d.full)) && !d.sated)
        out.push("takes the same and gives nothing when the player has a lot of other things");
    if (d.gate?.again)
        out.push(`gives again with the same ${amount(d.gate.says)} ${leaf(d.gate.stat)}`);
    if (d.needs)
        out.push("refused without money, takes none");
    if (d.high === false)
        out.push("refused with a high level");
    if (d.many)
        out.push(d.many.stopped ? `stops after ${d.many.times} time${d.many.times === 1 ? "" : "s"} in a row` : `${d.many.times} times in a row without a limit`);
    for (const [k, t] of Object.entries(d.lasts?.back ?? {}).filter(([k], i, all) => all.findIndex(([x]) => leaf(x).toLowerCase() === leaf(k).toLowerCase()) === i))
        out.push(`${leaf(k)} is back after ${span(t < 20 ? Math.round(t) : Math.round(t / 5) * 5)}`);
    if (d.lasts && !Object.keys(d.lasts.back).length && some(d.lasts.stays))
        out.push(`nothing wears off within ${span(d.lasts.watched)}`);
    if (d.returns !== undefined)
        out.push(d.returns ? "a second use switches it back" : "a second use doesn't switch it back");
    if (some(d.world))
        out.push(world(d));
    if (some(d.other))
        out.push(`second player: ${list(d.other)}`);
    if (d.foreign)
        out.push("belongs to another player's place");
    if (d.stranger)
        out.push("other players can use it too");
    return out.filter(Boolean);
}
const world = (d) => Object.entries(d.world ?? {}).slice(0, 3).map(([k, c]) => `${k.replace(/^Workspace\./, "")} ${amount(c.from)} → ${amount(c.to)}`).join(", ");
/** The same action in another run. */
export const keyOf = (d) => [d.kind, short(d.name), ...(d.asks ?? [])].join("|").slice(0, 300);
/** What to compare between two versions. Actions that end by chance keep only the names of what moves. */
export function acts(raw) {
    if (!raw.deeds || raw.phases.some((p) => p.name === "deeds" && (p.cut || p.stopped)))
        return undefined;
    return Object.fromEntries(raw.deeds.filter((d) => d.probed && !d.gone).slice(0, 200).map((d) => {
        const all = behaviour(d, raw);
        // The world and the other player depend on what happened before, so they stay out of the comparison.
        return [keyOf(d), all.filter((x) => !(some(d.world) && x === world(d)) && !x.startsWith("second player")).join("; ").slice(0, 600)];
    }));
}
export function shifts(before, after) {
    const out = [];
    for (const [key, text] of Object.entries(after))
        if (!(key in before))
            out.push({ key, what: "new", after: text });
        else if (before[key] !== text)
            out.push({ key, what: "changed", before: before[key], after: text });
    for (const [key, text] of Object.entries(before))
        if (!(key in after))
            out.push({ key, what: "gone", before: text });
    return out.sort((a, b) => "changed new gone".indexOf(a.what) - "changed new gone".indexOf(b.what));
}
/** What grows faster than the number of players. Work that also grew by itself is left out. */
export function growth(crowd) {
    const [a, b, again] = crowd ?? [];
    if (!a || !b || b.players <= a.players)
        return [];
    const out = [], ratio = b.players / a.players;
    const each = (c, side) => c.seconds * (side === "client" ? c.players : 1);
    for (const [where, y] of Object.entries(b.cost)) {
        const x = a.cost[where], z = again?.cost[where];
        if (where === "?" || !x || x.side !== y.side)
            continue;
        const few = x.steps / each(a, x.side), many = y.steps / each(b, y.side), control = z && again ? z.steps / each(again, z.side) : few;
        if (control > few * 1.3 || control < few / 1.3)
            continue;
        out.push({ where, side: y.side, ...(y.kind ? { kind: y.kind } : {}), ...(y.wait ? { wait: y.wait } : {}), what: "work", few, many, round: y.steps / y.runs, players: [a.players, b.players], power: Math.log(many / few) / Math.log(ratio) });
    }
    for (const [key, y] of Object.entries(b.traffic)) {
        const x = a.traffic[key], where = key.split("|")[2] ?? "?";
        if (!x || where === "?")
            continue;
        const few = x.bytes / a.seconds, many = y.bytes / b.seconds;
        out.push({ where, side: "server", what: "bytes", kind: key.split("|")[1], few, many, players: [a.players, b.players], power: Math.log(many / few) / Math.log(ratio) });
    }
    return out.sort((x, y) => y.many - x.many);
}
