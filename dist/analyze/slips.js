// Coding slips that authors of public Roblox games had to fix later. Each check reads
// resolved scopes and only speaks when the code can't do what it says.
import { visit } from "../luau/ast.js";
import { CLASSES } from "../luau/classes.js";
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
function meant(word, options) {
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
function plain(e) {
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
const bare = (e) => e.k === "group" ? bare(e.of) : e;
const root = (e) => e.k === "index" ? root(e.of) : e.k === "call" ? root(e.of) : e.k === "group" ? root(e.of) : e.k === "two" && e.op === "or" ? root(e.a) : e;
export function findSlips(s, o) {
    const out = [];
    const functions = new Set();
    let calls = 0, order, layout, sorted = false;
    const local = new Map();
    for (const v of s.variables)
        local.set(v.name, [...local.get(v.name) ?? [], v]);
    const add = (slip) => { if (!out.some((x) => x.kind === slip.kind && x.name === slip.name))
        out.push(slip); };
    visit(s.body, {
        stat(x) {
            if (x.k === "function" && x.name.k === "name")
                functions.add(x.name.name);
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
