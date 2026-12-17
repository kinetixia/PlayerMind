// Parse constant data out of Luau modules WITHOUT executing them.
// Supports literal tables, numbers, strings, booleans, simple arithmetic
// and references to earlier module-level constants. Anything else is kept
// as an opaque expression so we never pretend to know a value we don't.
import { tokenize, parseLuauNumber } from "./lexer.js";
class Parser {
    toks;
    scope;
    i = 0;
    constructor(toks, scope) {
        this.toks = toks;
        this.scope = scope;
    }
    peek(o = 0) {
        return this.toks[Math.min(this.i + o, this.toks.length - 1)];
    }
    next() {
        const t = this.peek();
        this.i++;
        return t;
    }
    isOp(v, o = 0) {
        const t = this.peek(o);
        return t.type === "op" && t.value === v;
    }
    parseExpr(minPrec = 0) {
        let left = this.parseUnary();
        for (;;) {
            const t = this.peek();
            const prec = binaryPrec(t);
            if (prec < 0 || prec < minPrec)
                break;
            this.next();
            const rightAssoc = t.value === "^" || t.value === "..";
            const right = this.parseExpr(rightAssoc ? prec : prec + 1);
            left = fold(t.value, left, right);
        }
        return left;
    }
    parseUnary() {
        const t = this.peek();
        if (t.type === "op" && t.value === "-") {
            this.next();
            const v = this.parseExpr(7);
            return v.kind === "number" ? { kind: "number", value: -v.value, line: t.line } : { kind: "expr", text: "-expr", line: t.line };
        }
        if (t.type === "keyword" && t.value === "not") {
            this.next();
            const v = this.parseExpr(7);
            return { kind: "expr", text: `not ${describe(v)}`, line: t.line };
        }
        if (t.type === "op" && t.value === "#") {
            this.next();
            this.parseExpr(7);
            return { kind: "expr", text: "#expr", line: t.line };
        }
        return this.parsePrimary();
    }
    parsePrimary() {
        const t = this.next();
        if (t.type === "number") {
            const v = parseLuauNumber(t.value);
            return v === null ? { kind: "expr", text: t.value, line: t.line } : { kind: "number", value: v, line: t.line };
        }
        if (t.type === "string")
            return this.suffixes({ kind: "string", value: t.value, line: t.line });
        if (t.type === "keyword" && (t.value === "true" || t.value === "false"))
            return { kind: "boolean", value: t.value === "true", line: t.line };
        if (t.type === "keyword" && t.value === "nil")
            return { kind: "nil", line: t.line };
        if (t.type === "op" && t.value === "{")
            return this.parseTable(t.line);
        if (t.type === "op" && t.value === "(") {
            const v = this.parseExpr();
            if (this.isOp(")"))
                this.next();
            return this.suffixes(v);
        }
        if (t.type === "keyword" && t.value === "function") {
            this.skipFunctionBody();
            return { kind: "expr", text: "function", line: t.line };
        }
        if (t.type === "name") {
            let path = t.value;
            let value = this.scope.get(t.value);
            while (this.isOp(".") && this.peek(1).type === "name") {
                this.next();
                const field = this.next().value;
                path += "." + field;
                value = value && value.kind === "table" ? lookup(value, field) : undefined;
            }
            const suffixed = this.suffixes(value ? { ...value, line: t.line } : { kind: "expr", text: path, line: t.line });
            return suffixed;
        }
        return { kind: "expr", text: t.value, line: t.line };
    }
    /** Calls, method calls and indexing make the value opaque. */
    suffixes(v) {
        let out = v;
        for (;;) {
            if (this.isOp("(")) {
                this.skipBalanced("(", ")");
                out = { kind: "expr", text: `${describe(out)}(...)`, line: v.line };
            }
            else if (this.isOp(":") && this.peek(1).type === "name") {
                this.next();
                const m = this.next().value;
                if (this.isOp("("))
                    this.skipBalanced("(", ")");
                else if (this.peek().type === "string")
                    this.next();
                else if (this.isOp("{"))
                    this.skipBalanced("{", "}");
                out = { kind: "expr", text: `${describe(out)}:${m}(...)`, line: v.line };
            }
            else if (this.isOp("[")) {
                this.skipBalanced("[", "]");
                out = { kind: "expr", text: `${describe(out)}[...]`, line: v.line };
            }
            else if (this.peek().type === "string" && out.kind === "expr") {
                this.next();
                out = { kind: "expr", text: `${describe(out)}"..."`, line: v.line };
            }
            else
                break;
        }
        return out;
    }
    skipBalanced(open, close) {
        let depth = 0;
        do {
            const t = this.next();
            if (t.type === "eof")
                return;
            if (t.type === "op" && t.value === open)
                depth++;
            else if (t.type === "op" && t.value === close)
                depth--;
        } while (depth > 0);
    }
    skipFunctionBody() {
        let depth = 1;
        while (depth > 0) {
            const t = this.next();
            if (t.type === "eof")
                return;
            if (t.type !== "keyword")
                continue;
            if (t.value === "function" || t.value === "do" || t.value === "then" || t.value === "repeat")
                depth++;
            else if (t.value === "elseif")
                depth--;
            else if (t.value === "end" || t.value === "until")
                depth--;
        }
    }
    parseTable(line) {
        const entries = [];
        let index = 1;
        while (!this.isOp("}") && this.peek().type !== "eof") {
            const t = this.peek();
            if (t.type === "name" && this.isOp("=", 1)) {
                this.next();
                this.next();
                entries.push({ key: t.value, value: this.parseExpr(), line: t.line });
            }
            else if (this.isOp("[")) {
                this.next();
                const k = this.parseExpr();
                if (this.isOp("]"))
                    this.next();
                if (this.isOp("="))
                    this.next();
                const v = this.parseExpr();
                const key = k.kind === "string" ? k.value : k.kind === "number" ? k.value : describe(k);
                entries.push({ key, value: v, line: t.line });
            }
            else {
                entries.push({ key: index++, value: this.parseExpr(), line: t.line });
            }
            if (this.isOp(",") || this.isOp(";"))
                this.next();
            else if (!this.isOp("}")) {
                // unexpected token: skip it to stay robust
                this.next();
            }
        }
        const end = this.next();
        return { kind: "table", entries, line, endLine: end.line };
    }
}
function binaryPrec(t) {
    if (t.type === "keyword" && t.value === "or")
        return 1;
    if (t.type === "keyword" && t.value === "and")
        return 2;
    if (t.type !== "op")
        return -1;
    switch (t.value) {
        case "<":
        case ">":
        case "<=":
        case ">=":
        case "~=":
        case "==": return 3;
        case "..": return 4;
        case "+":
        case "-": return 5;
        case "*":
        case "/":
        case "//":
        case "%": return 6;
        case "^": return 8;
        default: return -1;
    }
}
function fold(op, a, b) {
    if (a.kind === "number" && b.kind === "number") {
        const x = a.value;
        const y = b.value;
        const r = { "+": x + y, "-": x - y, "*": x * y, "/": x / y, "//": Math.floor(x / y), "%": x % y, "^": x ** y };
        if (op in r && Number.isFinite(r[op]))
            return { kind: "number", value: r[op], line: a.line };
    }
    if (op === ".." && a.kind === "string" && b.kind === "string")
        return { kind: "string", value: a.value + b.value, line: a.line };
    return { kind: "expr", text: `${describe(a)} ${op} ${describe(b)}`, line: a.line };
}
export function describe(v) {
    switch (v.kind) {
        case "number": return String(v.value);
        case "string": return JSON.stringify(v.value);
        case "boolean": return String(v.value);
        case "nil": return "nil";
        case "table": return "{...}";
        case "expr": return v.text;
    }
}
export function lookup(t, key) {
    if (t.kind !== "table")
        return undefined;
    for (let i = t.entries.length - 1; i >= 0; i--)
        if (t.entries[i].key === key)
            return t.entries[i].value;
    return undefined;
}
/**
 * Walk a module's top-level statements and collect constant data.
 * Field assignments like `Config.Price = 10` are merged into the local table.
 */
