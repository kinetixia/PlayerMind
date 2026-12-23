// Conditions that can't be true, look-ups that can't find anything, and lists that get a hole.
import { visit } from "../luau/ast.js";
import { bare, plain } from "./slips.js";
const number = (e) => { const x = bare(e), sign = x.k === "one" && x.op === "-" ? -1 : 1, v = sign < 0 ? bare(x.a) : x; return v.k === "value" && /^[\d.]/.test(v.value) && !Number.isNaN(Number(v.value)) ? sign * Number(v.value) : undefined; };
const FLIP = { "<": ">", ">": "<", "<=": ">=", ">=": "<=" };
/** x > 18, or 18 < x: always with the thing on the left. */
function bound(e) {
    const x = bare(e);
    if (x.k !== "two" || !(x.op in FLIP))
        return undefined;
    const right = number(x.b), left = number(x.a), a = plain(x.a), b = plain(x.b);
    return right !== undefined && a ? { of: a, op: x.op, n: right } : left !== undefined && b ? { of: b, op: FLIP[x.op], n: left } : undefined;
}
export function neverSlips(s) {
    const out = [], lists = new Set(), fixed = new Set();
    const text = (e, depth = 0) => {
        const x = e && bare(e);
        // local mine = placed[player]: both names mean one list.
        if (x?.k === "name" && x.ref?.init && !x.ref.writes.length && !x.ref.param && depth < 4) {
            const from = bare(x.ref.init);
            if (from.k === "index")
                return text(from, depth + 1);
        }
        if (x?.k === "index") {
            const of = text(x.of, depth), by = x.key ?? (x.by && plain(x.by));
            return of && by ? `${of}[${by}]` : null;
        }
        return x ? plain(x) : null;
    };
    const params = new Set(s.fns.flatMap((f) => f.params));
    visit(s.body, { expr(e) {
            if (e.k === "call" && !e.method && e.of.k === "index" && e.of.key === "insert" && e.of.of.k === "name" && e.of.of.name === "table" && !e.of.of.ref && e.args.length === 2) {
                const t = text(e.args[0]);
                if (t)
                    lists.add(t);
            }
        } });
    visit(s.body, {
        stat(x) {
            if (x.k !== "assign" || x.op !== "=")
                return;
            x.to.forEach((to, i) => {
                const t = bare(to), v = x.values[i] && bare(x.values[i]);
                if (t.k !== "index" || !t.by || v?.k !== "value" || v.value !== "nil")
                    return;
                const by = bare(t.by), of = text(t.of), init = by.k === "name" && by.ref?.init ? bare(by.ref.init) : undefined;
                const found = init?.k === "call" && init.of.k === "index" && init.of.key === "find" && init.of.of.k === "name" && init.of.of.name === "table";
                if (of && lists.has(of) && by.k === "name" && by.ref && (params.has(by.ref) && /^(?:i|idx|index|slot|pos|position|number|n|at|place|which)$/i.test(by.name) || found))
                    out.push({ kind: "list-hole", name: plain(t.of)?.slice(0, 60) ?? of.slice(0, 60), line: x.line, hint: by.name });
            });
        },
        expr(e) {
            if (e.k === "two" && (e.op === "and" || e.op === "or") && !fixed.has(e)) {
                const parts = [], op = e.op;
                const split = (x) => { const y = bare(x); if (y.k === "two" && y.op === op) {
                    fixed.add(y);
                    split(y.a);
                    split(y.b);
                }
                else
                    parts.push(y); };
                split(e);
                const limits = parts.map(bound).filter((x) => x !== undefined);
                for (const low of limits)
                    for (const high of limits) {
                        if (low.of !== high.of || !low.op.startsWith(">") || !high.op.startsWith("<"))
                            continue;
                        if (op === "and" ? low.n > high.n || low.n === high.n && !(low.op === ">=" && high.op === "<=") : low.n < high.n || low.n === high.n && (low.op === ">=" || high.op === "<="))
                            out.push({ kind: "fixed-range", name: low.of.replace(/\[(\w+)\]/g, ".$1").slice(0, 60), line: e.line, hint: `${op} ${low.op} ${low.n} ${high.op} ${high.n}` });
                    }
                // x ~= "a" or x ~= "b"
                if (op === "or") {
                    const not = parts.map((p) => p.k === "two" && p.op === "~=" ? { of: plain(p.a), v: bare(p.b) } : undefined).filter((p) => p?.of && (p.v.k === "text" && !p.v.mixed || p.v.k === "value"));
                    for (const a of not)
                        if (not.some((b) => b !== a && b.of === a.of && plain(b.v) !== plain(a.v))) {
                            out.push({ kind: "fixed-range", name: a.of.replace(/\[(\w+)\]/g, ".$1").slice(0, 60), line: e.line, hint: "or ~=" });
                            break;
                        }
                }
            }
            if (e.k === "index" && e.by) {
                // CODES[string.lower(code)] with keys like RELEASE
                let by = bare(e.by);
                if (by.k === "name" && by.ref?.init && !by.ref.param) {
                    const last = bare(by.ref.init);
                    if (!by.ref.writes.length)
                        by = last;
                }
                const how = by.k !== "call" ? undefined : by.method ?? (by.of.k === "index" && by.of.of.k === "name" && by.of.of.name === "string" && !by.of.of.ref ? by.of.key : undefined);
                const t = bare(e.of), table = t.k === "name" && t.ref && !t.ref.writes.length && t.ref.init ? bare(t.ref.init) : undefined;
                if ((how === "lower" || how === "upper") && t.k === "name" && table?.k === "table" && table.items.length) {
                    const keys = table.items.map((i) => i.key ?? (i.by && bare(i.by).k === "text" ? bare(i.by).value : undefined));
                    const same = (k) => (how === "lower" ? k.toLowerCase() : k.toUpperCase()) === k;
                    if (keys.every((k) => k !== undefined && !same(k)) && !filled(s, t.ref))
                        out.push({ kind: "key-case", name: t.name, line: e.line, hint: how, other: t.ref.line });
                }
            }
        },
    });
    return [...out, ...loopEnds(s), ...soldAtLoss(s)];
}
const forever = (x) => x.k === "loop" && x.test.length === 1 && (() => { const t = bare(x.test[0]); return t.k === "value" && t.value === "true" || t.k === "call" && ((t.of.k === "name" && t.of.name === "wait") || (t.of.k === "index" && t.of.key === "wait")); })();
/** `while true` over all players, and one of them ends it for everybody with a `return` after its turn. */
function loopEnds(s) {
    const out = [];
    const everybody = (e) => { const x = e && bare(e); return x?.k === "call" ? x.method === "GetPlayers" || x.of.k === "name" && ["pairs", "ipairs"].includes(x.of.name) && everybody(x.args[0]) : x?.k === "name" ? tables.has(x.name) : false; };
    const tables = new Set();
    // Tables with one entry per player.
    visit(s.body, { stat(x) { if (x.k === "assign")
            for (const to of x.to) {
                const t = bare(to);
                if (t.k === "index" && t.by) {
                    const by = bare(t.by), of = bare(t.of);
                    if (of.k === "name" && by.k === "name" && /^(?:player|plr)$/i.test(by.name))
                        tables.add(of.name);
                }
            } } });
    const inside = (body, people, line) => {
        body.forEach((x, i) => {
            if (x.k === "return" && !x.values.length && people && i > 0 && ["assign", "call"].includes(body[i - 1].k))
                out.push({ kind: "loop-ends", name: "", line: x.line, other: line });
            if (x.k === "block")
                inside(x.body, people, line);
            if (x.k === "loop")
                inside(x.body, people || x.test.some(everybody), line);
            if (x.k === "if")
                for (const p of x.parts)
                    inside(p.body, people, line);
        });
    };
    visit(s.body, { stat(x) { if (x.k === "loop" && forever(x))
            inside(x.body, false, x.line); } });
    return out;
}
/** A list of goods that all sell for more than they cost, or all for less, and one that doesn't. */
function soldAtLoss(s) {
    const out = [];
    visit(s.body, { expr(e) {
            if (e.k !== "table" || e.items.length < 3)
                return;
            const read = e.items.map((i) => {
                const v = bare(i.value);
                if (v.k !== "table")
                    return undefined;
                const get = (re) => { const f = v.items.filter((x) => x.key && re.test(x.key)); return f.length === 1 ? number(f[0].value) : undefined; };
                const buy = get(/^(?:price|cost|buy|seed|buyPrice|seedPrice|seedCost)$/i), sell = get(/^(?:sell|sellPrice|sellValue|sells|worth|refund)$/i), name = v.items.find((x) => /^(?:name|id)$/i.test(x.key ?? "")), text = name && bare(name.value);
                return buy !== undefined && sell !== undefined ? { name: i.key ?? (text?.k === "text" ? text.value : "an entry"), buy, sell, line: v.line } : undefined;
            });
            if (read.some((x) => !x))
                return;
            const loss = read.filter((x) => x.sell < x.buy), gain = read.filter((x) => x.sell > x.buy), odd = loss.length === 1 && gain.length === read.length - 1 ? loss[0] : gain.length === 1 && loss.length === read.length - 1 ? gain[0] : undefined;
            if (odd)
                out.push({ kind: "sold-at-loss", name: odd.name, line: odd.line, hint: `${odd.buy} ${odd.sell}` });
        } });
    return out;
}
/** Something is written into the table elsewhere, so its keys aren't all known. */
function filled(s, v) {
    let any = false;
    visit(s.body, { stat(x) { if (x.k === "assign")
            for (const to of x.to) {
                const t = bare(to);
                if (t.k === "index") {
                    const of = bare(t.of);
                    if (of.k === "name" && of.ref === v)
                        any = true;
                }
            } } });
    return any;
}
