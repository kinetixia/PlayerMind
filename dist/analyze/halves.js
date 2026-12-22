// Rules that need two halves: a limit that is checked must be set somewhere, and a payment that
// can be refused must have its answer read. Each half can live in its own file, so every file
// only writes down what it saw and joinHalves puts the project together.
import { visit } from "../luau/ast.js";
import { meant } from "./slips.js";
/** A list that the creator fills by hand can be empty. */
const LIST = /ban|block|black|white|allow|admin|ignore|skip|exclu|except|vip|tester|debug/i;
const COMPARE = new Set(["<", ">", "<=", ">="]);
const inner = (e) => e.k === "group" ? inner(e.of) : e;
const isWord = (e, v) => e.k === "value" && e.value === v;
const emptyTable = (e) => !!e && inner(e).k === "table" && inner(e).items.length === 0;
const zero = (e) => !!e && inner(e).k === "value" && /^(?:0|nil|-?0\.0)$/.test(inner(e).value);
const isRequire = (e) => { const x = e && inner(e); return x?.k === "call" && x.of.k === "name" && x.of.name === "require"; };
/** Config.Something: settings of a module or of this script, not what one player did. */
function isSetting(e, picked = false) {
    const x = inner(e);
    if (x.k === "index")
        return isSetting(x.of, picked || !!x.by);
    return x.k === "name" && !!x.ref?.init && (isRequire(x.ref.init) || (!picked && x.ref.fn === 0 && ["call", "table"].includes(inner(x.ref.init).k)));
}
function isClock(e) {
    if (e.k !== "call")
        return false;
    if (e.method)
        return e.method === "GetServerTimeNow";
    const f = e.of;
    if (f.k === "name")
        return !f.ref && (f.name === "tick" || f.name === "time");
    return f.k === "index" && f.of.k === "name" && !f.of.ref && f.of.name === "os" && (f.key === "time" || f.key === "clock");
}
/** local n = math.random(1, 100), then sum += chance and n <= sum */
function rolls(fn) {
    let hundred = false, grows = false, compares = false;
    const is = (e, v) => !!e && isWord(inner(e), v);
    visit(fn.body, {
        stat(x) { if (x.k === "assign" && (x.op === "+=" || x.op === "-="))
            grows = true; },
        expr(e) {
            if (e.k === "two" && COMPARE.has(e.op))
                compares = true;
            if (e.k === "call" && (e.method === "NextInteger" || !e.method && e.of.k === "index" && e.of.key === "random") && (is(e.args[0], "1") && is(e.args[1], "100") || e.args.length === 1 && is(e.args[0], "100")))
                hundred = true;
        },
    });
    return hundred && grows && compares;
}
/** The parts of a sum or a comparison. A local that is never changed stands for its value. */
function terms(e, depth = 0) {
    const x = inner(e);
    if (x.k === "two" && (COMPARE.has(x.op) || ["+", "-", "or"].includes(x.op)))
        return [...terms(x.a, depth), ...terms(x.b, depth)];
    if (x.k === "name" && x.ref?.init && !x.ref.writes.length && !x.ref.param && depth < 2)
        return [x, ...terms(x.ref.init, depth + 1)];
    return [x];
}
/** saved.LastGift or 0 */
const startsEmpty = (e) => { const x = e && inner(e); return x?.k === "two" && x.op === "or" && (zero(x.b) || emptyTable(x.b)); };
const either = (e) => { const x = inner(e); return x.k === "two" && x.op === "or" ? [...either(x.a), ...either(x.b)] : [x]; };
const field = (e) => { const x = inner(e); return x.k === "index" ? x.key : x.k === "name" ? x.name : undefined; };
const leaves = (body) => body.at(-1)?.k === "return";
/** return, return false or return "taken": nothing was worked out for the caller */
const stops = (body) => { const x = body.at(-1); return x?.k === "return" && x.values.every((v) => inner(v).k === "value"); };
/** `profile.Cash` is "Cash", `coins.Value` is "coins". */
function balance(e) {
    const x = inner(e);
    if (x.k !== "index" || !x.key)
        return x.k === "name" ? x.name : undefined;
    return x.key === "Value" ? balance(x.of) : x.key;
}
function some(e, is) {
    let found = false;
    visit([{ k: "return", values: [e], line: e.line }], { expr(x) { if (is(x))
            found = true; } });
    return found;
}
/** Copied from a loaded value: DailyAt = saved.DailyAt or 0. With a clock in it, it's a new time. */
const copies = (e, key) => some(e, (x) => x.k === "index" && x.key === key) && !some(e, (x) => isClock(x) || (x.k === "name" && !!x.ref?.init && isClock(inner(x.ref.init))));
/** Switches of Roblox objects. Roblox itself reads them. */
const PROPERTY = new Set("Active Anchored Archivable AutoButtonColor AutoRotate CanCollide CanQuery CanTouch CastShadow ClipsDescendants Disabled Draggable Enabled HoldDuration Locked Looped Massless Modal Neutral PlatformStand Playing ResetOnSpawn RequiresLineOfSight RichText Selectable Sit Success TextEditable TextScaled TextWrapped Visible".split(" "));
/** The function indexes this value, or uses it as an index, and never asks whether it is there. */
function needed(p, body) {
    if (p.writes.length)
        return false;
    const is = (e) => { const x = e && inner(e); return x?.k === "name" && x.ref === p; };
    let used = false, asked = false;
    const ask = (e) => { if (e && is(e))
        asked = true; };
    visit(body, {
        stat(x) {
            if (x.k === "if")
                for (const q of x.parts)
                    ask(q.test);
            if (x.k === "loop")
                x.test.forEach(ask);
        },
        expr(e) {
            if (e.k === "index" && (is(e.of) || is(e.by)))
                used = true;
            if (e.k === "call" && e.method && is(e.of))
                used = true;
            if (e.k === "two" && ["or", "and", "==", "~="].includes(e.op)) {
                ask(e.a);
                ask(e.b);
            }
            if (e.k === "one" && e.op === "not")
                ask(e.a);
            if (e.k === "if")
                e.parts.forEach(ask);
            if (e.k === "call" && e.of.k === "name" && /^(?:type|typeof|assert|tostring|select)$/.test(e.of.name))
                e.args.forEach(ask);
        },
    });
    return used && !asked;
}
export function readHalves(s, tokens) {
    if (!s)
        return { words: [...new Set(tokens.filter((t) => t.type === "name" || (t.type === "string" && t.value.length <= 64)).map((t) => t.value))].slice(0, 20_000) };
    const gates = [], local = [], payers = [];
    const set = new Set(), start = new Set(), quiet = new Set(), used = new Set();
    const calls = [];
    const compared = [];
    const names = [];
    const off = new Set(), on = new Map(), reads = new Set(), targets = new Set();
    const odds = [];
    const oddsOf = (name, e) => {
        const t = inner(e);
        if (t.k !== "table" || t.items.length < 2 || !t.items.every((i) => i.key && inner(i.value).k === "value"))
            return;
        const sum = t.items.reduce((n, i) => n + Number(inner(i.value).value), 0);
        if (Number.isFinite(sum))
            odds.push({ name, line: t.line, sum: Math.round(sum * 1000) / 1000 });
    };
    const sent = [], items = new Set();
    const once = [], into = [];
    const moduleOf = (e) => {
        const x = e && inner(e);
        if (!isRequire(x) || !x.args[0])
            return "";
        const from = inner(x.args[0]);
        return from.k === "index" ? from.key ?? "" : from.k === "call" && from.args[0]?.k === "text" ? from.args[0].value : from.k === "text" ? from.value.split("/").pop() : "";
    };
    /** Config.Ores[kind] or a local that stands for it: the module it belongs to */
    const settings = (e, depth = 0) => {
        const x = inner(e);
        if (x.k === "index")
            return settings(x.of, depth);
        if (x.k !== "name" || !x.ref?.init || x.ref.writes.length || depth > 3)
            return "";
        return moduleOf(x.ref.init) || (inner(x.ref.init).k === "index" ? settings(x.ref.init, depth + 1) : "");
    };
    const blank = [];
    const held = new Map();
    const gate = (kind, of, line) => {
        const x = inner(of);
        if (LIST.test(x.k === "index" ? x.key ?? "" : x.k === "name" ? x.name : "") || (x.k === "index" && isSetting(x.of)))
            return;
        if (x.k === "index" && x.key && !gates.some((g) => g.key === x.key && g.kind === kind))
            gates.push({ kind, key: x.key, line });
        if (x.k === "name" && x.ref && x.ref.fn === 0 && !x.ref.writes.length && emptyTable(x.ref.init) && !held.has(x.ref))
            held.set(x.ref, { kind, line });
    };
    const change = (to) => {
        // profile.Codes[name] = true changes Codes, profile.Stats.Wins += 1 changes Wins and Stats
        for (let x = inner(to);; x = inner(x.of)) {
            if (x.k === "index" && x.key)
                set.add(x.key);
            if (x.k === "name" && x.ref)
                used.add(x.ref);
            if (x.k !== "index")
                break;
        }
    };
    const test = (e, body) => {
        for (const x of either(e)) {
            const no = x.k === "one" && x.op === "not", y = no && x.k === "one" ? inner(x.a) : x;
            if (no === leaves(body))
                continue; // "not owned, so leave" guards something else
            const last = body.at(-1), at = y.k === "index" ? field(y.of) : undefined;
            if (at && last?.k === "return" && last.values.some((v) => some(v, (z) => z.k === "index" && field(z.of) === at)))
                continue; // a lookup
            if (y.k === "index" && y.by && inner(y.by).k !== "value")
                gate("once", y.of, y.line);
            if (y.k === "call" && !y.method && y.of.k === "index" && y.of.key === "find" && y.of.of.k === "name" && y.of.of.name === "table" && y.args[0])
                gate("once", y.args[0], y.line);
        }
    };
    const block = (body) => body.forEach((x, i) => {
        if (x.k === "call" && x.call.k === "call")
            calls.push({ of: x.call.of, ...(x.call.method ? { method: x.call.method } : {}), line: x.line, tail: i === body.length - 1 });
        if (x.k === "block" || x.k === "loop")
            block(x.body);
        if (x.k === "if")
            for (const p of x.parts)
                block(p.body);
    });
    block(s.body);
    for (const f of s.fns)
        block(f.body);
    visit(s.body, {
        stat(x) {
            if (x.k === "function")
                names.push({ fn: x.method ?? (x.name.k === "index" ? x.name.key ?? "" : x.name.k === "name" ? x.name.name : ""), body: x.fn.body, line: x.line, first: x.fn.params[0], colon: !!x.method });
            if (x.k === "local")
                x.vars.forEach((v, i) => { const e = x.values[i]; if (e?.k === "fn")
                    names.push({ fn: v.name, body: e.fn.body, line: x.line, first: e.fn.params[0] }); });
            if (x.k === "assign")
                x.to.forEach((to, i) => {
                    const v = x.values[i], t = inner(to);
                    const into_ = t.k === "index" ? settings(t.of) : "";
                    if (into_ && into.length < 200)
                        into.push({ module: into_, field: t.key ?? "", line: x.line });
                    if (v?.k === "fn" && t.k === "index" && t.key)
                        names.push({ fn: t.key, body: v.fn.body, line: x.line, first: v.fn.params[0] });
                    if (t.k === "index" && t.key && x.op === "=") {
                        targets.add(t);
                        if (v && isWord(inner(v), "true") && !on.has(t.key))
                            on.set(t.key, x.line);
                    }
                    // Setting it back to nothing, or copying a loaded value, isn't setting the limit.
                    const reset = x.op === "=" && (zero(v) || (!!v && isWord(inner(v), "false")) || (t.k === "index" && !!t.key && emptyTable(v)));
                    const copy = x.op === "=" && t.k === "index" && !!t.key && !!v && copies(v, t.key);
                    if (copy && t.k === "index" && t.key && startsEmpty(v))
                        start.add(t.key);
                    if (reset && t.k === "index" && t.key)
                        start.add(t.key);
                    if (!reset && !copy)
                        change(t);
                    for (let y = t; y.k === "index"; y = inner(y.of)) {
                        quiet.add(y);
                        quiet.add(inner(y.of));
                    }
                });
            if (x.k === "loop")
                for (const e of x.test)
                    quiet.add(inner(e));
            if (x.k === "if")
                for (const p of x.parts)
                    if (p.test) {
                        test(p.test, p.body);
                        // if not profile or profile.QuestDone then return end
                        if (stops(p.body))
                            for (const e of either(p.test))
                                if (e.k === "index" && e.key && !isSetting(e.of) && !LIST.test(e.key) && !PROPERTY.has(e.key) && !once.some((o) => o.key === e.key))
                                    once.push({ key: e.key, line: e.line });
                    }
        },
        expr(e) {
            if (e.k === "index" && e.key && !targets.has(e))
                reads.add(e.key);
            if (e.k === "table")
                for (const i of e.items)
                    if (i.key && /odds|chances?$|probab|rates$/i.test(i.key))
                        oddsOf(i.key, i.value);
            if (e.k === "call" && /^(?:FireServer|InvokeServer)$/.test(e.method ?? ""))
                for (const a of e.args)
                    if (a.k === "text" && !a.mixed && /^\w{5,40}$/.test(a.value) && sent.length < 200)
                        sent.push({ text: a.value, line: a.line });
            if (e.k === "table")
                for (const i of e.items)
                    if (inner(i.value).k === "table") {
                        const k = i.key ?? (i.by?.k === "text" ? i.by.value : "");
                        if (k && items.size < 5000)
                            items.add(k);
                    }
            if (e.k === "call" && !e.args.length)
                blank.push({ of: e.of, ...(e.method ? { method: e.method } : {}), line: e.line });
            if (e.k === "index")
                quiet.add(inner(e.of));
            if (e.k === "one" && e.op === "#")
                quiet.add(inner(e.a));
            if (e.k === "call" && !e.method && e.args[0]) {
                const f = e.of;
                if ((f.k === "name" && !f.ref && ["pairs", "ipairs", "next"].includes(f.name)) || (f.k === "index" && f.key === "find" && f.of.k === "name" && f.of.name === "table"))
                    quiet.add(inner(e.args[0]));
            }
            if (e.k === "table")
                for (const i of e.items)
                    if (i.key) {
                        if (isWord(inner(i.value), "false"))
                            off.add(i.key);
                        else if (zero(i.value) || emptyTable(i.value))
                            start.add(i.key);
                        else if (!copies(i.value, i.key))
                            set.add(i.key);
                        else if (startsEmpty(i.value))
                            start.add(i.key);
                    }
            if (e.k === "two" && COMPARE.has(e.op)) {
                const parts = terms(e);
                compared.push({ line: e.line, names: parts.flatMap((p) => balance(p) ?? []) });
                if (parts.some(isClock))
                    for (const p of parts) {
                        if (p.k === "index" && p.key) {
                            gate("time", p, p.line);
                            if (parts.some(zero))
                                start.add(p.key);
                        }
                        else if (p.k === "index" && p.by)
                            gate("time", p.of, p.line);
                    }
            }
            // Passed on, returned or renamed: whoever gets it can change it.
            if (e.k === "index" && e.key && e.key !== "Value" && !quiet.has(e))
                set.add("*" + e.key);
            if (e.k === "name" && e.ref && !quiet.has(e))
                used.add(e.ref);
        },
    });
    for (const [v, g] of held)
        if (!used.has(v))
            local.push({ ...g, key: v.name });
    for (const f of names) {
        if (!f.fn)
            continue;
        let guard = [], hit, yes = false;
        for (const x of f.body) {
            if (x.k === "if")
                for (const p of x.parts) {
                    const last = p.body.at(-1);
                    if (p.test && last?.k === "return" && last.values[0] && isWord(inner(last.values[0]), "false"))
                        visit([{ k: "return", values: [p.test], line: x.line }], { expr(e) { if (e.k === "two" && COMPARE.has(e.op))
                                guard = [...guard, ...terms(e).flatMap((t) => balance(t) ?? [])]; } });
                }
            if (x.k === "assign" && x.to[0] && inner(x.to[0]).k === "index") {
                const b = balance(x.to[0]), v = x.values[0] && inner(x.values[0]);
                if (b && guard.includes(b) && (x.op === "-=" || (x.op === "=" && v?.k === "two" && v.op === "-" && balance(v.a) === b)))
                    hit ??= { balance: b, line: x.line };
            }
            if (x.k === "return" && x.values[0] && isWord(inner(x.values[0]), "true"))
                yes = true;
        }
        if (hit && yes)
            payers.push({ fn: f.fn, balance: hit.balance, line: f.line });
    }
    const tops = s.body.flatMap((x) => x.k === "function" || (x.k === "local" && x.values.some((v) => v.k === "fn")) ? [x.line] : []);
    const bare = [];
    const home = (c) => {
        const fn = c.method ?? (c.of.k === "index" ? c.of.key : c.of.k === "name" ? c.of.name : undefined);
        const owner = c.method ? inner(c.of) : c.of.k === "index" ? inner(c.of.of) : undefined;
        if (!fn || (owner && owner.k !== "name") || (!owner && c.of.k === "name" && !c.of.ref))
            return undefined;
        let module = "";
        const init = owner?.k === "name" ? owner.ref?.init : undefined;
        if (init) {
            const x = inner(init);
            // local profile = Profile.of(player), then profile:Pay(price)
            if (c.method && owner?.k === "name" && !owner.ref.writes.length && x.k === "call" && x.of.k === "index" && x.of.of.k === "name") {
                const from = moduleOf(x.of.of.ref?.init);
                return from ? { fn, module: from } : undefined;
            }
            if (isRequire(x) && x.args[0]) {
                const from = inner(x.args[0]);
                module = from.k === "index" ? from.key ?? "" : from.k === "call" && from.args[0]?.k === "text" ? from.args[0].value : from.k === "text" ? from.value.split("/").pop() : "";
                if (!module)
                    return undefined;
            }
            else if (x.k !== "table")
                return undefined;
        }
        else if (owner)
            return undefined;
        return { fn, module };
    };
    for (const c of calls) {
        const to = c.tail ? undefined : home(c);
        if (!to)
            continue;
        const from = tops.filter((l) => l <= c.line).pop() ?? 0;
        if (bare.length < 500)
            bare.push({ ...to, line: c.line, checked: [...new Set(compared.filter((x) => x.line >= from && x.line <= c.line).flatMap((x) => x.names))] });
    }
    const empty = [], needs = [];
    // Packed code uses one short name for many things.
    let packed = false;
    for (let i = 0, line = -1, n = 0; i < tokens.length && !packed; i++) {
        if (tokens[i].line !== line) {
            line = tokens[i].line;
            n = 0;
        }
        packed = ++n >= 500;
    }
    if (!packed)
        for (const c of blank) {
            const to = home(c);
            if (to && empty.length < 500)
                empty.push({ ...to, line: c.line, ...(c.method ? { colon: true } : {}), ...(c.of.k === "name" && c.of.ref && !c.method ? { def: c.of.ref.line } : {}) });
        }
    for (const f of names)
        if (f.fn && f.first && f.first.name !== "self" && names.filter((x) => x.fn === f.fn).length === 1 && needed(f.first, f.body))
            needs.push({ fn: f.fn, param: f.first.name, line: f.line, ...(f.colon ? { colon: true } : {}) });
    const flags = [...on].filter(([k]) => off.has(k) && !PROPERTY.has(k)).map(([key, line]) => ({ key, line }));
    const out = {};
    if (flags.length)
        out.flags = flags;
    if (once.length)
        out.once = once;
    if (odds.length)
        out.odds = odds;
    if (s.fns.some(rolls))
        out.roll = true;
    if (sent.length)
        out.sent = sent;
    if (items.size)
        out.items = [...items];
    if (off.size)
        out.off = [...off];
    if (into.length)
        out.into = into;
    if (!s.fns.length && s.body.at(-1)?.k === "return" && tokens.some((t) => t.type === "number" || t.type === "string"))
        out.data = true;
    if (reads.size)
        out.reads = [...reads];
    if (needs.length)
        out.needs = needs;
    if (empty.length)
        out.empty = empty;
    if (gates.length)
        out.gates = gates;
    if (set.size)
        out.set = [...set];
    if (start.size)
        out.start = [...start];
    if (local.length)
        out.local = local;
    if (payers.length)
        out.payers = payers;
    if (bare.length)
        out.bare = bare;
    return Object.keys(out).length ? out : undefined;
}
const moduleName = (file) => {
    const parts = file.replace(/\.(?:server|client)?\.?luau?$/i, "").split("/");
    return parts.at(-1) === "init" ? parts.at(-2) ?? "" : parts.at(-1);
};
export function joinHalves(files) {
    const changed = new Set(), shared = new Set(), start = new Set(), words = new Set();
    for (const f of files) {
        for (const k of f.halves?.set ?? [])
            if (k.startsWith("*"))
                shared.add(k.slice(1));
            else
                changed.add(k);
        for (const k of f.halves?.start ?? [])
            start.add(k);
        // "DailyAt" as text can be a path that a data library sets
        for (const text of [...f.strings ?? [], ...f.halves?.words ?? []])
            for (const w of text.match(/\w+/g) ?? [])
                words.add(w);
    }
    const reads = new Set(files.flatMap((f) => f.halves?.reads ?? []));
    const rolled = files.some((f) => f.halves?.roll);
    const off = new Set(files.flatMap((f) => f.halves?.off ?? []));
    const homeOf = (path, module) => {
        const homes = files.filter((x) => module ? moduleName(x.path) === module : x.path === path);
        return homes.length === 1 ? homes[0] : undefined;
    };
    const out = [];
    const items = new Set(files.flatMap((f) => f.halves?.items ?? []));
    for (const f of files) {
        // Far from 100 they are weights, and the roll belongs to another table.
        if (rolled)
            for (const x of f.halves?.odds ?? [])
                if (x.sum !== 100 && Math.abs(x.sum - 100) > 0.05 && x.sum >= 80 && x.sum <= 125)
                    out.push({ file: f.path, line: x.line, kind: "odds", name: x.name, param: String(x.sum) });
        // "Diver" is sent, only "Driver" exists, and nobody else knows the word
        for (const x of f.halves?.sent ?? []) {
            if (items.has(x.text) || reads.has(x.text) || files.some((y) => y !== f && [...y.strings ?? [], ...y.halves?.words ?? []].includes(x.text)))
                continue;
            const hint = meant(x.text, items);
            if (hint)
                out.push({ file: f.path, line: x.line, kind: "sent", name: x.text, param: hint });
        }
        for (const g of f.halves?.flags ?? [])
            if (!reads.has(g.key) && !words.has(g.key))
                out.push({ file: f.path, line: g.line, kind: "flag", name: g.key });
        for (const g of f.halves?.once ?? [])
            if (off.has(g.key) && !changed.has(g.key) && !words.has(g.key))
                out.push({ file: f.path, line: g.line, kind: "done", name: g.key });
        for (const w of f.halves?.into ?? []) {
            const h = homeOf(f.path, w.module);
            if (h?.halves?.data && !out.some((x) => x.kind === "settings" && x.file === f.path))
                out.push({ file: f.path, line: w.line, kind: "settings", name: w.field, param: w.module, other: { file: h.path, line: 1 } });
        }
        for (const c of f.halves?.empty ?? []) {
            const h = homeOf(f.path, c.module), n = h?.halves?.needs?.find((x) => x.fn === c.fn && !!x.colon === !!c.colon);
            if (h && n && (!c.def || c.def === n.line))
                out.push({ file: f.path, line: c.line, kind: "argument", name: c.fn, param: n.param, other: { file: h.path, line: n.line } });
        }
        for (const g of f.halves?.gates ?? []) {
            // A setting, such as the start of an event, never changes either. State begins at 0 or empty.
            if (changed.has(g.key) || words.has(g.key) || !start.has(g.key) || (g.kind === "once" && shared.has(g.key)))
                continue;
            out.push({ file: f.path, line: g.line, kind: g.kind, name: g.key });
        }
        for (const g of f.halves?.local ?? [])
            out.push({ file: f.path, line: g.line, kind: g.kind, name: g.key });
        for (const b of f.halves?.bare ?? []) {
            const h = homeOf(f.path, b.module), p = h?.halves?.payers?.find((x) => x.fn === b.fn);
            if (h && p && !b.checked.includes(p.balance))
                out.push({ file: f.path, line: b.line, kind: "refusal", name: b.fn, other: { file: h.path, line: p.line } });
        }
    }
    return out;
}