export function extractModuleConstants(src) {
    const toks = tokenize(src);
    const scope = new Map();
    const p = new Parser(toks, scope);
    let depth = 0;
    let returned;
    let returnedName;
    while (p.peek().type !== "eof") {
        const t = p.peek();
        if (t.type === "keyword") {
            if (depth === 0 && t.value === "local" && p.peek(1).type === "name" && p.isOp("=", 2)) {
                p.next();
                const name = p.next().value;
                p.next();
                scope.set(name, p.parseExpr());
                continue;
            }
            if (depth === 0 && t.value === "local" && p.peek(1).type === "keyword" && p.peek(1).value === "function") {
                p.next();
                p.next();
                p.skipFunctionBody();
                continue;
            }
            if (depth === 0 && t.value === "return") {
                p.next();
                const nameTok = p.peek();
                const v = p.parseExpr();
                returned = v;
                if (nameTok.type === "name")
                    returnedName = nameTok.value;
                continue;
            }
            if (t.value === "function" || t.value === "do" || t.value === "then" || t.value === "repeat")
                depth++;
            else if (t.value === "elseif")
                depth--;
            else if (t.value === "end" || t.value === "until")
                depth = Math.max(0, depth - 1);
            p.next();
            continue;
        }
        // Config.Field = value / Config.A.B = value at top level
        if (depth === 0 && t.type === "name" && scope.has(t.value) && p.isOp(".", 1)) {
            const save = p.i;
            const base = p.next().value;
            const fields = [];
            while (p.isOp(".") && p.peek(1).type === "name") {
                p.next();
                fields.push(p.next().value);
            }
            if (p.isOp("=") && fields.length > 0) {
                p.next();
                const v = p.parseExpr();
                assignPath(scope.get(base), fields, v);
                continue;
            }
            p.i = save;
        }
        if (t.type === "op" && t.value === "{") {
            p.skipBalanced("{", "}");
            continue;
        }
        p.next();
    }
    return { returned, returnedName, locals: scope };
}
function assignPath(root, fields, v) {
    let cur = root;
    for (let i = 0; i < fields.length; i++) {
        if (cur.kind !== "table")
            return;
        const key = fields[i];
        if (i === fields.length - 1) {
            cur.entries.push({ key, value: v, line: v.line });
            return;
        }
        let child = lookup(cur, key);
        if (!child) {
            child = { kind: "table", entries: [], line: v.line, endLine: v.line };
            cur.entries.push({ key, value: child, line: v.line });
        }
        cur = child;
    }
}
/** Flatten a table into `path -> leaf` pairs, e.g. Upgrades[1].Price. */
/** Leaves of a constant table with their config paths. Capped so a huge data table can't stall analysis. */
export function flatten(v, prefix = "", max = 20_000) {
    const out = [];
    const stack = [{ v, path: prefix }];
    // Tables can reference each other (M.self = M, or one table reused under several keys).
    // Expand each table once, so cycles end and shared tables don't multiply.
    const seen = new Set();
    while (stack.length && out.length < max) {
        const cur = stack.pop();
        if (cur.v.kind !== "table") {
            out.push({ path: cur.path, value: cur.v });
            continue;
        }
        if (seen.has(cur.v))
            continue;
        seen.add(cur.v);
        // push in reverse so leaves come out in source order
        for (let i = cur.v.entries.length - 1; i >= 0; i--) {
            const e = cur.v.entries[i];
            const seg = typeof e.key === "number" ? `[${e.key}]` : /^[A-Za-z_][A-Za-z0-9_]*$/.test(e.key) ? (cur.path ? `.${e.key}` : e.key) : `[${JSON.stringify(e.key)}]`;
            stack.push({ v: e.value, path: cur.path + seg });
        }
    }
    return out;
}
