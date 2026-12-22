const TYPE = 1, LOWER = 2, UPPER = 4, NON_NAN = 8, OWNED = 16, CUSTOM = 32, FINITE = 64, EXISTS = 128;
/** An entry in one of these says that the player may not or not yet, or it belongs to somebody else as well. */
const NOT_THEIRS = /ban(?:s|ned)?$|block|(?<!un)lock|den(?:y|ied)|cooldown|pending|request|claimed|debounce|blacklist|players|members|teams?$|party|guild|clan|friends|trade|plots|others|^parent$|targets?$/i;
const OWNER = /^(?:owner|player|user)(?:id|userid|name)?$/i;
const reverse = { "<": ">", ">": "<", "<=": ">=", ">=": "<=", "==": "==", "~=": "~=" };
const inverse = { "<": ">=", ">": "<=", "<=": ">", ">=": "<", "==": "~=", "~=": "==" };
export function writeGuards(body, player) {
    const v = (i) => body[i]?.type === "string" ? "<string>" : body[i]?.value ?? "";
    const frames = [];
    let path = [];
    const inherited = new Map();
    /** local plot = Plots[plotId]: which client key found it, and whether the table belongs to the caller */
    const lookup = new Map();
    /** local data = Data[player], local data = Data.get(player) */
    const mine = new Map();
    /** Tables whose entry was the only check of the last evidence. */
    let tables = new Set();
    const lastChange = new Map();
    const append = (base, g) => [...base.slice(-31), g];
    /** Read a path such as Data[player].Pets[petId] or Plots:FindFirstChild(plotId). `end` is the token after it. */
    function access(a, limit = body.length) {
        const keys = [];
        let i = a + 1, own = v(a) === player || (mine.get(v(a)) ?? a) < a, table = v(a), foreign = NOT_THEIRS.test(v(a)), field = "", caller = own;
        const isCaller = (q) => !!player && v(q) === player ? v(q + 1) === "." && ["UserId", "Name"].includes(v(q + 2)) ? 3 : 1 : 0;
        const row = lookup.get(v(a));
        if (row) {
            keys.push(row.key);
            own = row.own;
            table = row.table;
            caller = false;
        }
        while (i < limit) {
            if (v(i) === "." && body[i + 1]?.type === "name") {
                field = v(i + 1);
                foreign ||= NOT_THEIRS.test(field);
                if (!keys.length)
                    table += "." + field;
                i += 2;
                continue;
            }
            const find = v(i) === ":" && ["FindFirstChild", "WaitForChild"].includes(v(i + 1)) && v(i + 2) === "(";
            const open = v(i) === "[" ? i + 1 : find ? i + 3 : 0, close = find ? ")" : "]";
            if (open) {
                const who = isCaller(open);
                if (who && v(open + who) === close) {
                    own = true;
                    caller = !keys.length;
                    field = "";
                    i = open + who + 1;
                    continue;
                }
                if (body[open]?.type === "string" && v(open + 1) === close) {
                    field = body[open].value;
                    foreign ||= NOT_THEIRS.test(field);
                    if (!keys.length)
                        table += "." + field;
                    i = open + 2;
                    continue;
                }
                if (body[open]?.type === "name" && v(open + 1) === close) {
                    keys.push(v(open));
                    field = "";
                    i = open + 2;
                    continue;
                }
            }
            if (v(i) === ":" && v(i + 1) === "GetAttribute" && v(i + 2) === "(" && body[i + 3]?.type === "string" && v(i + 4) === ")") {
                field = body[i + 3].value;
                i += 5;
                break;
            }
            // Data.get(player), Data:Get(player), getData(player)
            if (!keys.length && (v(i) === "(" || v(i) === ":" && body[i + 1]?.type === "name" && v(i + 2) === "(")) {
                const from = v(i) === "(" ? i + 1 : i + 3, who = isCaller(from);
                if (who && v(from + who) === ")") {
                    own = caller = true;
                    i = from + who + 1;
                    continue;
                }
            }
            break;
        }
        return { end: i, keys, own: own && !foreign, table, field, caller: caller && !keys.length && !foreign };
    }
    function step(i) {
        const t = v(i), top = frames.at(-1);
        if (body[i]?.type === "name" && ![".", ":"].includes(v(i - 1)) && ["=", "+=", "-=", "*=", "/="].includes(v(i + 1))) {
            lastChange.set(t, i);
            inherited.delete(t);
            lookup.delete(t);
            mine.delete(t);
        }
        if (body[i]?.type === "name" && v(i - 1) === "local") {
            // A type may stand between the name and its value.
            let q = i + 1;
            if (v(q) === ":")
                while (q < body.length && body[q].line === body[i].line && v(q) !== "=")
                    q++;
            // local seed = type(id) == "string" and Seeds[id]
            if (v(q) === "=" && ["type", "typeof"].includes(v(q + 1)) && v(q + 2) === "(" && v(q + 4) === ")" && v(q + 5) === "==" && body[q + 6]?.type === "string" && v(q + 7) === "and")
                q += 7;
            if ((v(q) === "=" || v(q) === "and") && body[q + 1]?.type === "name") {
                const p = access(q + 1), next = body[p.end];
                // Anything that goes on, such as "or Default", makes it another value.
                const ends = !next || next.type === "name" || next.type === "keyword" && !["and", "or"].includes(next.value) || [";", "::"].includes(v(p.end));
                if (ends && p.keys.length)
                    lookup.set(t, { key: p.keys.at(-1), at: i, own: p.own, table: p.table });
                else if (ends && p.caller)
                    mine.set(t, i);
            }
        }
        // local profile, item = Data.get(player), Items[id]
        if (body[i]?.type === "name" && v(i - 1) === "," && v(i + 1) === "=") {
            const names = [t];
            let q = i;
            while (v(q - 1) === "," && body[q - 2]?.type === "name")
                names.unshift(v(q -= 2));
            if (v(q - 1) === "local")
                for (let k = 0, at = i + 2; k < names.length && body[at]?.type === "name"; k++) {
                    const p = access(at), next = body[p.end], more = v(p.end) === ",";
                    lookup.delete(names[k]);
                    mine.delete(names[k]);
                    if (more || !next || next.type === "name" || next.type === "keyword" && !["and", "or"].includes(next.value) || v(p.end) === ";") {
                        if (p.keys.length)
                            lookup.set(names[k], { key: p.keys.at(-1), at: i, own: p.own, table: p.table });
                        else if (p.caller)
                            mine.set(names[k], i);
                    }
                    if (!more)
                        break;
                    at = p.end + 1;
                }
        }
        if (body[i]?.type === "name" && ![".", ":"].includes(v(i - 1)) && v(i + 1) === "=") {
            if (v(i - 1) === "local" && body[i + 2]?.type === "name") {
                if (body[i + 3]?.line !== body[i + 2].line || v(i + 3) === ";" || v(i + 3) === "::")
                    inherited.set(t, maskAt(v(i + 2)));
            }
        }
        if (t === "if" && !["=", "return", "(", ",", "{", "and", "or"].includes(v(i - 1))) {
            frames.push({ outer: path, condition: { start: i + 1, end: i + 1, truth: true } });
        }
        else if (t === "function" || t === "do" || t === "repeat") {
            frames.push({ outer: path });
            if (t === "function")
                path = [];
        }
        else if (top?.condition && t === "then") {
            top.condition.end = i;
            path = append(top.outer, top.condition);
            top.exits = v(i + 1) === "return";
        }
        else if (top?.condition && (t === "else" || t === "elseif")) {
            top.alternative = true;
            path = append(top.outer, { ...top.condition, truth: false });
            if (t === "elseif") {
                top.rejected ??= top.outer;
                top.outer = path;
                top.condition = { start: i + 1, end: i + 1, truth: true };
            }
        }
        else if (top && (t === "end" || t === "until")) {
            frames.pop();
            path = top.condition && top.exits && !top.alternative
                ? append(top.outer, { ...top.condition, truth: false }) : top.rejected ?? top.outer;
        }
    }
    function facts(p, a, b, truth, depth = 0) {
        if (depth > 12 || b - a > 160 || b <= a)
            return 0;
        let nesting = 0, split = -1;
        for (let i = a; i < b; i++) {
            const t = v(i);
            if (["(", "[", "{"].includes(t))
                nesting++;
            else if ([")", "]", "}"].includes(t))
                nesting--;
            else if (!nesting && t === "or") {
                split = i;
                break;
            }
            else if (!nesting && t === "and" && split < 0)
                split = i;
        }
        if (split >= 0) {
            const x = facts(p, a, split, truth, depth + 1), y = facts(p, split + 1, b, truth, depth + 1);
            return (v(split) === "and") === truth ? x | y : x & y;
        }
        if (v(a) === "(" && v(b - 1) === ")")
            return facts(p, a + 1, b - 1, truth, depth + 1);
        if (v(a) === "not")
            return facts(p, a + 1, b, !truth, depth + 1);
        const op = (i) => truth ? v(i) : inverse[v(i)];
        if (b - a === 6 && ["type", "typeof"].includes(v(a)) && v(a + 1) === "(" && v(a + 2) === p && v(a + 3) === ")" &&
            op(a + 4) === "==" && body[a + 5]?.type === "string" && body[a + 5].value === "number")
            return TYPE;
        if (b - a === 8 && truth && player && v(a) === p && v(a + 1) === ":" && v(a + 2) === "IsDescendantOf" &&
            v(a + 3) === "(" && v(a + 4) === player && v(a + 5) === "." && v(a + 6) === "Character" && v(a + 7) === ")")
            return OWNED;
        // An entry shows that the key is known. Only an entry in the caller's own data, or one that names
        // the caller as its owner, shows that it is theirs.
        if (body[a]?.type === "name") {
            const x = access(a, b), fresh = (root) => { const row = lookup.get(v(root)); return !row || row.at < root && row.at > (lastChange.get(p) ?? -1); };
            const about = (y, root) => y.keys.at(-1) === p && fresh(root);
            const entry = () => { if (x.own)
                return OWNED; tables.add(x.table); return EXISTS; };
            if (x.end === b && truth && about(x, a))
                return entry();
            if (["==", "~="].includes(v(x.end)) && x.end < b) {
                const equal = op(x.end) === "==", from = x.end + 1;
                if (v(from) === "nil" && from + 1 === b)
                    return !equal && about(x, a) ? entry() : 0;
                if (equal && body[from]?.type === "name") {
                    const y = access(from, b);
                    if (y.end === b) {
                        const caller = (root, end) => !!player && v(root) === player && (end === root + 1 || end === root + 3 && v(root + 1) === "." && ["UserId", "Name"].includes(v(root + 2)));
                        const names = (z, root) => about(z, root) && (OWNER.test(z.field) || !z.field || z.field === "Value");
                        if (names(x, a) && caller(from, b) || names(y, from) && caller(a, x.end))
                            return OWNED;
                    }
                }
            }
        }
        if (b - a === 3 && v(a) === p && v(a + 2) === p && op(a + 1) === "==")
            return NON_NAN;
        if (b - a === 3 && (v(a) === p || v(a + 2) === p)) {
            const left = v(a) === p;
            const compare = op(a + 1);
            const dir = left ? compare : reverse[compare ?? ""];
            const other = body[left ? a + 2 : a];
            if (other?.type === "number" && Number.isFinite(Number(other.value))) {
                if (dir === "==")
                    return TYPE | LOWER | UPPER | FINITE | NON_NAN;
                // A failed comparison also occurs for NaN. Only a positive
                // comparison or a separate rejection can rule it out.
                const bound = dir === ">" || dir === ">=" ? LOWER : dir === "<" || dir === "<=" ? UPPER : 0;
                return bound ? bound | (truth ? NON_NAN : 0) : 0;
            }
        }
        if (v(a) === "math" && v(a + 1) === "." && v(a + 2) === "isfinite" && v(a + 3) === "(" && v(a + 4) === p && v(a + 5) === ")" && b - a === 6 && truth)
            return FINITE | NON_NAN;
        if (body[a]?.type === "name" && v(a + 1) === "(" && v(b - 1) === ")" && body.slice(a + 2, b - 1).some(x => x.type === "name" && x.value === p))
            return CUSTOM;
        return 0;
    }
    function maskAt(param) {
        let mask = inherited.get(param) ?? 0;
        for (const g of path)
            if (g.start > (lastChange.get(param) ?? -1))
                mask |= facts(param, g.start, g.end, g.truth);
        return mask;
    }
    function evidence(param, line, target, mode = "value") {
        tables = new Set();
        const mask = maskAt(param);
        const typeChecked = !!(mask & TYPE), boundsChecked = !!(mask & LOWER && mask & UPPER);
        const finiteChecked = !!(mask & FINITE || (boundsChecked && mask & NON_NAN));
        const authorized = mode === "target" && !!(mask & OWNED);
        return { param, line, target, typeChecked, boundsChecked, finiteChecked, authorized, serverDerived: false,
            unknown: !authorized, customValidator: !!(mask & CUSTOM),
            ...(mode === "target" && !authorized && mask & EXISTS ? { existsOnly: true } : {}) };
    }
    /** The client key that found the object behind a local, as in local plot = Plots[plotId] */
    const found = (name) => lookup.get(name)?.key;
    return { step, evidence, found, tables: () => tables };
}
