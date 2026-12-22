// Minimal Luau tokenizer. Enough to analyse code without executing it:
// comments and string contents never leak into pattern matching on code,
// and every token keeps its line number for provenance.
const CONTEXTUAL = new Set(["type", "export", "continue"]);
const KEYWORDS = new Set([
    "and", "break", "do", "else", "elseif", "end", "false", "for", "function", "if", "in",
    "local", "nil", "not", "or", "repeat", "return", "then", "true", "until", "while",
    "continue", "type", "export",
]);
const OPS = [
    "...", "..=", "//=", "==", "~=", "<=", ">=", "..", "::", "->", "+=", "-=", "*=", "/=", "%=", "^=", "//",
    "+", "-", "*", "/", "%", "^", "#", "<", ">", "=", "(", ")", "{", "}", "[", "]", ";", ":", ",", ".", "?", "|", "&",
];
function longBracketLevel(src, i) {
    // at src[i] === "[" ; returns level for [==[ or -1
    let j = i + 1;
    let level = 0;
    while (src[j] === "=") {
        level++;
        j++;
    }
    return src[j] === "[" ? level : -1;
}
export function tokenize(src) {
    const tokens = [];
    let i = 0;
    let line = 1;
    const n = src.length;
    const countLines = (from, to) => {
        for (let k = from; k < to; k++)
            if (src.charCodeAt(k) === 10)
                line++;
    };
    while (i < n) {
        const c = src[i];
        if (c === "\n") {
            line++;
            i++;
            continue;
        }
        if (c === " " || c === "\t" || c === "\r") {
            i++;
            continue;
        }
        // comments
        if (c === "-" && src[i + 1] === "-") {
            if (src[i + 2] === "[") {
                const level = longBracketLevel(src, i + 2);
                if (level >= 0) {
                    const close = "]" + "=".repeat(level) + "]";
                    const end = src.indexOf(close, i + 4 + level);
                    const stop = end === -1 ? n : end + close.length;
                    countLines(i, stop);
                    i = stop;
                    continue;
                }
            }
            while (i < n && src[i] !== "\n")
                i++;
            continue;
        }
        // long strings
        if (c === "[") {
            const level = longBracketLevel(src, i);
            if (level >= 0) {
                const startLine = line;
                const close = "]" + "=".repeat(level) + "]";
                const contentStart = i + 2 + level;
                const end = src.indexOf(close, contentStart);
                const stop = end === -1 ? n : end;
                let value = src.slice(contentStart, stop);
                if (value.startsWith("\n"))
                    value = value.slice(1);
                countLines(i, Math.min(n, stop + close.length));
                tokens.push({ type: "string", value, line: startLine });
                i = end === -1 ? n : stop + close.length;
                continue;
            }
        }
        // quoted strings (including `interpolated {expressions}`)
        if (c === '"' || c === "'" || c === "`") {
            const startLine = line;
            const r = readQuoted(src, i, c);
            line += r.newlines;
            tokens.push({ type: "string", value: r.value, line: startLine, ...(c === "`" ? { interpolated: true } : {}) });
            i = r.end;
            continue;
        }
        // numbers
        if (/[0-9]/.test(c) || (c === "." && /[0-9]/.test(src[i + 1] ?? ""))) {
            const m = /^(0[xX][0-9a-fA-F_]+|0[bB][01_]+|(?:[0-9][0-9_]*)?\.?[0-9_]*(?:[eE][+-]?[0-9_]+)?)/.exec(src.slice(i, i + 64));
            const text = m && m[0] ? m[0] : c;
            tokens.push({ type: "number", value: text, line });
            i += text.length;
            continue;
        }
        // names
        if (/[A-Za-z_]/.test(c)) {
            let j = i + 1;
            while (j < n && /[A-Za-z0-9_]/.test(src[j]))
                j++;
            const word = src.slice(i, j);
            tokens.push({ type: KEYWORDS.has(word) ? "keyword" : "name", value: word, line });
            i = j;
            continue;
        }
        const op = OPS.find((o) => src.startsWith(o, i));
        if (op) {
            tokens.push({ type: "op", value: op, line });
            i += op.length;
            continue;
        }
        i++; // unknown char, skip
    }
    tokens.push({ type: "eof", value: "", line });
    // type, export and continue are only keywords in statement position: type(x), continue = 1
    // and t.type are ordinary names (type(x) == "number" is a common argument check)
    for (let k = 0; k < tokens.length; k++) {
        const t = tokens[k];
        if (t.type !== "keyword" || !CONTEXTUAL.has(t.value))
            continue;
        const next = tokens[k + 1];
        const prev = tokens[k - 1];
        const asName = (next && next.type === "op" && ["(", "=", ".", ":", "[", ",", ")", "==", "~=", "..", "{"].includes(next.value)) || (prev && prev.type === "op" && [".", ":", "=", "(", ",", "==", "~="].includes(prev.value));
        if (asName)
            tokens[k] = { type: "name", value: t.value, line: t.line };
    }
    return tokens;
}
export function parseLuauNumber(text) {
    const clean = text.replace(/_/g, "");
    if (/^0[xX]/.test(clean))
        return parseInt(clean.slice(2), 16);
    if (/^0[bB]/.test(clean))
        return parseInt(clean.slice(2), 2);
    const v = Number(clean);
    return Number.isFinite(v) ? v : null;
}
const ESCAPES = { n: "\n", t: "\t", r: "\r", a: "\u0007", b: "\b", f: "\f", v: "\v", "\\": "\\", '"': '"', "'": "'", "`": "`", "{": "{" };
/**
 * Read a quoted string starting at src[start] (the quote). Handles escapes,
 * `\z` (skip following whitespace, newlines included), and in backtick strings
 * `{...}` interpolations that may hold nested strings and braces. An
 * unterminated string stops at the end of the line (or of the file for
 * backticks) so one broken literal can't swallow the rest of the file.
 * Always moves forward, so it terminates on any input; nested interpolation
 * deeper than MAX_INTERP_DEPTH is not recursed into.
 */
