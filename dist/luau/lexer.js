// Minimal Luau tokenizer. Enough to analyse code without executing it:
// comments and string contents never leak into pattern matching on code,
// and every token keeps its line number for provenance.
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
        // quoted strings (including `interpolated`)
        if (c === '"' || c === "'" || c === "`") {
            const startLine = line;
            let j = i + 1;
            let value = "";
            while (j < n && src[j] !== c) {
                if (src[j] === "\\" && j + 1 < n) {
                    const e = src[j + 1];
                    const map = { n: "\n", t: "\t", r: "\r", "\\": "\\", '"': '"', "'": "'", "`": "`" };
                    if (e === "\n")
                        line++;
                    value += map[e] ?? e;
                    j += 2;
                    continue;
                }
                if (src[j] === "\n") {
                    if (c !== "`")
                        break; // unterminated
                    line++;
                }
                value += src[j];
                j++;
            }
            tokens.push({ type: "string", value, line: startLine });
            i = j + 1;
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
