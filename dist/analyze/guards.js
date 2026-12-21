const TYPE = 1, LOWER = 2, UPPER = 4, NON_NAN = 8, OWNED = 16, CUSTOM = 32, FINITE = 64;
const reverse = { "<": ">", ">": "<", "<=": ">=", ">=": "<=", "==": "==", "~=": "~=" };
const inverse = { "<": ">=", ">": "<=", "<=": ">", ">=": "<", "==": "~=", "~=": "==" };
export function writeGuards(body, player) {
    const v = (i) => body[i]?.type === "string" ? "<string>" : body[i]?.value ?? "";
    const frames = [];
    let path = [];
    const inherited = new Map();
    const lookup = new Map();
    const lastChange = new Map();
    const append = (base, g) => [...base.slice(-31), g];
    function step(i) {
        const t = v(i), top = frames.at(-1);
        if (body[i]?.type === "name" && ![".", ":"].includes(v(i - 1)) && ["=", "+=", "-=", "*=", "/="].includes(v(i + 1))) {
            lastChange.set(t, i);
            inherited.delete(t);
            lookup.delete(t);
            if (v(i - 1) === "local" && v(i + 1) === "=" && body[i + 2]?.type === "name") {
                if (v(i + 3) === "[" && body[i + 4]?.type === "name" && v(i + 5) === "]")
                    lookup.set(t, { key: v(i + 4), at: i });
                else if (body[i + 3]?.line !== body[i + 2].line || v(i + 3) === ";" || v(i + 3) === "::")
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
        if (b - a === 1 && truth) {
            const row = lookup.get(v(a));
            if (row && row.at < a && row.key === p)
                return OWNED;
        }
        if (b - a === 4 && truth && v(a + 1) === "[" && v(a + 2) === p && v(a + 3) === "]")
            return OWNED;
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
        const mask = maskAt(param);
        const typeChecked = !!(mask & TYPE), boundsChecked = !!(mask & LOWER && mask & UPPER);
        const finiteChecked = !!(mask & FINITE || (boundsChecked && mask & NON_NAN));
        const authorized = mode === "target" && !!(mask & OWNED);
        return { param, line, target, typeChecked, boundsChecked, finiteChecked, authorized, serverDerived: false,
            unknown: !authorized, customValidator: !!(mask & CUSTOM) };
    }
    return { step, evidence };
}
