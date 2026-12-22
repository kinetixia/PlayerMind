// What a player pays, gets and keeps: codes, shops, checkpoints and the save behind them.
// Like habits.ts, every check reads one file and stays quiet when it finds any sign of care.
import { visit } from "../luau/ast.js";
import { root } from "./habits.js";
import { bare, isClock } from "./slips.js";
import { callee, GIVES, isConst, lastKey, money, moves, number, place, sources } from "./values.js";
export function findRewards(s, handlers, titles, add) {
    for (const h of handlers) {
        if (h.on === "OnServerEvent" || h.on === "OnServerInvoke") {
            oneCounterpart(h, add);
            const title = `${titles.get(h.fn) ?? ""} ${place(h.of) ?? ""}`;
            sameEntryAgain(h, title, add);
            overwritten(h, add);
            forAsking(h, add);
            relayed(h, add);
            tooShortDay(h.fn, title, add);
        }
        if (h.on === "Touched") {
            goesBack(h.fn, add);
            stacks(h, add);
        }
    }
    for (const fn of s.fns) {
        neverMarked(s, fn, add);
        paidThenRefused(fn, add);
        savedAnyway(fn, add);
        placeWithoutPrize(fn, add);
    }
    neverCleared(s, add);
    sharedDefault(s, add);
}
const look = (e, expr) => visit([{ k: "return", values: [e], line: e.line }], { expr });
const calls = (body, f) => visit(body, { expr(e) { if (e.k === "call")
        f(e); } });
