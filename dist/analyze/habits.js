// Ways to write a feature that work while its author plays alone and fail with real players:
// two who trade, one who votes twice, one who joins while the server still loads. Every check
// reads one file with resolved names and stays quiet when it finds any sign of care.
import { visit } from "../luau/ast.js";
import { findRewards, noticesStay, worseForMore } from "./rewards.js";
import { bare, isClock } from "./slips.js";
import { callee, isConst, isPause, MONEY, money, moves, number, place, sources, WAITS } from "./values.js";
export function findHabits(s, o) {
    if (o.test)
        return [];
    const out = [];
    const add = (x) => { if (!out.some((y) => y.kind === x.kind && y.line === x.line))
        out.push(x); };
    const byName = new Map(), titles = new Map();
    const functionOf = (e) => { const x = e && bare(e); return x?.k === "fn" ? x.fn : x?.k === "name" && x.ref ? byName.get(x.ref) : undefined; };
    visit(s.body, { stat(x) {
            if (x.k === "function") {
                if (x.name.k === "name" && x.name.ref)
                    byName.set(x.name.ref, x.fn);
                titles.set(x.fn, x.method ?? (x.name.k === "name" ? x.name.name : x.name.k === "index" ? x.name.key ?? "" : ""));
            }
            if (x.k === "local")
                x.vars.forEach((v, i) => { const e = x.values[i]; if (e?.k === "fn") {
                    byName.set(v, e.fn);
                    titles.set(e.fn, v.name);
                } });
        } });
    const handlers = [];
    let players = false;
    visit(s.body, {
        expr(e) {
            if (e.k === "call" && e.method === "GetPlayers")
                players = true;
            if (e.k === "call" && e.method && /^(?:Connect|Once|connect)$/.test(e.method)) {
                const of = bare(e.of), fn = functionOf(e.args[0]);
                if (of.k === "index" && of.key && fn)
                    handlers.push({ on: of.key, of: of.of, fn, line: e.line });
            }
        },
        stat(x) {
            if (x.k === "assign")
                x.to.forEach((t, i) => { const fn = functionOf(x.values[i]); if (t.k === "index" && fn && (t.key === "OnServerInvoke" || t.key === "ProcessReceipt"))
                    handlers.push({ on: t.key, of: t.of, fn, line: x.line }); });
        },
    });
    const fields = new Set(); // every name and key of the file, for signs of care
    visit(s.body, { expr(e) { if (e.k === "index" && e.key)
            fields.add(e.key); if (e.k === "name")
            fields.add(e.name); } });
    for (const fn of s.fns)
        nextLevel(fn, add);
    staleText(s, add);
    for (const fn of [undefined, ...s.fns])
        biggest(fn ? fn.body : s.body, add);
    worseForMore(s, add);
    if (!o.server) {
        noticesStay(s, add);
        if (o.persistent)
            vanishes(s, fields, add);
        return out;
    }
    if (!players)
        lateJoin(s, add);
    memoryOnly(s, add);
    for (const h of handlers) {
        if (h.on === "OnServerEvent" || h.on === "OnServerInvoke") {
            votes(h, titles.get(h.fn), add);
            placedByClient(h, add);
            madeByClient(h, add);
            savedAsSent(s, h, add);
        }
        if (h.on === "Touched")
            touchPays(h, add);
        if (h.on === "ProcessReceipt")
            receipt(h.fn, add);
        if (h.on === "PlayerAdded")
            joinCalls(h.fn, add);
    }
    for (const h of handlers)
        if (!titles.get(h.fn))
            titles.set(h.fn, place(h.of) ?? "");
    for (const fn of s.fns) {
        handOver(fn, titles.get(fn) ?? "", add);
        payFirst(fn, add);
        cutShort(fn, add);
    }
    for (const fn of s.fns)
        exactPrice(fn, add);
    findRewards(s, handlers, titles, add);
    roundLoop(s, fields, add);
    templateNotSaved(s, add);
    return out.slice(0, 40);
}
/** PlayerAdded is connected after the script waited, and nobody goes through those who are there. */
function lateJoin(s, add) {
    let waited;
    const pause = (e) => visit([{ k: "return", values: [e], line: e.line }], { expr(x) {
            if (x.k === "fn")
                return false;
            if (x.k !== "call")
                return;
            if (isPause(x))
                waited ??= x.line;
            // pcall runs its function right here
            if (x.of.k === "name" && /^x?pcall$/.test(x.of.name)) {
                const f = x.args[0] && bare(x.args[0]);
                if (f?.k === "fn")
                    walk(f.fn.body);
                else if (f?.k === "index" && WAITS.test(f.key ?? ""))
                    waited ??= x.line;
            }
            return;
        } });
    const connects = (x) => { const c = x.k === "call" ? bare(x.call) : x.k === "local" && x.values[0] ? bare(x.values[0]) : undefined; return c?.k === "call" && !!c.method && /^connect$/i.test(c.method) && c.of.k === "index" && c.of.key === "PlayerAdded" ? c.line : undefined; };
    const walk = (body) => {
        for (const x of body) {
            const at = connects(x);
            if (at) {
                if (waited)
                    add({ kind: "late-join", name: "PlayerAdded", line: at, other: waited });
                return;
            }
            if (x.k === "local" || x.k === "return" || x.k === "assign")
                x.values.forEach(pause);
            if (x.k === "call")
                pause(x.call);
            if (x.k === "block")
                walk(x.body);
            if (x.k === "loop") {
                x.test.forEach(pause);
                walk(x.body);
            }
            if (x.k === "if")
                for (const p of x.parts) {
                    if (p.test)
                        pause(p.test);
                    walk(p.body);
                }
        }
    };
    walk(s.body);
}
/** A pause of hours that lives in a table of the server. */
function memoryOnly(s, add) {
    const times = new Map(), read = new Map();
    const table = (e) => { const x = bare(e), of = x.k === "index" && x.by ? bare(x.of) : undefined; return of?.k === "name" && of.ref?.fn === 0 && of.ref.init && bare(of.ref.init).k === "table" ? of.ref : undefined; };
    const direct = new Set(), whole = new Set();
    visit(s.body, {
        stat(x) { if (x.k === "assign")
            x.to.forEach((t, i) => { const v = table(t), e = x.values[i]; if (v && !isConst(e, "nil"))
                times.set(v, (times.get(v) ?? true) && isClock(e)); }); },
        expr(e) {
            if (e.k === "index")
                direct.add(bare(e.of));
            if (e.k === "name" && e.ref && !direct.has(e))
                whole.add(e.ref);
            if (e.k !== "two" || !["<", ">", "<=", ">="].includes(e.op))
                return;
            const wait = Math.max(...[e.a, e.b].map((x) => { const y = bare(x); return y.k === "two" && y.op === "+" ? Math.max(number(y.a) || 0, number(y.b) || 0) : number(y) || 0; }));
            let clock = false;
            const tables = [];
            const look = (x, deep = 0) => visit([{ k: "return", values: [x], line: x.line }], { expr(y) {
                    if (isClock(y))
                        clock = true;
                    const t = y.k === "index" ? table(y) : undefined;
                    if (t)
                        tables.push(t);
                    if (y.k === "name" && y.ref?.init && !y.ref.param && deep < 3)
                        look(y.ref.init, deep + 1);
                } });
            look(e);
            if (clock && wait >= 3600)
                for (const t of tables)
                    if (!read.has(t))
                        read.set(t, e.line);
        },
    });
    for (const [t, line] of read)
        if (times.get(t) && !whole.has(t))
            add({ kind: "memory-cooldown", name: t.name, line });
}
/** A counter that goes up for whoever asks, with nothing noted about who asked. */
function votes(h, title, add) {
    const who = h.fn.params[0];
    if (!who)
        return;
    let cares = false, up;
    const about = [title, place(h.of)];
    visit(h.fn.body, {
        stat(x) {
            if (x.k !== "assign" || moves(x) !== "up")
                return;
            const t = bare(x.to[0]), v = bare(x.values[0]), step = x.op === "+=" ? v : v.k === "two" ? v.b : v;
            if (t.k === "index" && number(step) === 1 && !sources(t).has(who)) {
                const root = place(t);
                if (root)
                    up ??= { name: root.split(/[@[]/)[0], line: x.line };
            }
        },
        // Anything done with the player beyond printing the name can be the record.
        expr(e) {
            if (e.k === "index" && e.key === "Name" && bare(e.of).k === "name" && bare(e.of).ref === who)
                return false;
            if (e.k === "call" && !e.method && e.of.k === "name" && /^(?:print|warn)$/.test(e.of.name))
                return false;
            if (e.k === "name" && e.ref === who)
                cares = true;
            return;
        },
    });
    if (up && !cares && /vote|ballot|poll|like/i.test([...about, up.name].join(" ")))
        add({ kind: "votes-again", name: up.name, line: up.line });
}
/** The client says where something goes, and nobody measures how far that is. */
function placedByClient(h, add) {
    const sent = new Set(h.fn.params.slice(1));
    if (!sent.size)
        return;
    let at, cares = false;
    const from = (e) => e && [...sources(e)].find((v) => sent.has(v));
    visit(h.fn.body, {
        stat(x) { if (x.k === "assign")
            x.to.forEach((t, i) => { const y = bare(t), p = y.k === "index" && /^(?:CFrame|Position)$/.test(y.key ?? "") ? bare(x.values[i] ?? t) : undefined; const v = p && direct(p) ? from(p) : undefined; if (v)
                at ??= { name: v.name, line: x.line }; }); },
        expr(e) {
            if (e.k === "index" && /^(?:Magnitude|magnitude|FuzzyEq|Dot|Raycast|DistanceFromCharacter)$/.test(e.key ?? ""))
                cares = true;
            if (e.k !== "call")
                return;
            if (e.method && /^(?:PivotTo|MoveTo|SetPrimaryPartCFrame)$/.test(e.method) && e.args[0] && direct(bare(e.args[0]))) {
                const v = from(e.args[0]);
                if (v)
                    at ??= { name: v.name, line: e.line };
                return;
            }
            // Another function that gets the value may be the check.
            const make = e.of.k === "index" && e.of.of.k === "name" && /^(?:CFrame|Vector3)$/.test(e.of.of.name);
            const type = e.of.k === "name" && /^(?:typeof|type|print|warn|tostring)$/.test(e.of.name);
            if (!make && !type && e.args.some((a) => from(a)))
                cares = true;
        },
    });
    if (at && !cares)
        add({ kind: "placed-by-client", name: at.name, line: at.line });
}
/** The value itself, or a CFrame made of it. Looking something up by it is another matter. */
function direct(e) {
    if (e.k === "name")
        return true;
    if (e.k === "two")
        return direct(bare(e.a)) || direct(bare(e.b));
    return e.k === "call" && !e.method && e.of.k === "index" && e.of.of.k === "name" && /^(?:CFrame|Vector3)$/.test(e.of.of.name) && e.args.some((a) => direct(bare(a)));
}
/** A table from the client that goes into the save as it came. */
function savedAsSent(s, h, add) {
    const who = h.fn.params[0];
    let stores = false;
    visit(s.body, { expr(e) { if (e.k === "index" && /^(?:SetAsync|UpdateAsync)$/.test(e.key ?? "") || e.k === "call" && /^(?:SetAsync|UpdateAsync)$/.test(e.method ?? ""))
            stores = true; } });
    if (!stores || !who)
        return;
    visit(h.fn.body, { stat(x) {
            if (x.k !== "assign" || x.op !== "=")
                return;
            x.to.forEach((t, i) => {
                const v = x.values[i] && bare(x.values[i]), ref = v?.k === "name" ? v.ref : undefined;
                if (!ref || !h.fn.params.slice(1).includes(ref) || ref.reads.length !== 1 || ref.writes.length)
                    return;
                const root = [...sources(t)].some((y) => y.fn === 0 && !!y.init && bare(y.init).k === "table");
                if (t.k === "index" && root && sources(t).has(who))
                    add({ kind: "saved-as-sent", name: ref.name, line: x.line });
            });
        } });
}
/** Standing on it pays with every touch, and a walking foot touches many times per second. */
function touchPays(h, add) {
    let paid, cares = false;
    visit(h.fn.body, {
        stat(x) {
            const m = money(x);
            if (m?.way === "up") {
                paid ??= m;
                return;
            }
            if (x.k !== "assign")
                return;
            const key = bare(x.to[0]);
            // a flag, a time, an entry for the player, or the part itself switched off
            if (key.k === "index" || key.k === "name" && key.ref && key.ref.fn !== h.fn.id)
                cares = true;
        },
        expr(e) {
            if (e.k !== "call")
                return;
            if (/^(?:Destroy|SetAttribute|Disconnect|AddTag|AddItem|Remove|remove)$/.test(e.method ?? "") || isPause(e))
                cares = true;
            // Another function may hold the check, unless it only looks something up or runs after the payment.
            const name = e.method ? "" : /(\w+)$/.exec(callee(e) ?? "")?.[1] ?? "", own = root(e.of);
            if (own?.ref && name && !/^(?:get|find|load)|data|profile|session/i.test(name) && !paid)
                cares = true;
        },
    });
    if (paid && !cares)
        add({ kind: "touch-pays", name: paid.name, line: paid.line });
}
export const root = (e) => { const x = bare(e); return x.k === "name" ? x : x.k === "index" || x.k === "call" ? root(x.of) : undefined; };
/** if data then ... end, and after it PurchaseGranted for everybody */
function receipt(fn, add) {
    const granted = (x) => x.k === "return" && !!x.values[0] && (place(x.values[0]) ?? "").endsWith("[PurchaseGranted]");
    for (let i = 0; i < fn.body.length; i++) {
        const x = fn.body[i];
        if (x.k !== "if" || x.parts.length !== 1 || !x.parts[0].test)
            continue;
        const { test, body } = x.parts[0], v = bare(test);
        if (v.k !== "name" || !v.ref?.init || v.ref.param || !["index", "call"].includes(bare(v.ref.init).k))
            continue;
        const gives = body.some((y) => y.k === "assign" || y.k === "call") && body.at(-1)?.k !== "return";
        const end = fn.body.slice(i + 1).find(granted);
        // `if not data then return NotProcessedYet end` anywhere is enough care.
        if (gives && end && v.ref.reads.filter((r) => r.fn === fn.id).length && !mentions(fn.body.slice(i + 1), v.ref) && !refuses(fn.body.slice(0, i), v.ref))
            add({ kind: "granted-anyway", name: v.name, line: end.line, other: x.line });
    }
}
export const mentions = (body, v) => { let yes = false; visit(body, { expr(e) { if (e.k === "name" && e.ref === v)
        yes = true; } }); return yes; };
const refuses = (body, v) => body.some((x) => x.k === "if" && x.parts.some((p) => p.body.at(-1)?.k === "return" && !!p.test && sources(p.test).has(v)));
/** A question to Roblox's servers can fail, and then the rest of the join doesn't run. */
function joinCalls(fn, add) {
    const last = fn.body.at(-1);
    visit(fn.body, { expr(e) {
            if (e.k === "fn")
                return false;
            if (e.k === "call" && e.method && /^(?:UserOwnsGamePassAsync|GetRankInGroup|GetRoleInGroup|IsInGroup|GetGroupsAsync|PlayerOwnsAsset|UserHasBadgeAsync)$/.test(e.method) && last && last.line > e.line)
                add({ kind: "join-unprotected", name: e.method, line: e.line });
            return;
        } });
}
/** One player loses a thing and another one gets it, and nobody looks whether the first one has it. */
function handOver(fn, title, add) {
    const changes = [], tested = [], asked = [];
    visit(fn.body, {
        stat(x) {
            if (x.k === "assign" && x.to.length === 1) {
                // table, owner, and what of it: items[seller][sword]
                const m = /^([^[]+)\[(.+?)\](\[.*)$/.exec(place(x.to[0]) ?? "");
                // Owners are two variables. Two fixed keys are two parts of one thing.
                if (m && /^\w+@[\d.]+(?:\[(?:UserId|Name)\])?$/.test(m[2]))
                    changes.push({ root: m[1], owner: m[2], rest: m[3], way: moves(x), line: x.line });
            }
            if (x.k === "if")
                for (const p of x.parts)
                    if (p.test)
                        look(p.test);
            if (x.k === "loop")
                x.test.forEach(look);
        },
        expr(e) { if (e.k === "two" && (e.op === "and" || e.op === "or") || e.k === "if")
            look(e); if (e.k === "call" && !e.method && e.of.k === "name" && e.of.name === "assert")
            e.args.forEach(look); },
    });
    function look(e) {
        visit([{ k: "return", values: [e], line: e.line }], { expr(x) { if (x.k === "index" || x.k === "name" || x.k === "call") {
                const p = place(x);
                if (p)
                    tested.push(p);
                if (x.k === "call")
                    x.args.forEach((a) => { const q = place(a); if (q)
                        asked.push(q); });
            } } });
    }
    for (const from of changes) {
        if (from.way !== "down" && from.way !== "gone")
            continue;
        // Money also moves as a fine or a tax, which may leave a debt on purpose.
        if (MONEY.test(from.rest) && !/trade|transfer|gift|give|send|donat|swap|exchange|deal|market|auction/i.test(title))
            continue;
        const gets = from.way === "down" ? "up" : "set";
        const to = changes.find((c) => c.root === from.root && c.rest === from.rest && c.owner !== from.owner && c.way === gets);
        // A check of the thing itself, or of the giver's whole table in a helper, is enough.
        if (to && !tested.some((p) => p === `${from.root}[${from.owner}]${from.rest}` || p === `${from.root}[${from.owner}]`) && ![from.owner, `${from.root}[${from.owner}]`].some((p) => asked.includes(p)))
            add({ kind: "trade-unchecked", name: from.root.split("@")[0], line: from.line, other: to.line });
    }
}
const empties = (e) => { const x = e && bare(e); return x?.k === "table" ? !x.items.length : isConst(x, "0"); };
/** Paid, then a wait, then the thing is taken away: a second request in between is paid as well. */
function payFirst(fn, add) {
    const block = (body) => {
        let paid, waited, locked = false;
        for (const x of body) {
            if (x.k === "if")
                for (const p of x.parts)
                    block(p.body);
            if (x.k === "block")
                block(x.body);
            if (x.k === "assign" && x.to.length === 1) {
                const t = bare(x.to[0]), way = moves(x), p = place(t) ?? "";
                if (way === "up" && MONEY.test(p)) {
                    if (!locked)
                        paid ??= { line: x.line };
                }
                else if (paid && waited && t.k === "index" && (way === "gone" || way === "down" || way === "set" && empties(x.values[0])) && !MONEY.test(p)) {
                    add({ kind: "paid-first", name: p.split(/[@[]/)[0] || "it", line: paid.line, other: x.line });
                    return;
                }
                else if (!paid && (t.k === "index" || t.k === "name" && t.ref && t.ref.fn !== fn.id))
                    locked = true;
            }
            const c = x.k === "call" ? bare(x.call) : undefined;
            if (paid && waited && c?.k === "call" && c.method === "Destroy") {
                add({ kind: "paid-first", name: (place(c.of) ?? "it").split(/[@[]/)[0], line: paid.line, other: x.line });
                return;
            }
            if (!paid && c?.k === "call" && /^(?:SetAttribute|Destroy)$/.test(c.method ?? ""))
                locked = true;
            if (paid)
                visit(x.k === "if" || x.k === "loop" ? [] : [x], { expr(e) { if (e.k === "fn")
                        return false; if (e.k === "call" && isPause(e))
                        waited ??= e.line; return; } });
        }
    };
    block(fn.body);
}
/** On for a while, then off again. A second use is switched off by the end of the first one. */
function cutShort(fn, add) {
    if (!fn.params.length)
        return;
    const on = new Map(), params = new Set(fn.params);
    let cares = false;
    visit(fn.body, { expr(e) { if (e.k === "index" && /^(?:cancel|Disconnect)$/.test(e.key ?? "") || isClock(e))
            cares = true; } });
    if (cares)
        return;
    const tested = [];
    visit(fn.body, { stat(x) { if (x.k === "if")
            for (const p of x.parts)
                if (p.test)
                    visit([{ k: "return", values: [p.test], line: x.line }], { expr(e) { if (e.k === "index" || e.k === "name") {
                            const t = place(e);
                            if (t)
                                tested.push(t);
                        } } }); } });
    const fixed = (e) => { const x = e && bare(e); return !!x && (x.k === "value" || x.k === "text"); };
    /** speed = 32 and player:SetAttribute("Speed", 32) */
    const sets = (x) => {
        if (x.k === "assign" && x.op === "=" && fixed(x.values[0])) {
            const at = place(x.to[0]);
            return at ? { to: x.to[0], at, value: x.values[0] } : undefined;
        }
        const c = x.k === "call" ? bare(x.call) : undefined;
        if (c?.k !== "call" || c.method !== "SetAttribute" || !fixed(c.args[1]))
            return;
        const of = place(c.of), by = place(c.args[0]);
        return of && by ? { to: c.of, at: `${of}[${by}]`, value: c.args[1] } : undefined;
    };
    visit(fn.body, { expr(e) { if (e.k === "call" && e.method === "GetAttribute" && e.args[0]) {
            const of = place(e.of), by = place(e.args[0]);
            if (of && by)
                tested.push(`${of}[${by}]`);
        } } });
    const off = (body, line) => { for (const x of body) {
        const y = sets(x);
        if (y) {
            const p = y.at, was = on.get(p);
            if (was && !tested.includes(p) && [...sources(y.to)].some((v) => params.has(v) && /player|plr|char|humanoid|user|who/i.test(v.name)))
                add({ kind: "timer-cut-short", name: /(\w+)\]?$/.exec(p)?.[1] ?? "it", line: was.line, other: line });
        }
    } };
    let waited;
    for (const x of fn.body) {
        const c = x.k === "call" ? bare(x.call) : undefined;
        const y = sets(x);
        if (waited && y)
            off([x], x.line);
        if (y && !waited)
            on.set(y.at, { line: x.line, value: y.value });
        if (c?.k !== "call")
            continue;
        if (!c.method && c.of.k === "index" && c.of.key === "delay" && number(c.args[0]) >= 3) {
            const f = c.args[1] && bare(c.args[1]);
            if (f?.k === "fn")
                off(f.fn.body, c.line);
        }
        if (isPause(c) && number(c.args[0]) >= 3)
            waited ??= c.line;
    }
}
/** LEVELS[level + 1].Price, and nobody asks what comes after the last one. */
function nextLevel(fn, add) {
    let cares = false;
    const found = [], grows = new Set();
    visit(fn.body, { stat(x) { if (x.k === "assign" && x.to.length === 1 && moves(x) === "up") {
            const p = place(x.to[0]);
            if (p && /level|stage|tier|rank|wave/i.test(p))
                grows.add(p);
        } } });
    /** XP[level] in a function that raises the level: a written-down list ends somewhere */
    const list = (e) => { const t = e.k === "index" && e.by ? bare(e.of) : undefined, init = t?.k === "name" && t.ref?.init ? bare(t.ref.init) : undefined; return e.k === "index" && e.by && t?.k === "name" && init?.k === "table" && init.items.length > 1 && init.items.every((i) => !i.key && !i.by) && grows.has(place(e.by) ?? "") ? { name: t.name, line: e.line } : undefined; };
    const next = (e) => {
        const x = e && bare(e), by = x?.k === "index" && x.by ? bare(x.by) : undefined;
        if (x?.k !== "index" || by?.k !== "two" || by.op !== "+" || number(by.b) !== 1 || !/level|stage|tier|rank|upgrade|wave/i.test(place(by.a) ?? ""))
            return;
        const of = bare(x.of), t = of.k === "name" ? of : of.k === "index" ? of : undefined;
        return t && !(t.k === "name" && t.ref?.param) ? { name: t.k === "name" ? t.name : t.key ?? "the list" } : undefined;
    };
    const END = /^(?:max|last|final|top)$|max|^last(?:level|stage|tier|rank|wave)|(?:level|stage|tier|rank|wave)s?count/i;
    visit(fn.body, {
        stat(x) {
            if (x.k === "local")
                x.vars.forEach((v, i) => {
                    const n = next(x.values[i]);
                    if (n)
                        visit(fn.body, { expr(e) { if (e.k === "index" && bare(e.of).k === "name" && bare(e.of).ref === v) {
                                if (!found.length)
                                    found.push({ name: n.name, line: e.line });
                            } }, stat(y) { if (y.k === "if")
                                for (const p of y.parts)
                                    if (p.test && asks(p.test, v))
                                        cares = true; } });
                });
        },
        expr(e) {
            if (e.k === "one" && e.op === "#" || e.k === "index" && END.test(e.key ?? "") || e.k === "name" && END.test(e.name))
                cares = true;
            if (e.k === "two" && ["and", "or"].includes(e.op) && [e.a, e.b].some((x) => next(x) || x.k === "name" && x.ref?.init && next(x.ref.init)))
                cares = true;
            if (e.k === "index" && !found.length) {
                const n = next(e.of);
                if (n)
                    found.push({ name: n.name, line: e.line });
            }
            if (e.k === "two" && ["<", ">", "<=", ">=", "+", "-"].includes(e.op) && !found.length) {
                const n = list(bare(e.a)) ?? list(bare(e.b));
                if (n)
                    found.push(n);
            }
            if (e.k === "two" && ["and", "or"].includes(e.op) && (list(bare(e.a)) || list(bare(e.b))))
                cares = true;
        },
    });
    // if LEVELS[level + 1] then
    visit(fn.body, { stat(x) { if (x.k === "if")
            for (const p of x.parts)
                if (p.test) {
                    const t = bare(p.test);
                    if (next(t) || t.k === "one" && next(t.a) || t.k === "two" && (next(t.a) || next(t.b)))
                        cares = true;
                } } });
    if (!cares && found[0])
        add({ kind: "past-the-last", ...found[0] });
}
/** The value itself is tested, not only one of its fields. */
function asks(e, v) {
    let yes = false;
    visit([{ k: "return", values: [e], line: e.line }], { expr(x) { if (x.k === "index" && bare(x.of).k === "name")
            return false; if (x.k === "name" && x.ref === v)
            yes = true; return; } });
    return yes;
}
/** label.Text = "Coins: " .. coins, and one line later coins += 1 */
function staleText(s, add) {
    const block = (body, loop) => {
        const shown = new Map();
        for (const x of body) {
            if (x.k === "block")
                block(x.body, loop);
            if (x.k === "loop")
                block(x.body, true);
            if (x.k === "if")
                for (const p of x.parts)
                    block(p.body, loop);
            if (x.k !== "assign" || x.to.length !== 1 || loop)
                continue;
            const t = bare(x.to[0]), p = place(t), v = x.values[0] && bare(x.values[0]);
            if (!v)
                continue;
            if (t.k === "index" && t.key === "Text") {
                const label = place(t.of);
                for (const [k, y] of shown)
                    if (y.label === label)
                        shown.delete(k);
                if (label)
                    visit([{ k: "return", values: [v], line: x.line }], { expr(e) { if (e.k === "fn")
                            return false; if (e.k === "name" || e.k === "index") {
                            const q = place(e);
                            if (q && !shown.has(q))
                                shown.set(q, { label, line: x.line });
                        } return; } });
                continue;
            }
            const flips = v.k === "one" && v.op === "not" && place(v.a) === p, was = p && shown.get(p);
            if (was && (moves(x) === "up" || moves(x) === "down" || flips) && !later(body, x, was.label))
                add({ kind: "text-too-early", name: /(\w+)(?:@[\d.]+)?\]?(?:\[Value\])?$/.exec(p)?.[1] ?? "the value", line: was.line, other: x.line });
        }
    };
    const later = (body, x, label) => { let yes = false; visit(body.slice(body.indexOf(x) + 1), { stat(y) { if (y.k === "assign" && y.to.some((t) => { const z = bare(t); return z.k === "index" && z.key === "Text" && place(z.of) === label; }))
            yes = true; }, expr(e) { if (e.k === "call" && !e.method && e.of.k === "name" && e.of.ref)
            yes = true; } }); return yes; };
    for (const f of s.fns)
        block(f.body, false);
}
/** if gold > price then gold -= price: whoever has exactly enough is refused */
function exactPrice(fn, add) {
    const spends = (body, what, price) => { let yes = false; visit(body, { stat(x) { if (x.k === "assign" && moves(x) === "down" && place(x.to[0]) === what) {
            const v = bare(x.values[0]), by = x.op === "-=" ? v : v.k === "two" ? bare(v.b) : v;
            if (place(by) === price)
                yes = true;
        } } }); return yes; };
    const block = (body) => body.forEach((x, i) => {
        if (x.k === "block" || x.k === "loop")
            block(x.body);
        if (x.k !== "if")
            return;
        for (const p of x.parts) {
            block(p.body);
            if (!p.test)
                continue;
            const leaves = p.body.at(-1)?.k === "return";
            visit([{ k: "return", values: [p.test], line: x.line }], { expr(e) {
                    if (e.k !== "two" || !["<", ">", "<=", ">="].includes(e.op))
                        return;
                    const [much, price] = e.op.startsWith(leaves ? "<" : ">") ? [e.a, e.b] : [e.b, e.a], a = place(much), b = place(price);
                    // Enough means >=. Leaving on <= or going on with > both refuse the exact amount.
                    const strict = leaves ? e.op === "<=" || e.op === ">=" : e.op === ">" || e.op === "<";
                    if (strict && a && b && a !== b && MONEY.test(a) && !/^-?\d/.test(b) && spends(leaves ? body.slice(i + 1) : p.body, a, b))
                        add({ kind: "exact-price", name: /(\w+)\]?(?:\[Value\])?$/.exec(b)?.[1] ?? "the price", line: e.line });
                } });
        }
    });
    block(fn.body);
}
/** if votes > most then best = map end, and most stays 0 */
function biggest(body, add) {
    for (let i = 0; i < body.length; i++) {
        const x = body[i];
        if (x.k === "block" || x.k === "loop")
            biggest(x.body, add);
        if (x.k === "if")
            for (const p of x.parts)
                biggest(p.body, add);
        if (x.k !== "loop")
            continue;
        const mine = new Set();
        for (const y of body.slice(0, i))
            if (y.k === "local")
                y.vars.forEach((v) => mine.add(v));
        visit(x.body, { stat(y) {
                if (y.k !== "if" || y.parts.length !== 1 || !y.parts[0].test)
                    return;
                const { test, body: then } = y.parts[0];
                const picks = then.some((z) => z.k === "assign" && z.to.some((t) => { const n = bare(t); return n.k === "name" && !!n.ref && mine.has(n.ref); }));
                if (picks)
                    visit([{ k: "return", values: [test], line: y.line }], { expr(e) {
                            if (e.k !== "two" || !["<", ">", "<=", ">="].includes(e.op))
                                return;
                            for (const z of [bare(e.a), bare(e.b)])
                                if (z.k === "name" && z.ref && mine.has(z.ref) && !z.ref.writes.length && z.ref.init && (!Number.isNaN(number(z.ref.init)) || /^-?math\[huge\]$/.test(place(bare(z.ref.init).k === "one" ? bare(z.ref.init).a : z.ref.init) ?? "")) && /most|max|min|best|top|high|low|record|near|clos|dist|short|big|less|least/i.test(z.name))
                                    add({ kind: "record-not-kept", name: z.name, line: e.line, other: z.ref.line });
                        } });
            } });
    }
}
/** A ScreenGui that a script puts into PlayerGui is gone after the first death, unless it's told to stay. */
function vanishes(s, fields, add) {
    if (fields.has("CharacterAdded") || fields.has("ResetOnSpawn") || s.loose.has("ResetOnSpawn"))
        return;
    let keyed = false;
    visit(s.body, { expr(e) { if (e.k === "table" && e.items.some((i) => i.key === "ResetOnSpawn"))
            keyed = true; } });
    if (keyed)
        return;
    for (const x of s.body)
        if (x.k === "local" && x.vars.length === 1 && x.values[0]) {
            const c = bare(x.values[0]);
            if (c.k === "call" && callee(c) === "Instance.new" && c.args[0]?.k === "text" && c.args[0].value === "ScreenGui")
                add({ kind: "gui-vanishes", name: x.vars[0].name, line: x.line });
        }
}
/** Every message makes a new object, and nothing counts, costs or waits. */
function madeByClient(h, add) {
    let made, placed = false, cares = false;
    const type = (e) => { const x = bare(e); return x.k === "call" ? /^(?:typeof|type)$/.test(callee(x) ?? "") : x.k === "text" || isConst(x, "nil"); };
    visit(h.fn.body, {
        stat(x) {
            if (x.k === "assign")
                x.to.forEach((t) => {
                    const y = bare(t);
                    if (y.k === "index" && y.key === "Parent")
                        placed = true;
                    // Money that goes down, a flag or a time for the player
                    if (moves(x) === "down" || y.k === "index" && y.by || y.k === "name" && y.ref && y.ref.fn !== h.fn.id)
                        cares = true;
                });
            if (x.k === "if")
                for (const p of x.parts)
                    if (p.test)
                        visit([{ k: "return", values: [p.test], line: x.line }], { expr(e) {
                                if (e.k === "two" && ["==", "~="].includes(e.op) && (type(e.a) || type(e.b)))
                                    return false;
                                if (e.k === "two" && !["and", "or"].includes(e.op) || e.k === "index" && e.by || e.k === "call" || e.k === "one" && e.op === "#")
                                    cares = true;
                                return;
                            } });
        },
        expr(e) {
            if (e.k !== "call")
                return;
            if (callee(e) === "Instance.new" && e.args[0]?.k === "text" && !/Value$|^(?:Folder|Sound|Attachment|BodyVelocity|LinearVelocity|Highlight)$/.test(e.args[0].value) || e.method === "Clone")
                made ??= e.line;
            if (e.method === "Destroy" || /AddItem|delay|Debris/.test(e.method ?? callee(e) ?? ""))
                cares = true;
            const own = root(e.of);
            if (!e.method && own?.ref && own.ref.fn === 0)
                cares = true;
        },
    });
    if (made && placed && !cares)
        add({ kind: "made-without-limit", name: "it", line: made });
}
/** What a loop that runs the whole game takes for granted about its players. */
function roundLoop(s, fields, add) {
    const walk = (body, inside) => {
        for (const x of body) {
            if (x.k === "block")
                walk(x.body, inside);
            if (x.k === "if")
                for (const p of x.parts)
                    walk(p.body, inside);
            if (x.k === "loop")
                walk(x.body, true);
            if (!inside)
                continue;
            // repeat task.wait() until #alive <= 1, with alive = Players:GetPlayers()
            if (x.k === "loop" && !fields.has("PlayerRemoving") && !fields.has("Parent"))
                for (const t of x.test)
                    visit([{ k: "return", values: [t], line: x.line }], { expr(e) {
                            const y = e.k === "one" && e.op === "#" ? bare(e.a) : undefined, init = y?.k === "name" && y.ref?.init ? bare(y.ref.init) : undefined;
                            if (y?.k === "name" && y.ref && !y.ref.writes.length && init?.k === "call" && init.method === "GetPlayers")
                                add({ kind: "leavers-stay", name: y.name, line: e.line, other: y.ref.line });
                        } });
        }
    };
    walk(s.body, false);
    const checked = new Set();
    visit(s.body, { stat(x) { if (x.k === "if")
            for (const p of x.parts)
                if (p.test)
                    visit([{ k: "return", values: [p.test], line: x.line }], { expr(e) { if (e.k === "index" && e.key === "Character")
                            checked.add("yes"); if (e.k === "name" && /^char/i.test(e.name))
                            checked.add("yes"); } }); }, expr(e) { if (e.k === "two" && ["and", "or"].includes(e.op) && [e.a, e.b].some((y) => bare(y).k === "index" && bare(y).key === "Character"))
            checked.add("yes"); } });
    if (checked.size)
        return;
    const top = (body, inside) => {
        for (const x of body) {
            const here = inside || x.k === "loop";
            if (here)
                visit(x.k === "loop" ? x.test.map((t) => ({ k: "return", values: [t], line: x.line })) : x.k === "if" || x.k === "block" ? [] : [x], { expr(e) {
                        if (e.k === "fn")
                            return false;
                        const c = e.k === "index" ? bare(e.of) : e.k === "call" && e.method && e.method !== "Wait" ? bare(e.of) : undefined;
                        if (c?.k === "index" && c.key === "Character" && !out) {
                            out = true;
                            add({ kind: "no-character", name: "Character", line: e.line });
                        }
                        return;
                    } });
            if (x.k === "block" || x.k === "loop")
                top(x.body, here);
            if (x.k === "if")
                for (const p of x.parts)
                    top(p.body, here);
        }
    };
    let out = false;
    top(s.body, false);
}
/** A new player starts with these fields, the save has the others, and one of them is missing in it. */
function templateNotSaved(s, add) {
    const tables = [], saved = [];
    let stores = 0;
    visit(s.body, { expr(e) {
            if (e.k === "table" && e.items.length > 2 && e.items.every((i) => i.key))
                tables.push(e);
            if (e.k !== "call")
                return;
            const f = e.args[0] && bare(e.args[0]), direct_ = e.method === "SetAsync" ? e.args[1] : !e.method && f?.k === "index" && f.key === "SetAsync" ? e.args[3] : undefined;
            if (e.method === "SetAsync" || e.method === "UpdateAsync" || f?.k === "index" && /^(?:SetAsync|UpdateAsync)$/.test(f.key ?? ""))
                stores++;
            const v = direct_ && bare(direct_), t = v?.k === "name" && v.ref?.init ? bare(v.ref.init) : v;
            if (t?.k === "table" && t.items.length > 1 && t.items.every((i) => i.key))
                saved.push(t);
        } });
    if (stores !== 1 || saved.length !== 1)
        return;
    const kept = saved[0], keys = new Set(kept.items.map((i) => i.key));
    // The saved table copies one player's data field by field.
    const from = new Set(kept.items.map((i) => { const v = bare(i.value); return v.k === "index" && v.key === i.key ? place(v.of) : null; }));
    if (from.size !== 1 || from.has(null))
        return;
    for (const t of tables) {
        if (t === kept || ![...keys].every((k) => t.items.some((i) => i.key === k)))
            continue;
        // Session values are often in the same table. A list or an amount of money is something earned.
        const lost = t.items.find((i) => !keys.has(i.key) && !/^_|temp|session|last|busy|combo|cooldown|cache|conn|joined|loaded/i.test(i.key) && (bare(i.value).k === "table" || MONEY.test(i.key)));
        if (lost)
            add({ kind: "field-not-saved", name: lost.key, line: lost.value.line, other: kept.line });
    }
}
