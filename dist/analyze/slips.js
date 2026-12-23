// Coding slips that authors of public Roblox games had to fix later. Each check reads
// resolved scopes and only speaks when the code can't do what it says.
import { visit } from "../luau/ast.js";
import { CLASSES } from "../luau/classes.js";
import { neverSlips } from "./never.js";
const BUILTIN = new Set(`_G _VERSION assert buffer bit32 collectgarbage coroutine debug error gcinfo getfenv getmetatable ipairs loadstring math newproxy next os pairs pcall
print rawequal rawget rawlen rawset require select setfenv setmetatable string table task tonumber tostring type typeof unpack utf8 vector xpcall
delay Delay DebuggerManager elapsedTime ElapsedTime Enum game Game Instance LoadLibrary plugin PluginManager printidentity script settings shared spawn Spawn stats Stats
tick time UserSettings version Version wait Wait warn workspace Workspace ypcall self
Axes BrickColor CatalogSearchParams CFrame Color3 ColorSequence ColorSequenceKeypoint Content DateTime DockWidgetPluginGuiInfo Faces FloatCurveKey Font NumberRange NumberSequence
NumberSequenceKeypoint OverlapParams PathWaypoint PhysicalProperties Random Ray RaycastParams Rect Region3 Region3int16 RotationCurveKey Secret SharedTable TweenInfo UDim UDim2
Vector2 Vector2int16 Vector3 Vector3int16`.split(/\s+/));
const INJECTED = /^(?:getgenv|getrenv|getrawmetatable|hookfunction|hookmetamethod|syn|gethui|getcustomasset|writefile|readfile|isfile|cloneref|firesignal|identifyexecutor)$/;
/** Edit distance, given up above 2. */
export function near(a, b) {
    if (Math.abs(a.length - b.length) > 2)
        return false;
    let row = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
        const next = [i];
        for (let j = 1; j <= b.length; j++)
            next.push(Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)));
        if (Math.min(...next) > 2)
            return false;
        row = next;
    }
    return row[b.length] <= 2;
}
export function meant(word, options) {
    if (word.length < 5)
        return undefined;
    // Stylist and stylist, or widgets and widget, are usually two different things.
    const stem = (s) => s.toLowerCase().replace(/s$/, "");
    for (const o of options)
        if (o.length > 4 && stem(o) !== stem(word) && near(word, o))
            return o;
    return undefined;
}
/** Same text means same value: no calls, functions or tables. */
export function plain(e) {
    switch (e.k) {
        case "name": return e.name;
        case "text": return e.mixed ? null : JSON.stringify(e.value);
        case "value": return e.value;
        case "index": {
            const of = plain(e.of), by = e.key ?? (e.by && plain(e.by));
            return of && by ? `${of}[${by}]` : null;
        }
        case "group": return plain(e.of);
        case "one": {
            const a = plain(e.a);
            return a && `${e.op} ${a}`;
        }
        case "two": {
            const a = plain(e.a), b = plain(e.b);
            return a && b ? `(${a} ${e.op} ${b})` : null;
        }
        default: return null;
    }
}
export const bare = (e) => e.k === "group" ? bare(e.of) : e;
const root = (e) => e.k === "index" ? root(e.of) : e.k === "call" ? root(e.of) : e.k === "group" ? root(e.of) : e.k === "two" && e.op === "or" ? root(e.a) : e;
const STORE_CALL = /^(?:Get|Set|Update|Increment|Remove)Async$/, STORE_WRITE = /^(?:SetAsync|UpdateAsync)$/;
/** A field that is read from the save and isn't in the only table that is written back. */
function loadedNotSaved(s) {
    const reads = (e) => {
        const x = e && bare(e);
        if (x?.k !== "call")
            return false;
        if (x.method)
            return x.method === "GetAsync";
        if (x.of.k !== "name" || !/^x?pcall$/.test(x.of.name))
            return false;
        const f = x.args[0] && bare(x.args[0]);
        if (f?.k === "index")
            return f.key === "GetAsync";
        return f?.k === "fn" && f.fn.body.some((b) => b.k === "return" && reads(b.values[0]));
    };
    const saved = new Set(), tables = [], loads = new Map(), quiet = new Set();
    const old = new Set();
    let stores = 0, unclear = false;
    const table = (e) => {
        const x = e && bare(e), t = x?.k === "name" && x.ref?.init ? bare(x.ref.init) : x;
        if (t?.k === "table" && t.items.length && t.items.every((i) => i.key))
            tables.push(t);
        else
            unclear = true;
        if (x?.k === "name" && x.ref) {
            if (x.ref.writes.length)
                unclear = true;
            written.add(x.ref);
        }
    };
    const written = new Set();
    const result = (to, values) => {
        if (values.length !== 1 || !reads(values[0]))
            return;
        const x = bare(values[0]), v = to[x.k === "call" && x.method ? 0 : 1];
        if (v)
            saved.add(v);
    };
    visit(s.body, {
        stat(x) {
            if (x.k === "local")
                result(x.vars, x.values);
            if (x.k === "assign")
                result(x.to.map((t) => t.k === "name" ? t.ref : null), x.values);
        },
        expr(e) {
            const direct = e.k === "call" && e.method ? e.method : undefined;
            if (e.k === "call" && direct && STORE_WRITE.test(direct)) {
                stores++;
                if (direct === "SetAsync")
                    table(e.args[1]);
                else
                    unclear = true;
            }
            if (e.k === "index" && e.key === "UpdateAsync")
                unclear = true;
            if (e.k === "call" && !e.method && e.args[0]?.k === "index" && e.args[0].key === "SetAsync") {
                stores++;
                table(e.args[3]);
            }
        },
    });
    if (unclear || stores !== 1 || tables.length !== 1 || !saved.size)
        return undefined;
    visit(s.body, {
        // `saved = saved or {}` and `if saved then` keep it in sight. Handing it on doesn't.
        stat(x) {
            if (x.k === "assign")
                x.to.forEach((t, i) => {
                    const v = x.values[i] && bare(x.values[i]);
                    if (t.k === "index" && t.of.k === "name" && t.of.ref && written.has(t.of.ref))
                        unclear = true;
                    if (t.k === "name" && v?.k === "two" && v.op === "or" && bare(v.a).k === "name" && bare(v.a).ref === t.ref)
                        quiet.add(bare(v.a));
                    quiet.add(t);
                });
            if (x.k === "if")
                for (const p of x.parts)
                    if (p.test)
                        for (const y of [bare(p.test)]) {
                            quiet.add(y);
                            if (y.k === "one")
                                quiet.add(bare(y.a));
                        }
        },
        expr(e) {
            if (e.k === "two" && e.op === "and")
                quiet.add(bare(e.a));
            // saved.Coins or saved.Money: the second one is an old name
            if (e.k === "two" && e.op === "or")
                for (const x of [bare(e.b)])
                    if (x.k === "index" && x.key && bare(e.a).k !== "value")
                        old.add(x.key);
            if (e.k === "index") {
                const of = bare(e.of);
                if (of.k === "name" && of.ref && saved.has(of.ref) && e.key) {
                    quiet.add(of);
                    if (!loads.has(e.key))
                        loads.set(e.key, e.line);
                }
            }
            if (e.k === "name" && e.ref && saved.has(e.ref) && !quiet.has(e))
                unclear = true;
        },
    });
    for (const k of old)
        loads.delete(k);
    const kept = new Set(tables[0].items.map((i) => i.key));
    const missing = [...loads].find(([k]) => !kept.has(k));
    // One shared name at least: otherwise it's another table.
    return !unclear && missing && [...loads.keys()].some((k) => kept.has(k)) ? { kind: "loaded-not-saved", name: missing[0], line: missing[1], other: tables[0].line } : undefined;
}
/**
 * Entries that remember their owner, and a function that takes one out for whoever asks. It is quiet
 * as soon as the function, one that it calls, or its caller looks at the owner.
 */