const leaves = (body) => body.at(-1)?.k === "return";
/** if data.Codes[code] then return end, then the reward, and nothing ever writes into Codes */
function neverMarked(s, fn, add) {
    let pays = false;
    visit(fn.body, { stat(x) { if (money(x)?.way === "up")
            pays = true; } });
    // session:Add("Clicks", reward) pays too, whatever the money is called
    calls(fn.body, (c) => { if (GIVES.test(c.method ?? "") && c.args.length)
        pays = true; });
    if (!pays)
        return;
    fn.body.forEach((x, i) => {
        if (x.k !== "if" || !x.parts[0]?.test || !leaves(x.parts[0].body))
            return;
        look(x.parts[0].test, (e) => {
            if (e.k !== "index" || !e.by)
                return;
            const by = bare(e.by), of = bare(e.of), key = of.k === "index" ? of.key : undefined;
            if (by.k !== "name" || !by.ref?.param || !fn.params.includes(by.ref) || !key || !/code|claim|redeem|used|reward|gift|quest|collected|owned/i.test(key))
                return;
            const what = by.ref;
            // `not Codes[code]` asks whether the code exists. Only a yes that stops the function means "already used".
            let denied = false;
            look(x.parts[0].test, (y) => { if (y.k === "one" && y.op === "not" && bare(y.a) === e || y.k === "two" && ["==", "~=", "<", ">", "<=", ">="].includes(y.op) && (bare(y.a) === e || bare(y.b) === e))
                denied = true; });
            if (denied)
                return;
            const list = place(of);
            let care = false, uses = 0;
            visit(s.body, { stat(y) { if (y.k === "assign")
                    for (const t of y.to) {
                        const z = bare(t), o = z.k === "index" ? bare(z.of) : undefined;
                        if (o?.k === "index" && o.key === key && z.k === "index" && z.by)
                            care = true;
                    } if (y.k === "local" && y.values.some((v) => { const z = bare(v); return z.k === "index" && z.key === key; }))
                    uses++; } });
            calls(s.body, (c) => { if (c.args.some((a) => { const z = bare(a); return z.k === "index" && z.key === key; }))
                care = true; });
            // Another function that gets the code may write it down.
            calls(fn.body.slice(i + 1), (c) => { if (c.args.some((a) => { const z = bare(a); return z.k === "name" ? z.ref === what : z.k === "table" && sources(a).has(what); }) && !(c.of.k === "name" && /^(?:print|warn|tostring)$/.test(c.of.name)))
                care = true; });
            if (list && !care && !uses)
                add({ kind: "never-marked", name: key, line: e.line });
        });
    });
}
/** if pets[a] == pets[b] then take one and give something better: a and b can be the same one */
function oneCounterpart(h, add) {
    const sent = h.fn.params.slice(1);
    let same, care = false, takes = false;
    const at = (e) => { const x = bare(e), by = x.k === "index" && x.by ? bare(x.by) : undefined; return x.k === "index" && by?.k === "name" && by.ref && sent.includes(by.ref) ? { v: by.ref, list: place(x.of) ?? "" } : undefined; };
    visit(h.fn.body, { expr(e) {
            if (e.k !== "two" || (e.op !== "==" && e.op !== "~="))
                return;
            const a = at(e.a), b = at(e.b), x = bare(e.a), y = bare(e.b);
            if (a && b && a.v !== b.v && a.list === b.list)
                same ??= { a: a.v, b: b.v, list: a.list, line: e.line };
            if (x.k === "name" && y.k === "name" && x.ref && y.ref && sent.includes(x.ref) && sent.includes(y.ref))
                care = true;
        } });
    if (!same)
        return;
    const { a, b } = same;
    visit(h.fn.body, {
        stat(x) { if (x.k === "assign" && ["gone", "down"].includes(moves(x)) && x.to.some((t) => sources(t).has(a) || sources(t).has(b)))
            takes = true; },
        expr(e) { if (e.k === "call" && callee(e) === "table.remove" && e.args.some((x) => sources(x).has(a) || sources(x).has(b)))
            takes = true; },
    });
    if (takes && !care)
        add({ kind: "same-one-twice", name: a.name, line: same.line, hint: b.name });
}
/** table.insert(equipped, id) for every message, with nobody looking whether it is in there already */
function sameEntryAgain(h, title, add) {
    const sent = h.fn.params.slice(1), who = h.fn.params[0];
    let at, joins, care = false;
    visit(h.fn.body, {
        stat(x) { if (x.k === "loop")
            care = true; if (x.k === "assign" && x.to.some((t) => bare(t).k === "index"))
            care = true; },
        expr(e) {
            if (e.k === "one" && e.op === "#")
                care = true;
            if (e.k !== "call")
                return;
            const f = callee(e) ?? "";
            if (f === "table.insert" && e.args[0] && e.args.length === 2) {
                const v = bare(e.args[1]), list = place(e.args[0]);
                if (v.k === "name" && v.ref && sent.includes(v.ref) && list && /equip|active|favou?rite|selected|worn|team|squad/i.test(`${title} ${lastKey(list)}`))
                    at ??= { name: lastKey(list), line: e.line };
                if (v.k === "name" && v.ref && v.ref === who && list)
                    joins ??= { name: lastKey(list), line: e.line };
            }
            else if (f === "table.find" || !e.method && root(e.of)?.ref && e.args.some((a) => [...sent, who].some((v) => v && sources(a).has(v))))
                care = true;
        },
    });
    if (at && !care)
        add({ kind: "entry-again", ...at });
    if (joins && !care)
        add({ kind: "in-list-twice", ...joins });
}
/** The money is gone, and then the server says that there is no room. */
function paidThenRefused(fn, add) {
    const block = (body) => {
        let paid;
        for (const x of body) {
            if (x.k === "block" || x.k === "loop")
                block(x.body);
            if (x.k === "if") {
                const p = x.parts[0];
                if (paid && p.test && leaves(p.body) && full(p.test) && !p.body.some((y) => y.k !== "return" && y.k !== "call" || !!money(y) || y.k === "call" && refunds(y))) {
                    add({ kind: "paid-refused", name: paid.name, line: paid.line, other: x.line });
                    return;
                }
                for (const q of x.parts)
                    block(q.body);
            }
            const m = money(x);
            if (m?.way === "down")
                paid ??= m;
            // Something was handed over already, so what follows belongs to the next step.
            else if (paid && x.k !== "local" && x.k !== "if") {
                if (x.k === "assign" && x.to.some((t) => bare(t).k === "index"))
                    return;
                const c = x.k === "call" ? bare(x.call) : undefined;
                if (c?.k === "call" && (callee(c) === "table.insert" || c.method === "Clone"))
                    return;
            }
        }
    };
    /** a comparison with a limit, or a helper that says full */
    const full = (e) => {
        let yes = false;
        look(e, (x) => {
            if (x.k === "two" && ["<", ">", "<=", ">="].includes(x.op)) {
                const names = [x.a, x.b].map((y) => place(y) ?? ""), count = [x.a, x.b].some((y) => bare(y).k === "one" && bare(y).op === "#");
                if (count || names.some((n) => /max|limit|capacity|slots?\b/i.test(lastKey(n))))
                    yes = true;
            }
            if (x.k === "call" && /full$|hasspace|hasroom/i.test(x.method ?? callee(x) ?? ""))
                yes = true;
        });
        return yes;
    };
    const refunds = (x) => { let yes = false; visit([x], { expr(e) { if (e.k === "call" && /refund|give|add|return/i.test(e.method ?? callee(e) ?? ""))
            yes = true; } }); return yes; };
    block(fn.body);
}
/** pcall(SetAsync) and then Dirty = false, whether it worked or not */
function savedAnyway(fn, add) {
    const saves = (e) => {
        const c = e && bare(e);
        if (c?.k !== "call" || c.of.k !== "name" || !/^x?pcall$/.test(c.of.name))
            return false;
        let yes = false;
        look(c, (x) => { if ((x.k === "call" ? x.method : x.k === "index" ? x.key : "")?.match(/^(?:SetAsync|UpdateAsync)$/))
            yes = true; });
        return yes;
    };
    const block = (body) => {
        let tried;
        for (const x of body) {
            if (x.k === "block" || x.k === "loop")
                block(x.body);
            if (x.k === "if") {
                if (tried?.ok && x.parts.some((p) => p.test && sources(p.test).has(tried.ok)))
                    return;
                for (const p of x.parts)
                    block(p.body);
            }
            if (x.k === "local" && saves(x.values[0]))
                tried = { line: x.line, ok: x.vars[0] };
            else if (x.k === "call" && saves(x.call))
                tried = { line: x.line };
            else if (tried && x.k === "assign" && x.to.length === 1) {
                const name = lastKey(place(x.to[0]) ?? ""), v = x.values[0];
                if (/dirty|unsaved|needs?save|haschange|^changed$/i.test(name) && (isConst(v, "false") || isConst(v, "nil")) || /^(?:is|was)?saved$/i.test(name) && isConst(v, "true")) {
                    add({ kind: "saved-anyway", name, line: x.line, other: tried.line });
                    return;
                }
            }
        }
    };
    block(fn.body);
}
/** table.clone copies the first level. The lists inside are the same ones for every player. */
function sharedDefault(s, add) {
    // Settings of one tool or one window have nobody to share with.
    let players = false;
    visit(s.body, { expr(e) { if (e.k === "index" && /^(?:GetAsync|UserId|PlayerAdded)$/.test(e.key ?? "") || e.k === "call" && /^(?:GetAsync|UpdateAsync)$/.test(e.method ?? ""))
            players = true; } });
    calls(s.body, (c) => {
        if (callee(c) !== "table.clone" || !c.args[0])
            return;
        const from = bare(c.args[0]), t = from.k === "name" && from.ref?.fn === 0 && from.ref.init ? bare(from.ref.init) : undefined;
        if (from.k !== "name" || t?.k !== "table" || !players)
            return;
        const inside = t.items.filter((i) => i.key && bare(i.value).k === "table").map((i) => i.key);
        if (!inside.length)
            return;
        // data.Pets = {} or data.Pets = table.clone(DEFAULT.Pets) right after it, or a copy of every level
        let care = false;
        visit(s.body, {
            stat(x) { if (x.k === "assign")
                x.to.forEach((y, i) => { const z = bare(y), v = x.values[i] && bare(x.values[i]); if (z.k === "index" && (z.key ? inside.includes(z.key) : true) && (v?.k === "table" && !!z.key || v?.k === "call" && /clone|copy/i.test(callee(v) ?? "")))
                    care = true; }); },
            expr(e) { if (e.k === "call" && /deep|recurs/i.test(callee(e) ?? ""))
                care = true; },
        });
        // Settings that nobody changes can be shared.
        let changed;
        const says = (e) => { let k; look(e, (x) => { if (x.k === "index" && x.key && inside.includes(x.key))
            k ??= x.key; }); return k; };
        visit(s.body, { stat(x) { if (x.k === "assign")
                for (const y of x.to) {
                    const z = bare(y);
                    if (z.k === "index")
                        changed ??= says(z.of);
                } }, expr(e) { if (e.k === "call" && callee(e) === "table.insert" && e.args[0])
                changed ??= says(e.args[0]); } });
        const list = changed ?? inside.find((k) => bare(t.items.find((i) => i.key === k).value).items.length === 0);
        if (!care && list)
            add({ kind: "shared-lists", name: from.name, line: c.line, hint: list });
    });
}
/** Stage = tonumber(part.Name) in Touched: walking back to the first checkpoint loses the others */
function goesBack(fn, add) {
    let at, care = false;
    visit(fn.body, {
        stat(x) {
            if (x.k !== "assign" || x.op !== "=" || x.to.length !== 1)
                return;
            const name = lastKey(place(x.to[0]) ?? ""), v = x.values[0] && bare(x.values[0]);
            if (/^(?:stage|checkpoint|level|progress)/i.test(name) && bare(x.to[0]).k === "index" && v?.k === "call" && callee(v) === "tonumber" && v.args[0] && bare(v.args[0]).k === "index" && bare(v.args[0]).key === "Name")
                at ??= { name, line: x.line };
        },
        expr(e) {
            if (e.k === "two" && ["<", ">", "<=", ">="].includes(e.op) || e.k === "call" && callee(e) === "math.max")
                care = true;
            if (e.k === "two" && e.op === "==" && [e.a, e.b].some((x) => { const y = bare(x); return y.k === "two" && y.op === "+" && number(y.b) === 1; }))
                care = true;
        },
    });
    if (at && !care)
        add({ kind: "stage-goes-back", ...at });
}
/** coins -= price, then bets[player] = {...} without a look at what was there */
function overwritten(h, add) {
    let paid;
    const set = [], read = new Set();
    const read_ = (e) => look(e, (x) => { if (x.k === "index" && x.by) {
        const p = place(x);
        if (p)
            read.add(p);
    } if (x.k === "call")
        for (const a of x.args) {
            const p = place(a);
            if (p)
                read.add(p);
        } });
    visit(h.fn.body, {
        stat(x) {
            if (money(x)?.way === "down")
                paid ??= x.line;
            if (x.k === "assign") {
                x.values.forEach(read_);
                const t = bare(x.to[0]), p = place(t), v = x.values[0] && bare(x.values[0]);
                if (paid && x.op === "=" && x.to.length === 1 && t.k === "index" && t.by && bare(t.by).k === "name" && p && v && !isConst(v, "nil") && !money(x))
                    set.push({ at: p, name: /(\w+)(?:@[\d.]+)?\]?\[[^\]]*\]$/.exec(p)?.[1] ?? "it", line: x.line });
            }
            if (x.k === "if")
                for (const p of x.parts)
                    if (p.test)
                        read_(p.test);
            if (x.k === "local" || x.k === "return")
                x.values.forEach(read_);
            if (x.k === "call")
                read_(x.call);
        },
    });
    const whole = (p) => p.slice(0, p.lastIndexOf("["));
    const x = set.find((y) => !read.has(y.at) && !read.has(whole(y.at)));
    if (paid && x)
        add({ kind: "paid-overwritten", name: x.name, line: x.line, other: paid });
}
/** The message alone brings the money. Whether the player did anything for it isn't asked. */
function forAsking(h, add) {
    const who = h.fn.params[0];
    if (!who)
        return;
    let paid, care = false;
    const about = (e) => look(e, (x) => {
        if (x.k === "one" && x.op === "not" && ["name", "call"].includes(bare(x.a).k))
            return false; // `not data` only asks whether it is loaded
        if (isClock(x) || x.k === "index" && /^(?:Magnitude|Health)$/.test(x.key ?? "") || x.k === "call" && !/^(?:type|typeof|tonumber)$/.test(callee(x) ?? ""))
            care = true;
        if (x.k === "index" && sources(x).has(who))
            care = true;
        return;
    });
    visit(h.fn.body, {
        stat(x) {
            const m = money(x);
            if (m?.way === "up")
                paid ??= m;
            if (m?.way === "down")
                care = true;
            if (x.k === "if")
                for (const p of x.parts)
                    if (p.test)
                        about(p.test);
            if (x.k === "loop")
                x.test.forEach(about);
        },
        expr(e) {
            if (e.k === "two" && ["and", "or"].includes(e.op))
                about(e);
            // A function of the game that gets the player before the payment can be the check.
            if (e.k === "call" && !paid && !/(?:get|find|load|data|profile|session|add|give|award|fire\w*|print|warn)\w*$/i.test(e.method ?? callee(e) ?? "x") && e.args.some((a) => { const z = bare(a); return z.k === "name" && z.ref === who; }))
                care = true;
        },
    });
    if (paid && !care)
        add({ kind: "paid-for-asking", ...paid });
}
/** One message in, one message to everybody out */
function relayed(h, add) {
    let at, care = false;
    const who = h.fn.params[0];
    visit(h.fn.body, {
        stat(x) { if (money(x)?.way === "down" || x.k === "assign" && x.to.some((t) => { const y = bare(t); return y.k === "index" && !!y.by || y.k === "name" && !!y.ref && y.ref.fn !== h.fn.id; }))
            care = true; },
        expr(e) {
            if (isClock(e) || e.k === "index" && !!e.by && !!who && sources(e.by).has(who))
                care = true;
            if (e.k !== "call")
                return;
            if (e.method === "FireAllClients")
                at ??= e.line;
            else if (e.method === "GetAttribute" || !e.method && root(e.of)?.ref && who && e.args.some((a) => sources(a).has(who)))
                care = true;
        },
    });
    if (at && !care)
        add({ kind: "relay-without-limit", name: "it", line: at });
}
/** os.time() - last < 24 in something daily */
function tooShortDay(fn, title, add) {
    visit(fn.body, { expr(e) {
            if (e.k !== "two" || !["<", ">", "<=", ">="].includes(e.op))
                return;
            for (const [a, b] of [[e.a, e.b], [e.b, e.a]]) {
                const n = number(b), d = bare(a);
                if (!(n >= 1 && n < 3600) || d.k !== "two" || d.op !== "-")
                    continue;
                let clock = false;
                const names = [title];
                look(d, (x) => { if (isClock(x) || x.k === "name" && x.ref?.init && isClock(bare(x.ref.init)))
                    clock = true; if (x.k === "index" && x.key)
                    names.push(x.key); if (x.k === "name")
                    names.push(x.name); });
                // Hours or days that were divided out are a number of their own.
                if (clock && names.some((x) => /daily|perday|everyday/i.test(x)))
                    add({ kind: "day-too-short", name: String(n), line: e.line });
            }
        } });
}
/** WalkSpeed *= 2 with every touch */
function stacks(h, add) {
    let at, care = false;
    visit(h.fn.body, {
        stat(x) {
            if (x.k !== "assign")
                return;
            const t = bare(x.to[0]), up = x.op === "*=" || x.op === "+=" || moves(x) === "up";
            if (t.k === "index" && up && /^(?:WalkSpeed|JumpPower|JumpHeight|MaxHealth)$/.test(t.key ?? ""))
                at ??= { name: t.key, line: x.line };
            else if (t.k === "index" && t.by || t.k === "name" && t.ref && t.ref.fn !== h.fn.id)
                care = true;
        },
        expr(e) {
            if (isClock(e) || e.k === "two" && ["<", ">", "<=", ">=", "==", "~="].includes(e.op) && at === undefined && /WalkSpeed|Jump|MaxHealth/.test(`${place(e.a)} ${place(e.b)}`))
                care = true;
            if (e.k === "call" && /^(?:GetAttribute|SetAttribute|Destroy|Disconnect|HasTag|AddTag)$/.test(e.method ?? ""))
                care = true;
        },
    });
    if (at && !care)
        add({ kind: "touch-stacks", ...at });
}
/** for player, bet in bets do pay end, inside the loop of the rounds, and bets keeps its entries */
function neverCleared(s, add) {
    visit(s.body, { stat(outer) {
            if (outer.k !== "loop")
                return;
            visit(outer.body, { stat(x) {
                    if (x.k !== "loop")
                        return;
                    let of = x.test[0] && bare(x.test[0]);
                    if (of?.k === "call" && /^i?pairs$/.test(callee(of) ?? "") && of.args[0])
                        of = bare(of.args[0]);
                    const v = of?.k === "name" ? of.ref : undefined;
                    if (!v || v.fn !== 0 || !v.init || bare(v.init).k !== "table" || bare(v.init).items.length || v.writes.length)
                        return;
                    let pays, fills = false, cleared = false;
                    visit(x.body, { stat(y) { const m = money(y); if (m?.way === "up")
                            pays ??= m.line; } });
                    visit(s.body, {
                        stat(y) { if (y.k === "assign")
                            y.to.forEach((t, i) => { const z = bare(t), o = z.k === "index" ? bare(z.of) : undefined; if (o?.k === "name" && o.ref === v) {
                                if (isConst(y.values[i], "nil"))
                                    cleared = true;
                                else
                                    fills = true;
                            } }); },
                        expr(e) {
                            if (e.k !== "call")
                                return;
                            const f = callee(e) ?? "", has = e.args.some((a) => { const z = bare(a); return z.k === "name" && z.ref === v; });
                            if (has && f === "table.insert")
                                fills = true;
                            else if (has && !/^i?pairs$|^next$/.test(f))
                                cleared = true;
                        },
                    });
                    if (pays && fills && !cleared)
                        add({ kind: "never-cleared", name: v.name, line: x.line, other: pays });
                } });
        } });
}
/** place += 1, then PRIZES[place] goes on as an amount, also for the one after the last prize */
function placeWithoutPrize(fn, add) {
    const up = new Set();
    visit(fn.body, { stat(x) { if (x.k === "assign" && moves(x) === "up") {
            const t = bare(x.to[0]);
            if (t.k === "name" && t.ref)
                up.add(t.ref);
        } } });
    if (!up.size)
        return;
    const pick = (e) => { const x = e && bare(e), by = x?.k === "index" && x.by ? bare(x.by) : undefined; return x?.k === "index" && by?.k === "name" && by.ref && up.has(by.ref) && /prize|reward|payout|bonus|winning/i.test(lastKey(place(x.of) ?? "")) ? { name: lastKey(place(x.of) ?? ""), by: by.ref } : undefined; };
    const block = (body) => body.forEach((x, i) => {
        if (x.k === "block" || x.k === "loop")
            block(x.body);
        if (x.k === "if")
            for (const p of x.parts)
                block(p.body);
        const n = x.k === "local" ? pick(x.values[0]) : undefined, v = x.k === "local" ? x.vars[0] : undefined;
        if (!n || !v)
            return;
        let care = false;
        visit(fn.body, {
            stat(y) { if (y.k === "if")
                for (const p of y.parts)
                    if (p.test)
                        look(p.test, (e) => { if (e.k === "name" && e.ref === v || e.k === "one" && e.op === "#" || e.k === "two" && ["<", ">", "<=", ">="].includes(e.op) && [e.a, e.b].some((z) => { const w = bare(z); return w.k === "name" && w.ref === n.by; }))
                            care = true; }); },
            expr(e) { if (e.k === "two" && ["and", "or"].includes(e.op) && bare(e.a).k === "name" && bare(e.a).ref === v)
                care = true; },
        });
        if (!care && body.slice(i + 1).some((y) => { let yes = false; visit([y], { expr(e) { if (e.k === "name" && e.ref === v)
                yes = true; } }); return yes; }))
            add({ kind: "place-without-prize", name: n.name, line: x.line });
    });
    block(fn.body);
}
/** A notice for every event, and none of them ever goes. Runs on the client. */
export function noticesStay(s, add) {
    const screens = new Set();
    for (const v of s.variables) {
        const c = v.init && bare(v.init);
        if (v.fn === 0 && c?.k === "call" && callee(c) === "Instance.new" && c.args[0]?.k === "text" && c.args[0].value === "ScreenGui")
            screens.add(v);
    }
    if (!screens.size)
        return;
    const top = new Set();
    visit(s.body, { stat(x) { if (x.k === "function")
            top.add(x.fn); } });
    for (const fn of s.fns) {
        if (top.has(fn))
            continue;
        let care = false, at;
        const made = new Map();
        for (const x of fn.body)
            if (x.k === "local" && x.values[0]) {
                const c = bare(x.values[0]);
                if (c.k === "call" && callee(c) === "Instance.new" && c.args[0]?.k === "text" && /^(?:TextLabel|ImageLabel|Frame)$/.test(c.args[0].value) && x.vars[0])
                    made.set(x.vars[0], x.line);
            }
        for (const x of fn.body)
            if (x.k === "assign") {
                const t = bare(x.to[0]), v = x.values[0] && bare(x.values[0]), o = t.k === "index" && t.key === "Parent" ? bare(t.of) : undefined;
                if (o?.k === "name" && o.ref && made.has(o.ref) && v?.k === "name" && v.ref && screens.has(v.ref))
                    at ??= { name: o.name, line: made.get(o.ref) };
            }
        if (!at)
            continue;
        visit(fn.body, { stat(x) { if (x.k === "assign" && x.to.some((t) => { const y = bare(t); return y.k === "name" && !!y.ref && y.ref.fn !== fn.id || y.k === "index" && !!y.by; }))
                care = true; }, expr(e) {
                if (e.k === "index" && /^(?:Destroy|Visible|Completed|ClearAllChildren|AddItem|Remove)$/.test(e.key ?? "") || e.k === "call" && /^(?:Destroy|AddItem|ClearAllChildren|Remove|Connect|Once)$/.test(e.method ?? ""))
                    care = true;
                if (e.k === "call" && !e.method && root(e.of)?.ref && e.args.some((a) => { const z = bare(a); return z.k === "name" && !!z.ref && made.has(z.ref); }))
                    care = true;
            } });
        if (!care)
            add({ kind: "notice-stays", ...at });
    }
}
/** Muscle costs three times as much as Coupe and is slower */
export function worseForMore(s, add) {
    const GOOD = /^(?:walk|top|max|base)?_?(?:speed|damage|dmg|power|strength|multiplier|multi|income|health|hp|range|luck|boost|capacity|storage|earnings?|dps)$/i, COST = /^(?:price|cost)$/i;
    visit(s.body, { expr(e) {
            if (e.k !== "table" || e.items.length < 3)
                return;
            const rows = e.items.map((i) => ({ name: i.key ?? (i.by && bare(i.by).k === "text" ? bare(i.by).value : ""), t: bare(i.value) }));
            if (!rows.every((r) => r.t.k === "table"))
                return;
            const read = rows.map((r) => {
                const items = r.t.items, stats = new Map(), rest = [];
                let price = NaN;
                for (const i of items) {
                    const n = number(i.value);
                    if (i.key && COST.test(i.key))
                        price = n;
                    else if (i.key && GOOD.test(i.key) && Number.isFinite(n))
                        stats.set(i.key, n);
                    else if (i.key)
                        rest.push(i.key);
                }
                const label = items.find((i) => /^(?:name|id)$/i.test(i.key ?? "") && bare(i.value).k === "text");
                return { name: r.name || (label ? bare(label.value).value : ""), price, stats, rest: rest.filter((k) => !/^(?:name|id|order|layoutorder|index|icon|image|color|model|description|desc|rarity|text)$/i.test(k)), line: r.t.line };
            });
            if (!read.every((r) => r.price >= 0 && r.stats.size && r.name))
                return;
            for (const a of read) {
                // Anything else that is written down about it can be the reason for its price.
                const b = read.find((x) => x !== a && x.price < a.price && !a.rest.length && [...a.stats].every(([k, n]) => (x.stats.get(k) ?? -Infinity) >= n) && [...a.stats].some(([k, n]) => x.stats.get(k) > n));
                if (b)
                    add({ kind: "worse-for-more", name: a.name, line: a.line, other: b.line, hint: b.name });
            }
        } });
}
