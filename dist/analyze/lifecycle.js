const writes = new Set(["SetAsync", "UpdateAsync"]);
const detachedCalls = new Set(["spawn", "delay", "defer"]);
const builtins = new Set(["print", "warn", "tostring", "tonumber", "type", "typeof", "pairs", "ipairs", "wait", "assert", "GetPlayers", "GetPlayerByUserId", "FindFirstChild", "IsA"]);
/**
 * Follow a bounded set of direct, same-file callbacks. A visible call says
 * nothing about success, retries, or which fields a server actually persisted.
 * Ambiguous definitions and unresolved wrappers stay unknown.
 */
export function readLifecycle(tokens) {
    const result = {};
    const name = (i) => tokens[i]?.type === "name" ? tokens[i].value : "";
    const v = (i) => tokens[i]?.type === "string" ? "" : tokens[i]?.value ?? "";
    const entries = [];
    const definitions = new Map();
    const ends = new Map();
    const parens = new Map();
    const blocks = [], opens = [];
    const stores = new Set(), tables = new Set(), assigned = new Set();
    const ambiguous = new Set();
    for (let i = 0; i < tokens.length; i++) {
        const word = v(i), line = tokens[i].line;
        if (word === "(")
            opens.push(i);
        if (word === ")" && opens.length)
            parens.set(opens.pop(), i);
        if (word === "function" || word === "do" || word === "repeat" || word === "then")
            blocks.push(i);
        if (word === "elseif")
            blocks.pop();
        if (word === "end" || word === "until") {
            const start = blocks.pop();
            if (start !== undefined)
                ends.set(start, i);
        }
        if (word === "function") {
            const id = v(i + 2) === "(" ? name(i + 1) : v(i - 1) === "=" && v(i - 3) !== "." ? name(i - 2) : "";
            if (id) {
                if (definitions.has(id))
                    ambiguous.add(id);
                definitions.set(id, i);
            }
        }
        if (name(i) && v(i + 1) === "=" && v(i - 1) !== ".") {
            if (assigned.has(word))
                ambiguous.add(word);
            assigned.add(word);
            if (v(i + 2) === "{")
                tables.add(word);
            // Restrict writes to visible DataStore receivers. MemoryStore has
            // identically named methods and cannot establish persistence.
            let j = i + 2;
            if (v(j) === "game" && v(j + 2) === "GetService" && tokens[j + 4]?.value === "DataStoreService")
                j += 5;
            if (name(j) && v(j + 1) === ":" && ["GetDataStore", "GetOrderedDataStore"].includes(v(j + 2)) && v(j + 3) === "(")
                stores.add(word);
            if (v(j) === ")" && v(j + 1) === ":" && ["GetDataStore", "GetOrderedDataStore"].includes(v(j + 2)))
                stores.add(word);
        }
        if (word === "ProcessReceipt" && v(i + 1) === "=")
            entries.push({ kind: "receipts", arg: i + 2, line });
        if (word === "[" && tokens[i + 1]?.type === "string" && tokens[i + 1]?.value === "ProcessReceipt" && v(i + 2) === "]" && v(i + 3) === "=")
            entries.push({ kind: "receipts", arg: i + 4, line });
        if (word === "BindToClose" && v(i - 2) === "game" && v(i + 1) === "(") {
            if (v(i - 1) === ":")
                entries.push({ kind: "shutdown", arg: i + 2, line });
            if (v(i - 1) === "." && v(i + 2) === "game" && v(i + 3) === ",")
                entries.push({ kind: "shutdown", arg: i + 4, line });
        }
        if (word === "PlayerRemoving" && v(i - 1) === "." && v(i + 1) === ":" && ["Connect", "ConnectParallel", "Once"].includes(v(i + 2)) && v(i + 3) === "(")
            entries.push({ kind: "leave", arg: i + 4, line });
    }
    for (const id of ambiguous) {
        definitions.delete(id);
        stores.delete(id);
        tables.delete(id);
    }
    const callback = (at) => v(at) === "function" ? at :
        [".", ":", "[", "("].includes(v(at + 1)) ? undefined : definitions.get(name(at));
    let budget = 60000;
    for (const { kind, arg, line } of entries) {
        const receipt = kind === "receipts";
        const seen = new Set();
        const root = callback(arg);
        let unknown = false, detached = false, writeLine;
        let grants = false, retry = false, dynamicReturn = false, readsPurchaseId = false, delegated = false;
        let ram = false, update = false, grantsMissingPlayer;
        let grantLine, updateGuardAndMark = false;
        function walk(fn, depth, async, receiptArg = -1, capture) {
            const end = fn === undefined ? undefined : ends.get(fn);
            if (fn === undefined || !end || depth > 6 || seen.size >= 48 || budget <= 0) {
                unknown = true;
                return;
            }
            const key = `${fn}:${async}:${receiptArg}`;
            if (seen.has(key))
                return;
            seen.add(key);
            const open = fn + (name(fn + 1) ? 2 : 1);
            const close = parens.get(open);
            if (!close || close >= end) {
                unknown = true;
                return;
            }
            let param = capture?.param ?? "", position = 0;
            const keys = new Set(capture?.keys);
            for (let j = open + 1; j < close; j++) {
                if (--budget < 0) {
                    unknown = true;
                    return;
                }
                if (capture && name(j)) {
                    if (param === name(j))
                        param = "";
                    keys.delete(name(j));
                }
                if (position === receiptArg && (j === open + 1 || v(j - 1) === ","))
                    param = name(j);
                if (v(j) === ",")
                    position++;
            }
            const idAt = (i) => !!param && name(i) === param &&
                ((v(i + 1) === "." && name(i + 2) === "PurchaseId") ||
                    (v(i + 1) === "[" && tokens[i + 2]?.type === "string" && tokens[i + 2]?.value === "PurchaseId" && v(i + 3) === "]"));
            const interpolated = (i) => !!param && tokens[i]?.type === "string" && tokens[i].interpolated === true &&
                tokens[i].value.includes("{" + param + ".PurchaseId}");
            for (let i = close + 1; i < end; i++) {
                if (--budget < 0) {
                    unknown = true;
                    return;
                }
                const word = v(i);
                if (word === "function") {
                    const last = ends.get(i);
                    if (!last) {
                        unknown = true;
                        return;
                    }
                    i = last;
                    continue;
                }
                if (receipt) {
                    if (name(i) && v(i + 1) === "=" && v(i - 1) !== ".") {
                        if (param === word)
                            param = "";
                        keys.delete(word);
                    }
                    if (idAt(i) || interpolated(i)) {
                        readsPurchaseId = true;
                        if (v(i - 1) === "=" && name(i - 2))
                            keys.add(name(i - 2));
                    }
                    if (tables.has(word) && v(i + 1) === "[" && (idAt(i + 2) || keys.has(name(i + 2))))
                        ram = true;
                    if (word === "PurchaseGranted" && v(i - 1) === ".") {
                        grants = true;
                        grantLine ??= tokens[i].line;
                    }
                    if (word === "return" && fn === root) {
                        if (v(i + 1) === "Enum" && v(i + 3) === "ProductPurchaseDecision" && v(i + 5) === "NotProcessedYet")
                            retry = true;
                        else if (v(i + 5) !== "PurchaseGranted")
                            dynamicReturn = true;
                    }
                    if (word === "if" && grantsMissingPlayer === undefined) {
                        const j = v(i + 1) === "not" ? i + 2 : i + 1;
                        const then = j === i + 2 ? j + 1 : j + 3;
                        if (/^(player|plr|plyr|p|buyer|user)$/i.test(name(j)) && (j === i + 2 || (v(j + 1) === "==" && v(j + 2) === "nil")) &&
                            v(then) === "then" && v(then + 1) === "return" && v(then + 2) === "Enum" && v(then + 4) === "ProductPurchaseDecision" &&
                            v(then + 6) === "PurchaseGranted")
                            grantsMissingPlayer = tokens[then + 6].line;
                    }
                }
                // pcall(store.SetAsync, store, key, value)
                if (writes.has(word) && v(i - 1) === "." && v(i - 3) === "(" && /^x?pcall$/.test(v(i - 4)) && stores.has(name(i - 2))) {
                    if (async)
                        detached = true;
                    else
                        writeLine ??= tokens[i].line;
                    continue;
                }
                if (!name(i) || v(i + 1) !== "(")
                    continue;
                const member = v(i - 1) === "." || v(i - 1) === ":";
                if (writes.has(word) && v(i - 1) === ":") {
                    if (!stores.has(name(i - 2)) || v(i - 3) === ".") {
                        unknown = true;
                        continue;
                    }
                    if (async)
                        detached = true;
                    else
                        writeLine ??= tokens[i].line;
                    if (receipt && word === "UpdateAsync" && !async) {
                        const finish = parens.get(i + 1) ?? i;
                        const checked = new Set();
                        for (let k = i + 2; k < finish; k++) {
                            if (--budget < 0) {
                                unknown = true;
                                return;
                            }
                            if (!idAt(k) && !keys.has(name(k)))
                                continue;
                            update = readsPurchaseId = true;
                            // Recognize a simple early-return test and subsequent mark on
                            // the same table in the same call. Reward atomicity stays unknown.
                            const table = name(k - 2);
                            const after = k + (idAt(k) ? (v(k + 1) === "." ? 3 : 4) : 1);
                            if (!table || v(k - 1) !== "[" || v(after) !== "]")
                                continue;
                            if (v(k - 3) === "if" && v(after + 1) === "then" && v(after + 2) === "return")
                                checked.add(table);
                            if (checked.has(table) && v(after + 1) === "=" && v(after + 2) === "true")
                                updateGuardAndMark = true;
                        }
                    }
                    continue;
                }
                const later = detachedCalls.has(word) && (!member || v(i - 2) === "task");
                if (later || (!member && (word === "pcall" || word === "xpcall"))) {
                    let start = i + 2;
                    if (word === "delay")
                        start = v(i + 3) === "," ? i + 4 : -1;
                    const closure = receipt && v(start) === "function" ? { param, keys } : undefined;
                    if (closure)
                        budget -= keys.size;
                    walk(callback(start), depth + 1, async || later, -1, closure);
                    continue;
                }
                if (builtins.has(word))
                    continue;
                let forwarded = -1;
                if (receipt && param) {
                    for (let j = i + 2, pos = 0; j < Math.min(end, i + 18); j++) {
                        if (v(j) === "(" || v(j) === ")")
                            break;
                        if (v(j) === ",")
                            pos++;
                        if (name(j) === param && [",", "("].includes(v(j - 1)) && [",", ")"].includes(v(j + 1)))
                            forwarded = pos;
                    }
                    if (forwarded >= 0 || v(i - 1) === "return" || (member && v(i - 3) === "return"))
                        delegated = true;
                }
                if (!member && definitions.has(word))
                    walk(definitions.get(word), depth + 1, async, forwarded);
                else
                    unknown = true;
            }
        }
        walk(root, 0, false, receipt ? 0 : -1);
        if (receipt) {
            const observation = !grants ? (retry && !dynamicReturn && !unknown && !delegated ? "retry-only" : "unresolved") :
                update ? "id-in-update" : ram ? "memory-table" : unknown ? "unresolved" : readsPurchaseId ? "id-only" : "no-id";
            (result.receipts ??= []).push({
                line, endLine: Math.max(line, tokens[ends.get(root ?? -1) ?? -1]?.line ?? line),
                observation, durability: observation === "retry-only" ? "NOT_APPLICABLE" : "NOT_VERIFIED",
                readsPurchaseId, updateGuardAndMark, grants, grantLine, grantsMissingPlayer, delegated,
            });
        }
        else {
            (result[kind] ??= []).push({ line, writeLine, observation: writeLine ? "write-observed" : detached ? "detached" : unknown ? "unknown" : "no-write" });
        }
    }
    return result;
}
