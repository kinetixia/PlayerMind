// What does pressing a button do? Read from the client code: which screen it shows, whether it
// asks for Robux and which remote it fires. Code that can't be followed is marked as unknown,
// so a caller can fall back to being careful.
import { visit } from "../luau/ast.js";
const PRESS = new Set(["Activated", "MouseButton1Click", "MouseButton1Down", "MouseButton1Up", "TouchTap"]);
const PROMPTS = /^Prompt\w*(?:Purchase|Subscription|Premium)\w*$/;
const FIND = new Set(["WaitForChild", "FindFirstChild", "FindFirstDescendant"]);
const HARMLESS = new Set([...FIND, "FindFirstChildOfClass", "FindFirstChildWhichIsA", "GetChildren", "GetDescendants", "IsA", "GetAttribute", "SetAttribute", "GetService", "Play", "Stop", "Pause", "Cancel",
    "Create", "Clone", "Destroy", "Connect", "Once", "Disconnect", "Wait", "TweenPosition", "TweenSize", "TweenSizeAndPosition", "PlayLocalSound", "GetPropertyChangedSignal", "ClearAllChildren", "IsDescendantOf",
    "PivotTo", "LoadAnimation", "GetPlayers", "UserOwnsGamePassAsync", "format", "sub", "upper", "lower", "gsub", "find", "Lerp", "CaptureFocus", "ReleaseFocus"]);
