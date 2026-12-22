import { blockEnd } from "./fileAnalysis.js";
const PLAYER = /^_?(player|plr|client|sender|user)\w*$/i;
const CALLERS = new Set(["pcall", "xpcall", "spawn", "defer", "wrap"]);
const NOT_LISTENERS = new Set(["Connect", "ConnectParallel", "Once", "pcall", "xpcall", "spawn", "defer", "delay", "wrap", "create", "BindToClose", "UpdateAsync", "require", "print", "warn", "error", "assert", "insert", "sort", "format", "SetAttribute", "FireClient", "FireAllClients", "InvokeClient"]);
const op = (t, v) => t?.type === "op" && t.value === v;
const word = (t, v) => t?.type === "keyword" && t.value === v;
const name = (t) => t?.type === "name" ? t.value : undefined;
/** Start and end of every argument of the call whose bracket opens at `open`. */
export function callArgs(toks, open) {
    const out = [];
    let depth = 0, from = open + 1;
    for (let i = open; i < toks.length; i++) {
        const t = toks[i];
        if (word(t, "function"))
            i = blockEnd(toks, i);
        else if (op(t, "(") || op(t, "{") || op(t, "["))
            depth++;
        else if (op(t, ")") || op(t, "}") || op(t, "]")) {
            if (--depth > 0)
                continue;
            if (i > from)
                out.push([from, i]);
            return out;
        }
        else if (depth === 1 && (op(t, ",") || op(t, ";"))) {
            out.push([from, i]);
            from = i + 1;
        }
    }
    return [];
}
/** a.b.c or a:b that ends at `last`: its first index and text. */
function pathBack(toks, last) {
    if (!name(toks[last]))
        return undefined;
    let from = last;
    while ((op(toks[from - 1], ".") || op(toks[from - 1], ":")) && name(toks[from - 2]))
        from -= 2;
    if (op(toks[from - 1], ".") || op(toks[from - 1], ":"))
        return undefined;
    return { from, text: toks.slice(from, last + 1).map((t) => t.value === ":" ? "." : t.value).join("") };
}
const split = (path) => { const i = path.lastIndexOf("."); return i < 0 ? { fn: path } : { fn: path.slice(i + 1), qual: path.slice(0, i) }; };
function functions(toks) {
    const out = [];
    for (let i = 0; i < toks.length && out.length < 5000; i++) {
        if (!word(toks[i], "function"))
            continue;
        let k = i + 1, path = "";
        while (name(toks[k])) {
            path += toks[k].value;
            k++;
            if (op(toks[k], ".") || op(toks[k], ":")) {
                path += ".";
                k++;
            }
        }
        if (!op(toks[k], "("))
            continue;
        if (!path && op(toks[i - 1], "="))
            path = pathBack(toks, i - 2)?.text ?? (toks[i - 3]?.type === "string" && op(toks[i - 2], "]") && op(toks[i - 4], "[") ? `${pathBack(toks, i - 5)?.text ?? ""}.${toks[i - 3].value}` : "");
        const params = [];
        let depth = 0;
        for (; k < toks.length; k++) {
            const t = toks[k];
            if (op(t, "(") || op(t, "{") || op(t, "[") || op(t, "<"))
                depth++;
            else if ((op(t, ")") || op(t, "}") || op(t, "]") || op(t, ">")) && --depth === 0)
                break;
            else if (depth === 1 && (name(t) || op(t, "...")) && (op(toks[k - 1], "(") || op(toks[k - 1], ",")))
                params.push(t.value);
        }
        out.push({ at: i, end: blockEnd(toks, i), params, body: k + 1, ...(path && !path.startsWith(".") ? split(path) : {}) });
    }
    return out;
}
/** Everything in one file that has to do with shared handlers, or nothing. */
export function readShared(toks, analyze) {
    const fns = functions(toks);
    const named = (path) => { const { fn, qual } = split(path); return fns.find((f) => f.fn === fn && f.qual === qual); };
    const listeners = [], dispatches = [];
    const add = (l) => { if (!listeners.some((x) => x.fn === l.fn && x.qual === l.qual && x.arg === l.arg))
        listeners.push(l); };
    const listener = (f, arg, line, remote, before, more = {}) => {
        if (!f.fn)
            return;
        // The parameter that picks the remote or the entry, for example Remotes[name] or remote.OnServerEvent
        const inside = toks.slice(f.body, f.end);
        const key = f.params.findIndex((p, i) => i !== arg && inside.some((t, k) => name(t) === p && (op(inside[k - 1], "[") || op(inside[k - 1], "(") || op(inside[k + 1], "."))));
        add({ fn: f.fn, ...(f.qual ? { qual: f.qual } : {}), line, remote, arg, name: Math.max(0, key), ...before, ...more });
    };
    /** The table a loop walks: for name, fn in Handlers do / in pairs(Handlers) do */
    const looped = (variable, at) => {
        for (let i = at; i > Math.max(0, at - 400); i--) {
            if (!word(toks[i], "for"))
                continue;
            let k = i + 1;
            const vars = [];
            while (name(toks[k])) {
                vars.push(toks[k].value);
                k++;
                if (op(toks[k], ","))
                    k++;
            }
            if (!word(toks[k], "in") || vars[1] !== variable)
                continue;
            k++;
            if (/^i?pairs$/.test(name(toks[k]) ?? "") && op(toks[k + 1], "("))
                k += 2;
            let end = k;
            while (name(toks[end]) && op(toks[end + 1], "."))
                end += 2;
            return name(toks[end]) ? toks.slice(k, end + 1).map((t) => t.value).join("") : undefined;
        }
        return undefined;
    };
    const reach = (fn, at, line, remote, before) => {
        for (const f of fns.filter((f) => f.at < at && f.end > at))
            if (f.params.includes(fn))
                listener(f, f.params.indexOf(fn), line, remote, before);
        const table = looped(fn, at);
        if (!table)
            return;
        const owner = fns.find((f) => f.at < at && f.end > at && f.params.includes(table));
        if (owner)
            listener(owner, owner.params.indexOf(table), line, remote, before, { table: true });
        else
            dispatches.push({ table, remote: "", line, ...before });
    };
    for (let i = 0; i < toks.length; i++) {
        const event = name(toks[i]);
        if (event !== "OnServerEvent" && event !== "OnServerInvoke" || !op(toks[i - 1], "."))
            continue;
        let j = i + 1;
        if (op(toks[j], ":") && /^(Connect|Once|ConnectParallel)$/.test(name(toks[j + 1]) ?? "") && op(toks[j + 2], "("))
            j += 3;
        else if (op(toks[j], "="))
            j++;
        else
            continue;
        const line = toks[i].line, before = toks[i - 2];
        const remote = before?.type === "name" ? before.value : (op(before, ")") || op(before, "]")) && toks[i - 3]?.type === "string" ? toks[i - 3].value : "remote";
        let inner = fns.find((f) => f.at === j);
        if (!inner && name(toks[j])) {
            let k = j;
            while (op(toks[k + 1], ".") && name(toks[k + 2]))
                k += 2;
            if (op(toks[k + 1], "(")) {
                // Connect(limited(callback)): the function in between is a wrapper of its own
                const [first] = callArgs(toks, k + 1).filter(([a, b]) => b === a + 1 && name(toks[a]));
                if (first)
                    reach(toks[first[0]].value, j, line, remote, { cooldown: true, checks: true });
                continue;
            }
            if (k === j)
                reach(toks[j].value, j, line, remote, {});
            inner = named(toks.slice(j, k + 1).map((t) => t.value).join(""));
        }
        if (!inner)
            continue;
        const player = inner.params[0];
        if (!player)
            continue;
        const all = player === "...";
        const facts = analyze(inner.at, remote);
        /** local h = Handlers[action] */
        const picked = new Map();
        const calls = [];
        /** local h = Handlers[action], also behind a condition: local h = if known then Handlers[action] else nil */
        const into = (at) => {
            for (let i = at - 1; i > at - 40 && i > inner.body; i--) {
                if (op(toks[i], "="))
                    return name(toks[i - 1]) && word(toks[i - 2], "local") && (i === at - 1 || word(toks[i + 1], "if") || word(toks[at - 1], "and")) ? toks[i - 1].value : undefined;
                if (op(toks[i], ";") || op(toks[i], "{") || toks[i].type === "keyword" && !["if", "then", "else", "elseif", "and", "or", "not", "nil", "true", "false"].includes(toks[i].value))
                    return undefined;
            }
            return undefined;
        };
        for (let k = inner.body; k < inner.end; k++) {
            if (op(toks[k], "[") && name(toks[k - 1])) {
                const path = pathBack(toks, k - 1);
                let close = k + 1;
                while (close < inner.end && !op(toks[close], "]"))
                    close++;
                if (!path || toks[k + 1]?.type === "string" || toks[k + 1]?.type === "number")
                    continue;
                const row = { table: path.text, ...(close === k + 2 && name(toks[k + 1]) ? { key: toks[k + 1].value } : {}) };
                const held = into(path.from);
                if (held)
                    picked.set(held, row);
                let c = close + 1;
                while (op(toks[c], ".") && name(toks[c + 1]))
                    c += 2;
                const field = c > close + 1 ? { field: toks[c - 1].value } : {};
                if (op(toks[c], "(") && passes(c + 1))
                    calls.push({ target: "", ...row, ...field });
                else if (CALLERS.has(name(toks[path.from - 2]) ?? "") && op(toks[path.from - 1], "(") && passesLater(path.from - 1))
                    calls.push({ target: "", ...row });
                continue;
            }
            if (!op(toks[k], "(") || !name(toks[k - 1]))
                continue;
            const callee = toks[k - 1].value;
            if (CALLERS.has(callee)) {
                const [fn] = callArgs(toks, k);
                if (!fn || !name(toks[fn[0]]))
                    continue;
                let last = fn[0];
                while (op(toks[last + 1], ".") && name(toks[last + 2]))
                    last += 2;
                if (last + 1 === fn[1] && passesLater(k))
                    calls.push({ target: toks[fn[0]].value, ...(last > fn[0] ? { field: toks[last].value } : {}) });
            }
            else if (passes(k + 1)) {
                const path = pathBack(toks, k - 1);
                if (path)
                    calls.push({ target: toks[path.from].value, ...(path.from < k - 1 ? { field: callee } : {}) });
            }
        }
        function passes(at) {
            return all ? op(toks[at], "...") && op(toks[at + 1], ")") : name(toks[at]) === player && (op(toks[at + 1], ",") || op(toks[at + 1], ")"));
        }
        function passesLater(open) { return callArgs(toks, open).slice(1).some(([a]) => passes(a)); }
        for (const c of calls) {
            const from = c.table ? { table: c.table, key: c.key } : picked.get(c.target);
            if (!from && (inner.params.includes(c.target) || c.target === player))
                continue;
            const own = new Set([player, from?.key, c.target, ...picked.keys()]);
            const body = toks.slice(inner.body, inner.end);
            const checks = body.some((t, k) => {
                const n = name(t);
                if (!n)
                    return false;
                if (/schema|validat|sanit/i.test(n))
                    return true;
                if (!/^(typeof|type)$/.test(n) && !/^(is[A-Z]|check|verify)\w*$/.test(n) || !op(body[k + 1], "("))
                    return false;
                return callArgs(body, k + 1).some(([a]) => op(body[a], "...") || !!name(body[a]) && !own.has(body[a].value));
            });
            const wrap = {
                ...(facts.hasCooldown || body.some((t) => /cooldown|rate|throttle|limit|debounce/i.test(name(t) ?? "")) ? { cooldown: true } : {}),
                ...(facts.permissionGate ? { gate: true } : {}), ...(checks ? { checks: true } : {}),
            };
            if (from)
                dispatches.push({ table: from.table, remote, line, ...(c.field ? { field: c.field } : {}), ...wrap });
            else
                reach(c.target, j, line, remote, wrap);
        }
    }
    // function Net.on(name, fn) handlers[name] = fn end
    for (const d of dispatches)
        for (const f of fns)
            if (f.fn && f.params.length)
                for (let k = f.body; k < f.end; k++) {
                    if (!op(toks[k], "]") || !op(toks[k + 1], "="))
                        continue;
                    let open = k;
                    while (open > f.body && !op(toks[open], "["))
                        open--;
                    if (pathBack(toks, open - 1)?.text !== d.table)
                        continue;
                    const value = op(toks[k + 2], "{") ? callArgs(toks, k + 2).flatMap(([a, b]) => { if (d.field && op(toks[a + 1], "=") && name(toks[a]) !== d.field)
                        return []; const last = name(toks[b - 1]); return last && (b === a + 1 || op(toks[b - 2], "=")) ? [last] : []; }) : name(toks[k + 2]) && !op(toks[k + 3], ".") && !op(toks[k + 3], "(") ? [toks[k + 2].value] : [];
                    for (const v of value)
                        if (f.params.includes(v)) {
                            const { table: _, field: _field, remote, line, ...before } = d;
                            add({ fn: f.fn, ...(f.qual ? { qual: f.qual } : {}), line, remote, arg: f.params.indexOf(v), name: Math.max(0, f.params.indexOf(name(toks[open + 1]) ?? "")), ...(remote ? { dispatch: true } : {}), ...before });
                        }
                }
    const tables = new Set(dispatches.map((d) => d.table));
    let budget = 200_000;
    const seen = new Map();
    const read = (f, as) => {
        const old = seen.get(f.at);
        if (old)
            return { ...old, remote: as };
        if ((budget -= f.end - f.at) < 0)
            return undefined;
        const h = analyze(f.at, as);
        seen.set(f.at, h);
        return h;
    };
    /** Functions in { Buy = function(player) end, Sell = sell, Use = { run = function(player) end } } */
    const entries = (open, qual, any) => callArgs(toks, open).flatMap(([a, b]) => {
        const quoted = op(toks[a], "[") && toks[a + 1]?.type === "string" && op(toks[a + 2], "]");
        const key = quoted ? toks[a + 1].value : name(toks[a]), eq = quoted ? a + 3 : a + 1;
        if (!key || !op(toks[eq], "="))
            return [];
        const inside = fns.filter((f) => f.at > eq && f.at < b);
        const f = b === eq + 2 ? named(toks[eq + 1].value) : op(toks[eq + 1], "{") ? inside.find((f) => PLAYER.test(f.params[0] ?? "")) : inside.find((f) => f.at === eq + 1);
        if (!f || !any && !PLAYER.test(f.params[0] ?? ""))
            return [];
        const handler = read(f, key);
        return handler ? [{ fn: key, qual, handler }] : [];
    });
    const handlers = [];
    for (const f of fns) {
        if (!f.fn || !f.qual || !tables.has(f.qual) && !PLAYER.test(f.params[0] ?? "") || handlers.length >= 1000)
            continue;
        const handler = read(f, f.fn);
        if (handler)
            handlers.push({ fn: f.fn, qual: f.qual, handler });
    }
    let returns;
    for (let i = 0; i < toks.length; i++) {
        if (op(toks[i], "{") && op(toks[i - 1], "=") && name(toks[i - 2]) && word(toks[i - 3], "local"))
            handlers.push(...entries(i, toks[i - 2].value, tables.has(toks[i - 2].value)));
        // Handlers.Buy = buy
        if (op(toks[i], "=") && name(toks[i + 1]) && !op(toks[i + 2], ".") && !op(toks[i + 2], "(") && !op(toks[i + 2], ":")) {
            const path = pathBack(toks, i - 1), to = path?.text.includes(".") && split(path.text), f = to && to.qual && tables.has(to.qual) && named(toks[i + 1].value);
            const handler = f && read(f, to.fn);
            if (handler)
                handlers.push({ fn: to.fn, qual: to.qual, handler });
        }
        if (word(toks[i], "return") && !fns.some((f) => f.at < i && f.end > i)) {
            if (op(toks[i + 1], "{")) {
                returns = "return";
                handlers.push(...entries(i + 1, "return", false));
            }
            else if (name(toks[i + 1]) && !op(toks[i + 2], ".") && !op(toks[i + 2], "("))
                returns = toks[i + 1].value;
        }
    }
    const registrations = [];
    for (let i = 0; i < toks.length && registrations.length < 500; i++) {
        const callee = name(toks[i]);
        if (!callee || !op(toks[i + 1], "(") || NOT_LISTENERS.has(callee))
            continue;
        const path = pathBack(toks, i);
        if (!path || word(toks[path.from - 1], "function"))
            continue;
        const args = callArgs(toks, i + 1);
        if (!args.length || args.length > 8)
            continue;
        const keys = args.map(([a, b]) => {
            if (word(toks[a], "function") || op(toks[a], "{"))
                return null;
            const last = toks[b - 1];
            if (last.type === "string" && b === a + 1)
                return last.value;
            if (op(last, ")") || op(last, "]"))
                return toks[b - 2]?.type === "string" ? toks[b - 2].value : null;
            return name(last) ?? null;
        });
        const literal = args.some(([a]) => toks[a].type === "string") || args.length > 1;
        const own = listeners.find((l) => l.fn === callee && (l.qual ?? "") === (split(path.text).qual ?? ""));
        const given = [];
        args.forEach(([a, b], arg) => {
            const inline = fns.find((f) => f.at === a);
            if (inline) {
                if (!inline.params.length || !own && !literal && !PLAYER.test(inline.params[0]))
                    return;
                const handler = read(inline, callee);
                if (handler)
                    given.push({ arg, handler });
            }
            else if (op(toks[a], "{")) {
                const list = entries(a, "", !!own);
                if (list.length)
                    given.push({ arg, entries: list });
            }
            else if (name(toks[a])) {
                const text = toks.slice(a, b).map((t) => t.value).join("");
                if (own)
                    given.push({ arg, open: true });
                if (!/^\w+(\.\w+)*$/.test(text))
                    return;
                // for name, fn in Handlers do Net.on(name, fn) end
                const walked = looped(text, i);
                if (walked) {
                    given.push({ arg, table: walked });
                    return;
                }
                const f = named(text);
                if (f && (own || PLAYER.test(f.params[0] ?? ""))) {
                    const handler = read(f, callee);
                    if (handler)
                        given.push({ arg, handler });
                }
                else if (text.includes(".")) {
                    const p = split(text);
                    given.push({ arg, ref: { fn: p.fn, qual: p.qual } });
                }
                else if (args.length === 1 || handlers.some((h) => h.qual === text))
                    given.push({ arg, table: text });
            }
        });
        if (own || given.some((g) => g.handler || g.entries) || given.length && toks[args[0][0]].type === "string" || given.some((g) => g.table && (args.length > 1 || handlers.some((h) => h.qual === g.table))))
            registrations.push({ ...split(path.text), line: toks[i].line, keys, given });
    }
    const out = {
        ...(listeners.length ? { listeners } : {}), ...(dispatches.length ? { dispatches } : {}), ...(registrations.length ? { registrations } : {}),
        ...(handlers.length ? { handlers } : {}), ...(returns ? { returns } : {}),
    };
    return listeners.length || dispatches.length || registrations.length || handlers.length ? out : undefined;
}
/**
 * Put the handlers behind shared functions into the files that contain them. Runs again on analyses
 * that come from the cache, so it first takes back what it added before.
 */