function ownerUnchecked(s) {
    const owners = new Map(), named = new Map();
    const table = (e) => { const t = bare(e), of = t.k === "index" && t.by ? bare(t.of) : undefined; return of?.k === "name" && of.ref?.fn === 0 ? of.ref : undefined; };
    visit(s.body, { stat(x) {
            if (x.k === "function")
                named.set(x.fn, x.method ?? (x.name.k === "index" ? x.name.key ?? "" : x.name.k === "name" ? x.name.name : ""));
            if (x.k === "local")
                x.vars.forEach((v, i) => { const e = x.values[i]; if (e?.k === "fn")
                    named.set(e.fn, v.name); });
            if (x.k === "assign")
                x.to.forEach((to, i) => {
                    const v = x.values[i] && bare(x.values[i]), t = table(to);
                    if (v?.k === "fn" && to.k === "index" && to.key)
                        named.set(v.fn, to.key);
                    const own = t && v?.k === "table" ? v.items.find((y) => y.key && /^owner(?:id|userid)?$/i.test(y.key) && bare(y.value).k !== "value") : undefined;
                    if (t && own?.key)
                        owners.set(t, own.key);
                });
        } });
    if (!owners.size)
        return undefined;
    const facts = s.fns.map((fn) => {
        const reads = new Set(), calls = new Set(), taken = new Map(), looked = new Set(), targets = new Set();
        const who = fn.params.find((p) => /^(?:player|plr)$/i.test(p.name));
        let given = false;
        const isWho = (e) => { const x = e && bare(e); return !!who && x?.k === "name" && x.ref === who; };
        visit(fn.body, {
            stat(x) {
                if (x.k === "assign")
                    x.to.forEach((to, i) => {
                        const t = table(to), v = x.values[i] && bare(x.values[i]), by = bare(to).k === "index" ? bare(to).by : undefined;
                        targets.add(bare(to));
                        if (t && v?.k === "value" && v.value === "nil" && !isWho(by) && !taken.has(t))
                            taken.set(t, x.line);
                    });
            },
            expr(e) {
                if (e.k === "index" && e.key)
                    reads.add(e.key);
                if (e.k === "index" && !targets.has(e)) {
                    const t = table(e);
                    if (t)
                        looked.add(t);
                    if (isWho(e.by))
                        given = true;
                }
                if (e.k === "call") {
                    const f = e.method ?? (e.of.k === "index" ? e.of.key : e.of.k === "name" ? e.of.name : undefined);
                    if (f)
                        calls.add(f);
                    if (e.args.some(isWho))
                        given = true;
                }
            },
        });
        return { fn, name: named.get(fn) ?? "", reads, calls, taken, looked, player: !!who && given };
    });
    for (const [t, key] of owners) {
        const aware = facts.filter((f) => f.reads.has(key));
        if (!aware.length)
            continue;
        for (const f of facts) {
            const line = f.taken.get(t);
            if (!line || !f.player || !f.looked.has(t) || f.reads.has(key) || aware.some((a) => (a.name && f.calls.has(a.name)) || (f.name && a.calls.has(f.name))))
                continue;
            return { kind: "owner-unchecked", name: t.name, line, hint: key };
        }
    }
    return undefined;
}
const CLOCK = (e) => e.k === "call" && !e.method && (e.of.k === "name" ? !e.of.ref && (e.of.name === "tick" || e.of.name === "time") : e.of.k === "index" && e.of.of.k === "name" && e.of.of.name === "os" && ["clock", "time"].includes(e.of.key ?? ""));
export const isClock = (e) => { const x = e && bare(e); return !!x && (CLOCK(x) || (x.k === "name" && !!x.ref?.init && !x.ref.param && CLOCK(bare(x.ref.init)))); };
/** Functions for one player that use something there is only one of. */
function sharedByAll(s) {
    const out = [];
    for (const fn of s.fns) {
        if (!fn.params.some((p) => /^(?:player|plr)$/i.test(p.name)))
            continue;
        const alias = new Map(), compared = new Map();
        visit(fn.body, {
            stat(x) {
                if (x.k === "local")
                    x.vars.forEach((v, i) => {
                        const e = x.values[i] && bare(x.values[i]), t = e?.k === "name" ? e.ref : undefined, init = t?.init && bare(t.init);
                        // A cache starts empty. A template has its fields written down.
                        if (t && t.fn === 0 && !t.writes.length && init?.k === "table" && init.items.length > 1 && init.items.every((y) => y.key))
                            alias.set(v, { of: t, line: x.line });
                    });
                if (x.k === "assign")
                    x.to.forEach((to, i) => {
                        const t = bare(to), of = t.k === "index" ? root(t) : t;
                        if (t.k === "index" && of.k === "name" && of.ref && alias.has(of.ref)) {
                            const a = alias.get(of.ref);
                            out.push({ kind: "shared-template", name: a.of.name, line: a.line });
                        }
                        if (t.k === "name" && t.ref && compared.has(t.ref) && isClock(x.values[i]))
                            out.push({ kind: "shared-cooldown", name: t.name, line: compared.get(t.ref) });
                    });
                if (x.k === "if")
                    for (const p of x.parts)
                        if (p.test && p.body.at(-1)?.k === "return")
                            visit([{ k: "return", values: [p.test], line: x.line }], { expr(e) {
                                    if (e.k !== "two" || !["<", ">", "<=", ">="].includes(e.op))
                                        return;
                                    const names = [];
                                    let clock = false;
                                    visit([{ k: "return", values: [e], line: e.line }], { expr(y) { if (isClock(y))
                                            clock = true; if (y.k === "name" && y.ref && y.ref.fn === 0 && y.ref.init && bare(y.ref.init).k === "value")
                                            names.push(y.ref); } });
                                    if (clock)
                                        for (const v of names)
                                            compared.set(v, e.line);
                                } });
            },
        });
    }
    return out;
}
/** rock:Destroy() and, further down in the same block, rock.Parent */
function afterDestroy(s) {
    let found;
    const block = (body) => {
        const gone = new Map();
        for (const x of body) {
            if (gone.size && !found) {
                const targets = new Set();
                visit([x], {
                    stat(y) { if (y.k === "assign")
                        y.to.forEach((t) => targets.add(bare(t))); },
                    expr(e) { if (e.k === "index" && e.key === "Parent" && !targets.has(e)) {
                        const o = bare(e.of), at = o.k === "name" && o.ref ? gone.get(o.ref) : undefined;
                        if (at && !found)
                            found = { kind: "after-destroy", name: o.name, line: e.line, other: at };
                    } },
                });
                if (x.k === "assign")
                    for (const t of x.to) {
                        const y = bare(t);
                        if (y.k === "name" && y.ref)
                            gone.delete(y.ref);
                    }
                if (x.k === "if" || x.k === "loop")
                    gone.clear();
            }
            const c = x.k === "call" ? bare(x.call) : undefined, o = c?.k === "call" && c.method === "Destroy" ? bare(c.of) : undefined;
            if (o?.k === "name" && o.ref)
                gone.set(o.ref, x.line);
            if (x.k === "block" || x.k === "loop")
                block(x.body);
            if (x.k === "if")
                for (const p of x.parts)
                    block(p.body);
        }
    };
    block(s.body);
    for (const f of s.fns)
        block(f.body);
    return found;
}
export function findSlips(s, o) {
    const out = [];
    const functions = new Set();
    const windows = [];
    let fitted = false;
    let calls = 0, order, layout, sorted = false;
    const local = new Map();
    for (const v of s.variables)
        local.set(v.name, [...local.get(v.name) ?? [], v]);
    const add = (slip) => { if (!out.some((x) => x.kind === slip.kind && x.name === slip.name))
        out.push(slip); };
    const size = (e) => {
        const x = e && bare(e);
        if (x?.k !== "call" || x.method || x.of.k !== "index" || x.of.of.k !== "name" || x.of.of.name !== "UDim2")
            return;
        const n = x.args.map((a) => { const v = bare(a); return v.k === "value" ? Number(v.value) : NaN; });
        if (x.of.key === "fromOffset" && n.length === 2)
            windows.push({ x: n[0], y: n[1], line: x.line });
        if (x.of.key === "new" && n.length === 4 && n[0] === 0 && n[2] === 0)
            windows.push({ x: n[1], y: n[3], line: x.line });
    };
    visit(s.body, {
        stat(x) {
            if (x.k === "function" && x.name.k === "name")
                functions.add(x.name.name);
            if (x.k === "assign")
                x.to.forEach((e, i) => { if (e.k === "index" && e.key === "Size")
                    size(x.values[i]); });
            if (x.k === "assign")
                for (const e of x.to)
                    if (e.k === "index") {
                        if (e.key === "LayoutOrder")
                            order ??= e.line;
                        if (e.key === "SortOrder")
                            sorted = true;
                    }
        },
        expr(e) {
            if (e.k === "name" && (e.name === "getfenv" || e.name === "setfenv" || e.name === "loadstring"))
                calls++;
            if (e.k === "text" && /^(?:UIScale|UISizeConstraint|UIAspectRatioConstraint|BillboardGui|SurfaceGui)$/.test(e.value))
                fitted = true;
            if (e.k === "index" && /^(?:ViewportSize|AbsoluteSize|TouchEnabled)$/.test(e.key ?? ""))
                fitted = true;
            if (e.k === "table")
                for (const i of e.items)
                    if (i.key === "Size")
                        size(i.value);
            if (e.k === "table")
                for (const i of e.items) {
                    if (i.key === "LayoutOrder")
                        order ??= i.value.line;
                    if (i.key === "SortOrder")
                        sorted = true;
                }
            if (e.k === "call" && (!e.method || e.method === "Create"))
                for (const a of e.args)
                    if (a.k === "text" && /^UI(?:List|Grid)Layout$/.test(a.value))
                        layout ??= a.line;
            if (e.k === "two" && e.op === "or") {
                const left = bare(e.a);
                if (left.k === "two" && left.op === "..")
                    add({ kind: "dead-fallback", name: "..", line: e.line });
                if (left.k === "call" && !left.method && left.of.k === "name" && left.of.name === "tostring" && !left.of.ref)
                    add({ kind: "dead-fallback", name: "tostring", line: e.line });
            }
            if (e.k === "two" && (e.op === "==" || e.op === "~=") && e.a.k === "one" && e.a.op === "not") {
                const right = bare(e.b);
                if (right.k === "text" || (right.k === "value" && !["true", "false", "..."].includes(right.value)) || (right.k === "index" && root(right).name === "Enum"))
                    add({ kind: "fixed-comparison", name: e.op, line: e.line });
            }
            if (e.k === "two" && (e.op === "and" || e.op === "or")) {
                const parts = [], op = e.op;
                const split = (x) => { const y = bare(x); if (y.k === "two" && y.op === op) {
                    split(y.a);
                    split(y.b);
                }
                else
                    parts.push(y); };
                split(e);
                const seen = new Set();
                for (const p of parts) {
                    if (p.k !== "two" || !["==", "~=", "<", ">", "<=", ">="].includes(p.op))
                        continue;
                    const text = plain(p);
                    if (text && seen.has(text))
                        add({ kind: "same-check-twice", name: text.slice(0, 80), line: p.line });
                    if (text)
                        seen.add(text);
                }
            }
            if (e.k === "call") {
                // store:SetAsync(player.Name, data), pcall(store.SetAsync, store, player.Name, data)
                const f = e.args[0] && bare(e.args[0]), plainCall = !!e.method && STORE_CALL.test(e.method);
                const key = plainCall ? e.args[0] : !e.method && f?.k === "index" && STORE_CALL.test(f.key ?? "") ? e.args[2] : undefined;
                const parts = (x) => { const y = bare(x); return y.k === "two" && y.op === ".." ? [...parts(y.a), ...parts(y.b)] : [y]; };
                const all = key ? parts(key) : [], isPlayer = (x) => { const y = bare(x); return y.k === "name" && /^(?:player|plr)$/i.test(y.name); };
                if (all.some((x) => x.k === "index" && (x.key === "Name" || x.key === "DisplayName") && isPlayer(x.of)) && !all.some((x) => x.k === "index" && x.key === "UserId"))
                    add({ kind: "save-key-name", name: e.method ?? f.key, line: e.line });
            }
            if (e.k === "call" && e.args[0]?.k === "text" && !e.args[0].mixed) {
                const cls = e.args[0].value, make = e.of.k === "index" && e.of.key === "new" && e.of.of.k === "name" && e.of.of.name === "Instance" && !e.of.of.ref;
                const how = make ? "Instance.new" : e.method && ["IsA", "FindFirstChildOfClass", "FindFirstChildWhichIsA", "FindFirstAncestorOfClass", "FindFirstAncestorWhichIsA"].includes(e.method) ? e.method : undefined;
                if (how && /^[A-Z]\w{3,}$/.test(cls) && !CLASSES.has(cls)) {
                    const hint = meant(cls, CLASSES) ?? ["Part", "Button", "Label"].map((x) => cls + x).find((x) => CLASSES.has(x));
                    if (hint)
                        add({ kind: "unknown-class", name: cls, line: e.args[0].line, hint });
                }
            }
        },
    });
    if (order !== undefined && layout !== undefined && !sorted && !s.loose.has("SortOrder"))
        add({ kind: "layout-order-ignored", name: "LayoutOrder", line: order, other: layout });
    // Injected script tools bring their own globals. Those files are not game code.
    if (!calls && !s.globals.some((g) => INJECTED.test(g.name))) {
        const written = new Set(s.globals.filter((g) => g.use === "write").map((g) => g.name));
        const byName = new Map();
        for (const g of s.globals)
            byName.set(g.name, [...byName.get(g.name) ?? [], g]);
        const unknown = [...byName.keys()].filter((n) => !BUILTIN.has(n) && !written.has(n)).length;
        for (const [name, uses] of byName) {
            if (BUILTIN.has(name) || s.loose.has(name))
                continue;
            const others = local.get(name) ?? [];
            if (written.has(name)) {
                // Roblox scripts don't share globals, so a global nobody reads here is lost.
                const twin = others.find((v) => v.reads.length && !v.param);
                const write = uses.find((g) => g.use === "write");
                if (twin && !functions.has(name) && uses.every((g) => g.use === "write") && twin.fn !== write.fn)
                    add({ kind: "lost-assignment", name, line: write.line, other: twin.line });
                continue;
            }
            // A name that is also tested may be an optional global of a test or a plugin.
            if (o.test || uses.some((g) => g.use === "read"))
                continue;
            // Frameworks and old module loaders inject names, so an unknown name alone proves nothing.
            // A script-level local declared further down, or a near miss of a local, does.
            const first = uses[0], later = others.find((v) => v.fn === 0 && !v.param && v.line > first.line);
            const hint = later || CLASSES.has(name) || name.length < 6 || unknown !== 1 ? undefined : meant(name, local.keys());
            if (later || hint)
                add({ kind: "undefined-name", name, line: first.line, ...(later ? { other: later.line } : { hint: hint }) });
        }
    }
    // The smallest common phones show about 667 x 375 points in landscape. A window with a fixed
    // size beyond a large phone (932 x 430) is cut off on all of them.
    if (o.client && !fitted)
        for (const w of windows)
            if ((w.x > 932 && w.y > 200) || (w.y > 430 && w.x > 200)) {
                add({ kind: "window-too-big", name: `${w.x} x ${w.y}`, line: w.line });
                break;
            }
    neverSlips(s).forEach(add);
    const late = afterDestroy(s);
    if (late)
        add(late);
    if (o.server) {
        const lost = loadedNotSaved(s);
        if (lost)
            add(lost);
        const theirs = ownerUnchecked(s);
        if (theirs)
            add(theirs);
        sharedByAll(s).forEach(add);
        const isPlayer = (e) => { const x = e && bare(e); return x?.k === "name" && /^(?:player|plr)$/i.test(x.name); };
        const always = (v) => ["value", "table", "text", "call", "two"].includes(v.k) || (v.k === "name" && !!v.ref?.init && !v.ref.writes.length && bare(v.ref.init).k === "table");
        const cleared = new Set(), filled = new Map(), direct = new Set();
        visit(s.body, {
            stat(x) {
                if (x.k === "loop")
                    for (const e of x.test)
                        direct.add(bare(e));
                if (x.k !== "assign")
                    return;
                x.to.forEach((to, i) => {
                    const t = bare(to), of = t.k === "index" && t.by ? bare(t.of) : undefined;
                    if (t.k !== "index" || of?.k !== "name" || !of.ref || of.ref.fn !== 0 || of.ref.writes.length || !of.ref.init || bare(of.ref.init).k !== "table")
                        return;
                    const v = x.values[i] && bare(x.values[i]);
                    if (!v || (v.k === "value" && v.value === "nil") || !always(v))
                        cleared.add(of.ref);
                    else if (isPlayer(t.by)) {
                        if (!filled.has(of.ref))
                            filled.set(of.ref, t.line);
                    }
                });
            },
            expr(e) {
                if (e.k === "index")
                    direct.add(bare(e.of));
                if (e.k === "one" && e.op === "#")
                    direct.add(bare(e.a));
                if (e.k === "call" && !e.method && e.of.k === "name" && !e.of.ref && ["pairs", "ipairs", "next"].includes(e.of.name) && e.args[0])
                    direct.add(bare(e.args[0]));
                // table.clear(t), setmetatable(t) or a cleaner elsewhere
                if (e.k === "name" && e.ref && !direct.has(e))
                    cleared.add(e.ref);
            },
        });
        for (const [v, line] of filled)
            if (!cleared.has(v))
                add({ kind: "player-table", name: v.name, line });
    }
    if (o.client && o.persistent) {
        const player = (e) => {
            const x = root(e);
            return !!plain(e)?.includes("LocalPlayer") || (e.k === "index" && x.k === "name" && !!x.ref?.init && !!plain(x.ref.init)?.includes("LocalPlayer")) || (e.k === "name" && !!e.ref?.init && !!plain(e.ref.init)?.includes("LocalPlayer"));
        };
        const ofPlayer = (e) => {
            if (!e)
                return false;
            const x = bare(e);
            if (x.k === "two" && x.op === "or")
                return ofPlayer(x.a);
            if (x.k === "index" && x.key === "Character")
                return player(x.of);
            if (x.k === "call" && x.method === "Wait" && x.of.k === "index" && x.of.key === "CharacterAdded")
                return player(x.of.of);
            return false;
        };
        const old = new Set();
        for (const v of s.variables) {
            if (v.fn !== 0 || v.writes.length || !v.init)
                continue;
            const from = root(v.init);
            if (ofPlayer(v.init) || (from.k === "name" && from.ref && old.has(from.ref) && v.init.k === "call" && /^(WaitForChild|FindFirstChild|FindFirstChildOfClass|FindFirstChildWhichIsA)$/.test(v.init.method ?? "")) || (v.init.k === "call" && !!v.init.method && ofPlayer(v.init.of)))
                old.add(v);
        }
        // Used once while the script starts is fine. A handler that runs later sees the old one.
        const late = [...old].map((v) => ({ v, use: v.reads.find((r) => r.fn !== 0) })).find((x) => x.use);
        if (late)
            add({ kind: "stale-character", name: late.v.name, line: late.v.line, other: late.use.line });
    }
    return out.slice(0, 40);
}
