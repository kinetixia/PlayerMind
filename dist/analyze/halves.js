// Rules that need two halves: a limit that is checked must be set somewhere, and a payment that
// can be refused must have its answer read. Each half can live in its own file, so every file
// only writes down what it saw and joinHalves puts the project together.
import { visit } from "../luau/ast.js";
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
export function readHalves(s, tokens) {
    if (!s)
        return { words: [...new Set(tokens.filter((t) => t.type === "name" || (t.type === "string" && t.value.length <= 64)).map((t) => t.value))].slice(0, 20_000) };
    const gates = [], local = [], payers = [];
    const set = new Set(), start = new Set(), quiet = new Set(), used = new Set();
    const calls = [];
    const compared = [];
    const names = [];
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
                names.push({ fn: x.method ?? (x.name.k === "index" ? x.name.key ?? "" : x.name.k === "name" ? x.name.name : ""), body: x.fn.body, line: x.line });
            if (x.k === "local")
                x.vars.forEach((v, i) => { const e = x.values[i]; if (e?.k === "fn")
                    names.push({ fn: v.name, body: e.fn.body, line: x.line }); });
            if (x.k === "assign")
                x.to.forEach((to, i) => {
                    const v = x.values[i], t = inner(to);
                    if (v?.k === "fn" && t.k === "index" && t.key)
                        names.push({ fn: t.key, body: v.fn.body, line: x.line });
                    // Setting it back to nothing, or copying a loaded value, isn't setting the limit.
                    const reset = x.op === "=" && (zero(v) || (t.k === "index" && !!t.key && emptyTable(v)));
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
                    if (p.test)
                        test(p.test, p.body);
        },
        expr(e) {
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
                        if (zero(i.value) || emptyTable(i.value))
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
    for (const c of calls) {
        if (c.tail)
            continue;
        const fn = c.method ?? (c.of.k === "index" ? c.of.key : c.of.k === "name" ? c.of.name : undefined);
        const owner = c.method ? inner(c.of) : c.of.k === "index" ? inner(c.of.of) : undefined;
        if (!fn || (owner && owner.k !== "name") || (!owner && c.of.k === "name" && !c.of.ref))
            continue;
        let module = "";
        const init = owner?.k === "name" ? owner.ref?.init : undefined;
        if (init) {
            const x = inner(init);
            if (isRequire(x) && x.args[0]) {
                const from = inner(x.args[0]);
                module = from.k === "index" ? from.key ?? "" : from.k === "call" && from.args[0]?.k === "text" ? from.args[0].value : from.k === "text" ? from.value.split("/").pop() : "";
                if (!module)
                    continue;
            }
            else if (x.k !== "table")
                continue;
        }
        else if (owner)
            continue;
        const from = tops.filter((l) => l <= c.line).pop() ?? 0;
        if (bare.length < 500)
            bare.push({ fn, module, line: c.line, checked: [...new Set(compared.filter((x) => x.line >= from && x.line <= c.line).flatMap((x) => x.names))] });
    }
    const out = {};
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
    const out = [];
    for (const f of files) {
        for (const g of f.halves?.gates ?? []) {
            // A setting, such as the start of an event, never changes either. State begins at 0 or empty.
            if (changed.has(g.key) || words.has(g.key) || !start.has(g.key) || (g.kind === "once" && shared.has(g.key)))
                continue;
            out.push({ file: f.path, line: g.line, kind: g.kind, name: g.key });
        }
        for (const g of f.halves?.local ?? [])
            out.push({ file: f.path, line: g.line, kind: g.kind, name: g.key });
        for (const b of f.halves?.bare ?? []) {
            const homes = files.filter((x) => b.module ? moduleName(x.path) === b.module : x.path === f.path);
            if (homes.length !== 1)
                continue;
            const p = homes[0].halves?.payers?.find((x) => x.fn === b.fn);
            if (p && !b.checked.includes(p.balance))
                out.push({ file: f.path, line: b.line, kind: "refusal", name: b.fn, other: { file: homes[0].path, line: p.line } });
        }
    }
    return out;
}
