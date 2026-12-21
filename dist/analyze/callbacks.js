const assign = new Set(["=", "+=", "-=", "*=", "/=", "^=", "//=", "..=", "%="]);
const connections = new Set(["Connect", "ConnectParallel", "Once"]);
/**
 * Resolve a deliberately small Luau subset. A local must have one definition
 * in the file and remain in its lexical block. Ambiguous writes invalidate
 * facts even if the write occurs in a closure or after the connection.
 */
export function callbackFacts(raw, property) {
    const unknown = [];
    const names = new Map();
    const locals = new Map();
    const invalid = new Set();
    const rawIndex = new Map();
    const positions = new Map();
    const aliases = new Map();
    const tableNames = new Set();
    const val = (i) => raw[i]?.type === "string" ? "" : raw[i]?.value ?? "";
    const id = (i) => raw[i]?.type === "name";
    const member = (i) => [".", ":"].includes(val(i - 1));
    const literal = (i) => raw[i]?.type === "string" && /^[A-Za-z_]\w{0,99}$/.test(raw[i].value) ? raw[i].value : undefined;
    const boundary = (i) => !val(i) && raw[i]?.type !== "string" || val(i) === ";" || id(i) ||
        raw[i]?.type === "keyword" && !["and", "or"].includes(val(i));
    const scopes = [[]];
    const braces = [];
    const put = (owner, key, fn) => {
        const local = locals.get(owner);
        const fields = local?.fields;
        if (!fields)
            return;
        if (local.depth !== scopes.length)
            invalid.add(owner);
        if (fn)
            names.set(fn, owner + "." + key);
        fields.set(key, fields.has(key) ? null : fn);
    };
    const func = (i) => val(i) === "function" && val(i + 1) === "(" ? raw[i] : null;
    let expressions = 0;
    for (let i = 0; i < raw.length; i++) {
        const v = val(i), prev = val(i - 1), next = val(i + 1);
        if (v === "function") {
            let j = i + 1;
            while (j < i + 32 && (id(j) || [".", ":"].includes(val(j))))
                j++;
            if (j === i + 2)
                invalid.add(next);
            if (j === i + 4 && member(i + 3))
                put(next, val(i + 3), raw[i]);
            if (val(j) === "(") {
                for (let k = j + 1; k < raw.length && k < j + 256 && val(k) !== ")" && val(k) !== "function"; k++) {
                    if (id(k))
                        invalid.add(val(k));
                }
            }
            scopes.push([]);
        }
        else if (v === "if" && ["=", "return", "(", ",", "{", "and", "or"].includes(prev))
            expressions++;
        else if (expressions && v === "else")
            expressions--;
        else if (v === "do" || v === "repeat" || (v === "then" && !expressions))
            scopes.push([]);
        else if (v === "end" || v === "until" || ((v === "else" || v === "elseif") && !expressions)) {
            if (scopes.length > 1)
                for (const local of scopes.pop())
                    local.end = i;
            if (v === "else")
                scopes.push([]);
        }
        const parent = braces.at(-1);
        if (v === "{") {
            const owner = prev === "=" && val(i - 3) === "local" ? val(i - 2) : undefined;
            braces.push({ owner, level: scopes.length });
        }
        else if (v === "}")
            braces.pop();
        if (parent?.owner && parent.level === scopes.length && ["{", ",", ";"].includes(prev)) {
            if (id(i) && next === "=")
                put(parent.owner, v, func(i + 2));
            if (v === "[") {
                const key = literal(i + 1);
                if (key && val(i + 2) === "]" && val(i + 3) === "=")
                    put(parent.owner, key, func(i + 4));
                else
                    invalid.add(parent.owner);
            }
        }
        if (!id(i) || member(i))
            continue;
        if (prev === "local" && next === "=") {
            if (locals.has(v))
                invalid.add(v);
            const local = { depth: scopes.length, first: i + 2, end: raw.length };
            if (val(i + 2) === "{") {
                local.fields = new Map();
                tableNames.add(v);
            }
            else if (id(i + 2) && val(i + 3) === "." && id(i + 4) && boundary(i + 5))
                aliases.set(v, i + 2);
            else if (boundary(i + 3))
                local.text = literal(i + 2);
            if (!locals.has(v))
                locals.set(v, local);
            scopes.at(-1).push(local);
        }
        else if (prev === "local" || prev === "for" || assign.has(next))
            invalid.add(v);
        if (next === "=" || next === "in") {
            for (let j = i; id(j) && val(j - 1) === "," && id(j - 2); j -= 2) {
                invalid.add(val(j));
                invalid.add(val(j - 2));
            }
        }
        if (!locals.get(v)?.fields || prev === "local" || prev === "function")
            continue;
        if (next === "." && id(i + 2)) {
            if (assign.has(val(i + 3)))
                put(v, val(i + 2), func(i + 4));
            else if (val(i + 3) === ",")
                invalid.add(v);
        }
        else if (next === "[" && literal(i + 2) && val(i + 3) === "]") {
            if (assign.has(val(i + 4)))
                put(v, literal(i + 2), func(i + 5));
        }
        else if (next !== ":")
            invalid.add(v); // escaped table, unknown index or alias
    }
    const inScope = (name, i) => {
        const local = locals.get(name);
        return local && !invalid.has(name) && i > local.first && i < local.end ? local : undefined;
    };
    const tokens = [];
    const staticEnds = new Set();
    for (let i = 0; i < raw.length; i++) {
        const t = raw[i];
        if (id(i) && aliases.has(val(i)) && !member(i)) {
            const rhs = aliases.get(val(i));
            const owner = val(rhs), field = val(rhs + 2);
            const event = val(i + 1) === ":" && connections.has(val(i + 2)) && property.test(field);
            const callback = val(i - 1) === "(" && connections.has(val(i - 2)) && val(i + 1) === ")" && locals.get(owner)?.fields;
            if (event || callback) {
                if (inScope(val(i), i) && (!callback || inScope(owner, rhs))) {
                    const base = { ...t, value: owner };
                    rawIndex.set(base, rhs);
                    tokens.push(base, { ...t, type: "op", value: "." }, { ...t, value: field });
                    continue;
                }
                if (event)
                    unknown.push(t.line);
            }
        }
        if (val(i) === "[" && (id(i - 1) || val(i - 1) === ")") && val(i + 2) === "]") {
            const key = literal(i + 1) ?? (id(i + 1) ? inScope(val(i + 1), i)?.text : undefined);
            if (key)
                staticEnds.add(i + 2);
            const callback = (val(i - 2) === "(" && connections.has(val(i - 3))) ||
                (val(i - 2) === "=" && tokens.at(-3)?.type === "name" && tokens.at(-3)?.value === "OnServerInvoke");
            if (key && (property.test(key) || callback)) {
                tokens.push({ ...t, value: "." }, { ...raw[i + 1], type: "name", value: key });
                i += 2;
                continue;
            }
        }
        if (val(i) === "]" && !staticEnds.has(i)) {
            if (val(i + 1) === ":" && connections.has(val(i + 2)))
                unknown.push(t.line);
            if (property.test("OnServerInvoke") && val(i + 1) === "=" && val(i + 2) === "function" &&
                val(i - 2) === "[" && id(i - 3) && /remote|invoke/i.test(val(i - 3)))
                unknown.push(t.line);
        }
        if (names.has(t) || (id(i) && locals.get(t.value)?.fields)) {
            positions.set(t, tokens.length);
            rawIndex.set(t, i);
        }
        tokens.push(t);
    }
    // undefined delegates to the existing resolver (module or global function).
    function resolve(start, field) {
        const name = tokens[start].value;
        if (!tableNames.has(name))
            return undefined;
        const fn = inScope(name, rawIndex.get(tokens[start]) ?? -1)?.fields?.get(field);
        const pos = fn && positions.get(fn);
        return pos != null && pos < start ? pos : null;
    }
    return { tokens, names, unknown, resolve };
}