const LIBRARIES = new Set(["task", "math", "string", "table", "coroutine", "os", "debug", "Instance", "Vector2", "Vector3", "UDim", "UDim2", "Color3", "CFrame", "TweenInfo", "NumberRange", "ColorSequence", "Enum", "Font", "Random"]);
const CALLS = new Set(["print", "warn", "pcall", "xpcall", "wait", "spawn", "delay", "tostring", "tonumber", "type", "typeof", "pairs", "ipairs", "next", "select", "assert", "tick", "time", "unpack", "error"]);
/** Library functions that run a function given as this argument. */
const RUNS = { "task.spawn": 0, "task.defer": 0, "task.delay": 1, "coroutine.wrap": 0, "coroutine.create": 0, "coroutine.resume": 0, "table.foreach": 1, pcall: 0, xpcall: 0, spawn: 0, delay: 1 };
/** Signals of a later action by the player. Connecting to one does nothing by itself. */
const LATER = new Set([...PRESS, "MouseButton2Click", "MouseEnter", "MouseLeave", "InputBegan", "InputChanged", "InputEnded", "Focused", "FocusLost", "Triggered", "MouseClick", "Touched"]);
const LISTENS = new Set(["Connect", "Once", "connect"]);
const bare = (e) => e.k === "group" ? bare(e.of) : e;
/** Names of an instance from the outside in. Empty when the code doesn't say. */
function pathOf(e, s, names, depth = 0) {
    if (!e || depth > 12)
        return [];
    const x = bare(e);
    if (x.k === "two" && (x.op === "or" || x.op === "and"))
        return pathOf(x.op === "or" ? x.a : x.b, s, names, depth + 1);
    if (x.k === "index") {
        if (x.key === undefined)
            return [];
        if (x.key === "Parent") {
            if (x.of.k === "name" && x.of.name === "script" && !x.of.ref)
                return s.instancePath?.split(".").slice(0, -1) ?? [];
            return pathOf(x.of, s, names, depth + 1).slice(0, -1);
        }
        return [...pathOf(x.of, s, names, depth + 1), x.key];
    }
    if (x.k === "call") {
        const first = x.args[0];
        // A search through all levels doesn't say what lies between.
        const deep = x.method === "FindFirstDescendant" || x.method === "FindFirstChild" && x.args.length > 1 && !(x.args[1].k === "value" && x.args[1].value === "false");
        if (x.method && FIND.has(x.method) && first?.k === "text" && !first.mixed)
            return deep ? [first.value] : [...pathOf(x.of, s, names, depth + 1), first.value];
        // New("TextButton", {Name = "Buy"}) and Create "TextButton" {Name = "Buy"}
        for (const a of x.args)
            if (a.k === "table")
                for (const i of a.items)
                    if (i.key === "Name" && i.value.k === "text")
                        return [i.value.value];
        return [];
    }
    if (x.k === "name" && x.ref) {
        const given = names.get(x.ref);
        if (given)
            return [given];
        if (x.ref.param || !x.ref.init)
            return [];
        const known = pathOf(x.ref.init, s, names, depth + 1);
        // local shopButton = makeButton(...) · the variable is all there is. ~ marks such a guess.
        return known.length || x.ref.init.k !== "call" ? known : ["~" + x.ref.name];
    }
    return [];
}
export function mapButtons(scripts) {
    const out = { buttons: [], loose: false };
    const modules = new Map();
    const local = new Map();
    const given = new Map();
    const moduleName = (s) => s.instancePath?.split(".").at(-1) ?? s.file.split("/").at(-1).split(".")[0];
    for (const s of scripts) {
        const fns = new Map(), names = new Map(), exported = new Map();
        const put = (to, fn) => {
            if (to.k === "name")
                fns.set(to.ref ?? to.name, fn);
            if (to.k === "index" && to.key && to.of.k === "name") {
                fns.set(`${to.of.name}.${to.key}`, fn);
                exported.set(to.key, { fn, s });
            }
        };
        visit(s.script.body, { stat(x) {
                if (x.k === "function")
                    put(x.method ? { k: "index", of: x.name, key: x.method, line: x.line } : x.name, x.fn);
                if (x.k === "local")
                    x.vars.forEach((v) => { if (v.init?.k === "fn" && !v.writes.length)
                        fns.set(v, v.init.fn); });
                if (x.k === "assign" && x.op === "=")
                    x.to.forEach((to, i) => {
                        const v = x.values[i];
                        if (v?.k === "fn")
                            put(to, v.fn);
                        if (to.k === "index" && to.key === "Name" && to.of.k === "name" && to.of.ref && v?.k === "text" && !v.mixed)
                            names.set(to.of.ref, v.value);
                    });
            } });
        local.set(s, fns);
        given.set(s, names);
        const name = moduleName(s);
        modules.set(name, modules.has(name) ? null : exported);
    }
    const required = (owner) => { const init = owner.ref?.init && bare(owner.ref.init); return init?.k === "call" && init.of.k === "name" && init.of.name === "require"; };
    /** Shop.open, in this file or in the module that Shop was required from */
    const member = (owner, key, s) => {
        const own = local.get(s).get(`${owner.name}.${key}`);
        if (own)
            return { fn: own, s };
        const init = owner.ref?.init && bare(owner.ref.init);
        const asked = init?.k === "call" && init.of.k === "name" && init.of.name === "require" ? pathOf(init.args[0], s, given.get(s)).at(-1) : undefined;
        return asked ? modules.get(asked)?.get(key) : undefined;
    };
    const effect = (body, s, into, seen) => {
        const names = given.get(s);
        const follow = (fn, where) => {
            if (!fn) {
                into.known = false;
                return;
            }
            if (seen.has(fn))
                return;
            if (seen.size > 40) {
                into.known = false;
                return;
            }
            seen.add(fn);
            effect(fn.body, where, into, seen);
        };
        /** A function handed on by name runs too: task.spawn(buy), pcall(Market.PromptProductPurchase, ...) */
        const hand = (e) => {
            const f = e && bare(e);
            if (!f || f.k === "fn") {
                if (!f)
                    into.known = false;
                return;
            }
            if (f.k === "index" && f.key && PROMPTS.test(f.key)) {
                into.robux = true;
                return;
            }
            if (f.k === "name") {
                follow(local.get(s).get(f.ref ?? f.name), s);
                return;
            }
            const of = f.k === "index" && f.key ? bare(f.of) : undefined, target = of?.k === "name" ? member(of, f.key, s) : undefined;
            follow(target?.fn, target?.s ?? s);
        };
        const shows = (e) => { const n = pathOf(e, s, names).at(-1); if (n)
            into.opens.add(n.replace(/^~/, "")); };
        visit(body, {
            stat(x) {
                if (x.k !== "assign")
                    return;
                x.to.forEach((to, i) => {
                    const v = x.values[i];
                    if (to.k === "index" && (to.key === "Visible" || to.key === "Enabled") && !(v?.k === "value" && (v.value === "false" || v.value === "nil")))
                        shows(to.of);
                });
            },
            expr(x) {
                if (x.k !== "call")
                    return;
                if (x.method) {
                    if (PROMPTS.test(x.method)) {
                        into.robux = true;
                        return;
                    }
                    if (x.method === "FireServer" || x.method === "InvokeServer") {
                        // One remote often serves many actions: Shop:FireServer("BuyPet", id)
                        const action = x.args[0]?.k === "text" ? " " + x.args[0].value.slice(0, 40) : "";
                        into.remotes.add((pathOf(x.of, s, names).at(-1) ?? "?").replace(/^~/, "") + action);
                        return;
                    }
                    if (/^Tween(?:Position|SizeAndPosition)$/.test(x.method)) {
                        shows(x.of);
                        return;
                    }
                    if (x.method === "Create" && x.args[2]?.k === "table" && x.args[2].items.some((i) => i.key === "Position") && x.args[0]) {
                        shows(x.args[0]);
                        return;
                    }
                    if (LISTENS.has(x.method)) {
                        const on = bare(x.of);
                        if (on.k === "index" && on.key && LATER.has(on.key))
                            return false;
                        hand(x.args[0]);
                        return;
                    }
                }
                const of = bare(x.of), key = x.method ?? (of.k === "index" ? of.key : undefined);
                const owner = x.method ? of : of.k === "index" ? bare(of.of) : undefined;
                // An engine method, unless the project has its own object with a method of that name.
                if (x.method && HARMLESS.has(x.method) && !(owner?.k === "name" && (member(owner, x.method, s) || required(owner))))
                    return;
                if (!owner) {
                    if (of.k === "name" && !of.ref && Object.hasOwn(RUNS, of.name))
                        hand(x.args[RUNS[of.name]]);
                    else if (of.k === "name") {
                        if (of.ref || !CALLS.has(of.name))
                            follow(local.get(s).get(of.ref ?? of.name), s);
                    }
                    else if (of.k !== "fn")
                        into.known = false;
                    return;
                }
                if (owner.k !== "name" || !key) {
                    into.known = false;
                    return;
                }
                if (!owner.ref && LIBRARIES.has(owner.name)) {
                    const runs = `${owner.name}.${key}`;
                    if (Object.hasOwn(RUNS, runs))
                        hand(x.args[RUNS[runs]]);
                    return;
                }
                const target = member(owner, key, s);
                follow(target?.fn, target?.s ?? s);
            },
        });
        return into;
    };
    for (const s of scripts) {
        const names = given.get(s);
        const record = (path, handler, line) => {
            const h = handler && bare(handler), result = { opens: new Set(), remotes: new Set(), robux: false, known: true };
            const near = h?.k === "fn" ? h.fn : h?.k === "name" ? local.get(s).get(h.ref ?? h.name) : undefined;
            const target = near ? { fn: near, s } : h?.k === "index" && h.of.k === "name" && h.key ? member(h.of, h.key, s) : undefined;
            if (target)
                effect(target.fn.body, target.s, result, new Set([target.fn]));
            else
                result.known = false;
            if (!path.length || path.some((p) => p.startsWith("~"))) {
                if (result.robux || result.remotes.size || !result.known)
                    out.loose = true;
            }
            if (!path.length)
                return;
            path = path.map((p) => p.replace(/^~/, ""));
            out.buttons.push({ path: path.slice(-6), file: s.file, line, opens: [...result.opens].filter((n) => n !== path.at(-1)).slice(0, 12), robux: result.robux, remotes: [...result.remotes].slice(0, 12), known: result.known });
        };
        visit(s.script.body, { expr(x) {
                if (x.k === "call" && (x.method === "Connect" || x.method === "Once" || x.method === "connect")) {
                    const on = bare(x.of);
                    if (on.k === "index" && on.key && PRESS.has(on.key))
                        record(pathOf(on.of, s, names), x.args[0], x.line);
                }
                // React and Fusion: { Name = "Buy", [React.Event.Activated] = function() ... end }
                if (x.k === "table")
                    for (const i of x.items) {
                        const by = i.by && bare(i.by), key = by?.k === "index" ? by.key : by?.k === "call" && by.args[0]?.k === "text" ? by.args[0].value : undefined;
                        const name = x.items.find((n) => n.key === "Name")?.value;
                        if (key && PRESS.has(key))
                            record(name?.k === "text" ? [name.value] : [], i.value, i.value.line);
                    }
            } });
    }
    return out;
}
const same = (a, b) => a.toLowerCase() === b.toLowerCase();
/** How many names agree, counted from the button outwards. */
function overlap(name, path) {
    let n = 0;
    while (n < name.length && n < path.length && same(name.at(-1 - n), path.at(-1 - n)))
        n++;
    return n;
}
/** Every handler that can belong to this button. `sure` is false when only a button elsewhere shares the name. */
export function handlersOf(map, name) {
    const parts = name.split(".");
    return map.buttons.flatMap((fact) => {
        const n = overlap(parts, fact.path);
        return n ? [{ fact, sure: n === parts.length || n === fact.path.length }] : [];
    });
}
/** Facts about an on-screen button. Two buttons can share a name, so a longer matching path wins. */
export function factsFor(map, name) {
    const parts = name.split(".");
    const scored = map.buttons.map((b) => ({ b, n: overlap(parts, b.path) })).filter((x) => x.n);
    const best = Math.max(0, ...scored.map((x) => x.n));
    return scored.filter((x) => x.n === best).map((x) => x.b);
}
/** Buttons to press, in order, until one shows a wanted screen. Only buttons whose code shows a screen count. */
export function route(map, wanted, visible, safe) {
    const start = visible.filter(safe);
    const goal = (f) => f.opens.some((o) => wanted.some((w) => same(o, w)));
    const queue = [];
    for (const name of start) {
        const facts = factsFor(map, name);
        if (facts.some(goal))
            return [name];
        const opens = facts.flatMap((f) => f.opens);
        if (opens.length)
            queue.push({ path: [name], opens });
    }
    const seen = new Set();
    for (const step of queue) {
        if (step.path.length >= 3)
            continue;
        for (const f of map.buttons) {
            // This button sits inside a screen that the previous press shows.
            const label = f.path.slice(-3).join(".");
            if (seen.has(f) || !f.path.slice(0, -1).some((p) => step.opens.some((o) => same(o, p))) || !safe(label))
                continue;
            seen.add(f);
            if (goal(f))
                return [...step.path, f.path.at(-1)];
            if (f.opens.length)
                queue.push({ path: [...step.path, f.path.at(-1)], opens: f.opens });
        }
    }
    return [];
}