const MAX_INTERP_DEPTH = 32;
function readQuoted(src, start, quote, nesting = 0) {
    const n = src.length;
    let j = start + 1;
    let value = "";
    let newlines = 0;
    while (j < n && src[j] !== quote) {
        const ch = src[j];
        if (ch === "\\" && j + 1 < n) {
            const e = src[j + 1];
            if (e === "z") {
                j += 2;
                while (j < n && /\s/.test(src[j])) {
                    if (src[j] === "\n")
                        newlines++;
                    j++;
                }
                continue;
            }
            if (e === "\n")
                newlines++;
            const u = e === "u" ? /^\{([0-9a-fA-F]{1,6})\}/.exec(src.slice(j + 2, j + 10)) : null;
            const x = e === "x" ? /^[0-9a-fA-F]{2}/.exec(src.slice(j + 2, j + 4)) : null;
            const dec = /[0-9]/.test(e) ? /^[0-9]{1,3}/.exec(src.slice(j + 1, j + 4)) : null;
            if (u) {
                const cp = parseInt(u[1], 16);
                value += cp <= 0x10ffff ? String.fromCodePoint(cp) : "";
                j += 2 + u[0].length;
            }
            else if (x) {
                value += String.fromCharCode(parseInt(x[0], 16));
                j += 4;
            }
            else if (dec) {
                value += String.fromCharCode(Math.min(255, parseInt(dec[0], 10)));
                j += 1 + dec[0].length;
            }
            else {
                value += ESCAPES[e] ?? e;
                j += 2;
            }
            continue;
        }
        if (ch === "\n") {
            // unterminated: stop before the newline so line numbers stay right
            if (quote !== "`")
                return { value, end: j, newlines };
            newlines++;
        }
        if (quote === "`" && ch === "{") {
            // skip the interpolated expression, keeping its text, with nested strings and braces
            let depth = 1;
            let k = j + 1;
            while (k < n && depth > 0) {
                const d = src[k];
                // nesting past MAX_INTERP_DEPTH is read as plain text, so hostile input can't blow the stack
                if ((d === '"' || d === "'" || d === "`") && nesting < MAX_INTERP_DEPTH) {
                    const inner = readQuoted(src, k, d, nesting + 1);
                    newlines += inner.newlines;
                    k = inner.end;
                    continue;
                }
                if (d === "{")
                    depth++;
                else if (d === "}")
                    depth--;
                else if (d === "\n")
                    newlines++;
                k++;
            }
            value += src.slice(j, k);
            j = k;
            continue;
        }
        value += ch;
        j++;
    }
    return { value, end: Math.min(n, j + 1), newlines };
}
/** What stands before an `if` that is a value: `x = if a then b else c`. It has no `end` of its own. */
export const beforeValue = new Set(["=", "return", "(", ",", "{", "[", "and", "or", "not", "in", "+", "-", "*", "/", "//", "%", "^", "..", "==", "~=", "<", ">", "<=", ">=", "+=", "-=", "*=", "/=", "//=", "%=", "^=", "..=", "#"]);
