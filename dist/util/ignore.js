// A small, dependency-free gitignore matcher. It covers the syntax real
// Roblox repos use: globs (*, **, ?, [..]), leading "/" anchors,
// trailing "/" for directories, "!" negation and "#" comments.
//
// Patterns come from files in the scanned project, which may be hostile, so
// matching never uses backtracking regular expressions: a pattern is compiled
// to tokens and matched with a linear-time state-set simulation
// (O(pattern length x path length)). Malformed patterns can't throw.
const MAX_PATTERN_LENGTH = 1024;
const MAX_RULES_PER_FILE = 5000;
function compile(glob) {
    const out = [];
    for (let i = 0; i < glob.length; i++) {
        const c = glob[i];
        if (c === "*") {
            if (glob[i + 1] === "*") {
                let j = i;
                while (glob[j] === "*")
                    j++;
                if (glob[j] === "/") {
                    out.push({ t: "dirs" });
                    i = j;
                }
                else {
                    out.push({ t: "globstar" });
                    i = j - 1;
                }
            }
            else if (out[out.length - 1]?.t !== "star") {
                out.push({ t: "star" });
            }
        }
        else if (c === "?") {
            out.push({ t: "any1" });
        }
        else if (c === "[") {
            const end = glob.indexOf("]", i + 2);
            if (end === -1) {
                out.push({ t: "lit", c: "[" });
                continue;
            }
            let body = glob.slice(i + 1, end);
            let negate = false;
            if (body.startsWith("!") || body.startsWith("^")) {
                negate = true;
                body = body.slice(1);
            }
            const ranges = [];
            for (let k = 0; k < body.length; k++) {
                let a = body[k];
                if (a === "\\" && k + 1 < body.length)
                    a = body[++k];
                if (body[k + 1] === "-" && k + 2 < body.length) {
                    let b = body[k + 2];
                    k += 2;
                    if (b === "\\" && k + 1 < body.length)
                        b = body[++k];
                    ranges.push(a <= b ? [a, b] : [b, a]);
                }
                else {
                    ranges.push([a, a]);
                }
            }
            out.push({ t: "class", negate, ranges });
            i = end;
        }
        else if (c === "\\" && i + 1 < glob.length) {
            out.push({ t: "lit", c: glob[i + 1] });
            i += 1;
        }
        else {
            out.push({ t: "lit", c });
        }
    }
    return out;
}
function classHas(tok, ch) {
    let hit = false;
    for (const [a, b] of tok.ranges) {
        if (ch >= a && ch <= b) {
            hit = true;
            break;
        }
    }
    return tok.negate ? !hit : hit;
}
/**
 * Does the pattern match `s`, or a leading directory of it? Unanchored
 * patterns may also start at any directory boundary (like "(?:.*\/)?").
 */
function matches(tokens, anchored, s) {
    const n = s.length;
    let cur = new Uint8Array(n + 1);
    cur[0] = 1;
    if (!anchored)
        for (let i = 1; i <= n; i++)
            if (s[i - 1] === "/")
                cur[i] = 1;
    for (const tok of tokens) {
        const next = new Uint8Array(n + 1);
        let any = false;
        switch (tok.t) {
            case "lit":
            case "any1":
            case "class":
                for (let i = 0; i < n; i++) {
                    if (!cur[i])
                        continue;
                    const ch = s[i];
                    const ok = tok.t === "lit" ? ch === tok.c : ch !== "/" && (tok.t === "any1" || classHas(tok, ch));
                    if (ok) {
                        next[i + 1] = 1;
                        any = true;
                    }
                }
                break;
            case "star":
                for (let i = 0; i <= n; i++) {
                    if (cur[i] || (i > 0 && next[i - 1] && s[i - 1] !== "/")) {
                        next[i] = 1;
                        any = true;
                    }
                }
                break;
            case "globstar":
                for (let i = 0; i <= n; i++) {
                    if (cur[i] || (i > 0 && next[i - 1])) {
                        next[i] = 1;
                        any = true;
                    }
                }
                break;
            case "dirs": {
                let seen = false;
                for (let i = 0; i <= n; i++) {
                    if (cur[i] || (seen && i > 0 && s[i - 1] === "/")) {
                        next[i] = 1;
                        any = true;
                    }
                    if (cur[i])
                        seen = true;
                }
                break;
            }
        }
        if (!any)
            return false;
        cur = next;
    }
    if (cur[n])
        return true;
    // trailing "(?:/.*)?": the pattern matched a leading directory
    for (let i = 1; i < n; i++)
        if (cur[i] && s[i] === "/")
            return true;
    return false;
}
export function parseIgnore(text, base = "") {
    const rules = [];
    for (const rawLine of text.split(/\r?\n/)) {
        if (rules.length >= MAX_RULES_PER_FILE)
            break;
        let line = rawLine.replace(/(?<!\\)\s+$/, "");
        if (!line || line.startsWith("#") || line.length > MAX_PATTERN_LENGTH)
            continue;
        let negate = false;
        if (line.startsWith("!")) {
            negate = true;
            line = line.slice(1);
        }
        else if (line.startsWith("\\!") || line.startsWith("\\#")) {
            line = line.slice(1);
        }
        let dirOnly = false;
        if (line.endsWith("/")) {
            dirOnly = true;
            line = line.slice(0, -1);
        }
        if (!line)
            continue;
        // A slash anywhere except the end anchors the pattern to the rule's base.
        const anchored = line.includes("/");
        if (line.startsWith("/"))
            line = line.slice(1);
        const tokens = compile(line);
        let required = "", run = "";
        for (const token of tokens) {
            run = token.t === "lit" ? run + token.c : "";
            if (run.length > required.length)
                required = run;
        }
        rules.push({ negate, dirOnly, anchored, tokens, required, base });
    }
    return rules;
}
export class IgnoreMatcher {
    rules = [];
    add(text, base = "") {
        this.rules.push(...parseIgnore(text, base));
        return this;
    }
    addPatterns(patterns, base = "") {
        return this.add(patterns.join("\n"), base);
    }
    /** @param rel posix path relative to project root */
    ignores(rel, isDir) {
        let ignored = false;
        for (const rule of this.rules) {
            // A later rule can only flip the state if it has the opposite sign.
            if (ignored !== rule.negate || !rel.includes(rule.required))
                continue;
            let subject = rel;
            if (rule.base) {
                if (!rel.startsWith(rule.base + "/"))
                    continue;
                subject = rel.slice(rule.base.length + 1);
            }
            if (rule.dirOnly && !isDir) {
                // dir-only rule still ignores files *inside* a matching dir
                const parts = subject.split("/");
                let hit = false;
                for (let i = 1; i < parts.length; i++) {
                    if (matches(rule.tokens, rule.anchored, parts.slice(0, i).join("/"))) {
                        hit = true;
                        break;
                    }
                }
                if (hit)
                    ignored = !rule.negate;
                continue;
            }
            if (matches(rule.tokens, rule.anchored, subject))
                ignored = !rule.negate;
        }
        return ignored;
    }
}
