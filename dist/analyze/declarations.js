// Remove only the annotation of an initialized single local. At top level
// follow type atoms, qualified names, optional, union and arrow suffixes.
// Nested table types, type packs and typeof expressions have their own
// delimiters. A field assignment inside typeof is never the initializer.
export function declarations(input) {
    const hints = new Set();
    const tokens = [];
    const v = (i) => input[i]?.type === "string" ? "<string>" : input[i]?.value;
    const close = { "(": ")", "{": "}", "[": "]", "<": ">" };
    for (let i = 0; i < input.length; i++) {
        tokens.push(input[i]);
        if (v(i - 1) !== "local" || input[i].type !== "name" || v(i + 1) !== ":")
            continue;
        const stack = [];
        let atom = false;
        for (let j = i + 2; j < input.length && j < i + 512; j++) {
            const t = input[j], op = v(j);
            if (op === "RBXScriptSignal")
                hints.add(input[i].value);
            if (stack.length) {
                if (op === stack.at(-1))
                    stack.pop();
                else if (t.type === "op" && Object.hasOwn(close, op) && (op !== "<" || !stack.includes(")"))) {
                    if (stack.length >= 64)
                        break;
                    stack.push(close[op]);
                }
                else if ([")", "}", "]"].includes(op))
                    break;
                continue;
            }
            if (op === "=" && atom) {
                i = j - 1;
                break;
            }
            if (t.type === "op" && Object.hasOwn(close, op)) {
                stack.push(close[op]);
                atom = true;
            }
            else if (atom && ["|", "&", "->", "."].includes(op))
                atom = false;
            else if (atom && (op === "?" || op === "..."))
                continue;
            else if (!atom && (t.type === "name" || t.type === "string" || ["nil", "true", "false", "..."].includes(op)))
                atom = true;
            else
                break;
        }
    }
    return { tokens, hints };
}