export function joinShared(analyses, requires) {
    const server = analyses.filter((a) => a.scriptType !== "client"), byPath = new Map(server.map((a) => [a.path, a]));
    for (const a of server) {
        a.facts.remoteHandlers = a.facts.remoteHandlers.filter((h) => !h.via);
        for (const h of a.facts.remoteHandlers)
            delete h.shared;
    }
    const alias = new Map();
    for (const r of requires)
        if (r.alias && r.status === "resolved" && r.resolvedTo) {
            const a = byPath.get(r.resolvedTo);
            if (a)
                alias.set(`${r.from}|${r.alias}`, a);
        }
    const base = (p) => { const parts = p.replace(/\.(server|client)?\.?luau?$/, "").split("/"); return parts.at(-1) === "init" ? parts.at(-2) : parts.at(-1); };
    const listeners = server.flatMap((a) => (a.facts.shared?.listeners ?? []).map((l) => ({ a, l })));
    const find = (a, r) => {
        const target = r.qual ? alias.get(`${a.path}|${r.qual}`) : undefined;
        if (target)
            return listeners.find((x) => x.a === target && x.l.fn === r.fn && x.l.qual);
        const here = listeners.find((x) => x.a === a && x.l.fn === r.fn && x.l.qual === r.qual);
        if (here || !r.qual)
            return here;
        const known = listeners.filter((x) => x.l.fn === r.fn && x.l.qual && (x.l.qual === r.qual || base(x.a.path) === r.qual));
        return known.length === 1 ? known[0] : undefined;
    };
    const tableOf = (a, table) => {
        const own = a.facts.shared?.handlers?.filter((h) => h.qual === table) ?? [];
        if (own.length)
            return { a, list: own };
        const target = alias.get(`${a.path}|${table}`), s = target?.facts.shared;
        const list = s?.handlers?.filter((h) => h.qual === s.returns) ?? [];
        return target && list.length ? { a: target, list } : undefined;
    };
    const taken = new Set();
    const put = (a, h, remote, via, w) => {
        const id = `${a.path}|${h.line}|${remote}`;
        if (taken.has(id))
            return;
        taken.add(id);
        const { forwards, ...rest } = h;
        a.facts.remoteHandlers.push({
            ...rest, remote, via, hasCooldown: h.hasCooldown || !!w.cooldown, ...(w.gate ? { permissionGate: true, checksPermission: true } : {}),
            // The shared function looked at the values first. How well is not known, so nothing is claimed about them.
            ...(w.checks ? { unvalidatedWrites: [], allChecked: false } : forwards ? { forwards } : {}),
        });
    };
    const used = new Set();
    for (const a of server) {
        for (const d of a.facts.shared?.dispatches ?? []) {
            const t = tableOf(a, d.table);
            for (const h of t?.list ?? [])
                put(t.a, h.handler, d.remote ? `${d.remote}("${h.fn}")` : h.fn, `${a.path}:${d.line}`, d);
            if (t)
                used.add(`${a.path}:${d.line}`);
        }
        for (const r of a.facts.shared?.registrations ?? []) {
            const hit = find(a, r);
            if (!hit)
                continue;
            const { l } = hit, g = r.given.find((x) => x.arg === l.arg && !x.open), via = `${hit.a.path}:${l.line}`;
            const called = (key) => l.dispatch ? `${l.remote}("${key}")` : key;
            used.add(via);
            if (l.table || g?.table) {
                const t = g?.table ? tableOf(a, g.table) : g?.entries ? { a, list: g.entries } : undefined;
                for (const h of t?.list ?? [])
                    put(t.a, h.handler, called(h.fn), via, l);
                if (t)
                    continue;
            }
            else if (g?.handler) {
                put(a, g.handler, called(r.keys[l.name] ?? r.fn), via, l);
                continue;
            }
            else if (g?.ref) {
                const t = tableOf(a, g.ref.qual), h = t?.list.find((x) => x.fn === g.ref.fn);
                if (h) {
                    put(t.a, h.handler, called(r.keys[l.name] ?? r.fn), via, l);
                    continue;
                }
            }
            if (!r.given.some((x) => x.arg === l.arg))
                continue;
            a.facts.remoteHandlers.push({ remote: called(r.keys[l.name] ?? r.fn), via, line: r.line, endLine: r.line, params: [], unvalidatedWrites: [], grantsReward: false, hasCooldown: false, validatesTypes: false, followed: false, allChecked: false });
        }
    }
    // The connection itself is only the way to the handlers now, unless it does more than pass requests on.
    for (const a of server)
        for (const h of a.facts.remoteHandlers)
            if (!h.via && h.followed === false && used.has(`${a.path}:${h.event}`))
                h.shared = true;
}
