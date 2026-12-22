// Per-file deterministic analysis of a Luau script. Pure function of the
// file text + its instance path, so results can be cached by content hash.
// Nothing here executes project code.
import { writeGuards } from "./guards.js";
import { callArgs, readShared } from "./shared.js";
import { callbackFacts } from "./callbacks.js";
import { tokenize, parseLuauNumber } from "../luau/lexer.js";
import { extractModuleConstants, flatten } from "../luau/table.js";
import { parseLuau } from "../luau/ast.js";
import { readHalves } from "./halves.js";
import { findHabits } from "./habits.js";
import { findSlips } from "./slips.js";
import { readLifecycle } from "./lifecycle.js";
const CURRENCY_NAME = /^(coins?|cash|money|gems?|gold|diamonds?|bucks|points|tokens?|credits?|crystals?|shards?|souls|energy|strength|power)$/i;
const PROGRESS_STAT = /^(stage|level|lvl|wins?|kills?|rebirths?|xp|exp|eggs? ?hatched|steps|deaths)$/i;
const KEYWORD_KINDS = [
    { re: /checkpoint|respawnlocation|spawnlocation/i, kind: "checkpoint", label: "checkpoints" },
    { re: /\b(kill ?brick|lava|killpart|deadly)\b|killbrick|killpart/i, kind: "hazard", label: "hazards" },
    { re: /intermission|round(s|state|status|time|length)?\b|^round(?!ed|ing|corner|to|up|down|num|decimal)/i, kind: "round", label: "round loop" },
    { re: /\bteams?\b|^teams$/i, kind: "team", label: "teams" },
    { re: /^(buy|purchase)|shop|merchant|storefront|^vendor/i, kind: "shop", label: "shop" },
    { re: /upgrade|rebirth|multiplier/i, kind: "upgrade", label: "upgrades" },
    { re: /inventory|backpack|equip|unequip|hotbar/i, kind: "inventory", label: "inventory" },
    { re: /\bpets?\b|^pets?|pets?$/i, kind: "pet", label: "pets" },
    { re: /\beggs?\b|^eggs?|hatch/i, kind: "egg", label: "eggs / hatching" },
    { re: /island|zone|world\d|area\d|portal/i, kind: "zone", label: "zones / islands" },
    { re: /(?<![Rr]e)[Qq]uest(?!ion)|(^|_)[Mm]issions?|Mission|[Oo]bjective|[Aa]chievement/, kind: "quest", label: "quests" },
    { re: /tutorial|onboard|hint|guide ?arrow|walkthrough|firsttime|first_time|newplayer/i, kind: "tutorial", label: "tutorial / hints" },
    { re: /dropper|conveyor|collector|oreprocessor/i, kind: "tycoon-dropper", label: "droppers / collectors" },
    { re: /tycoon|plot|claim ?pad|ownership/i, kind: "tycoon-button", label: "tycoon plots / buttons" },
];
const SECRET_NAME = /api[_-]?key|apikey|secret|token|password|passwd|webhook|cookie|bearer|authorization/i;
/** What kind of credential a string literal looks like, or null. Never returns the value. */
export function secretKind(value, toks, i) {
    if (/^https:\/\/(?:ptb\.|canary\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[\w-]{20,}/.test(value))
        return "Discord webhook URL";
    if (value.includes("_|WARNING:-DO-NOT-SHARE-THIS"))
        return ".ROBLOSECURITY cookie";
    if (/^gh[pousr]_[A-Za-z0-9]{20,}$/.test(value))
        return "GitHub token";
    if (/^AKIA[0-9A-Z]{16}$/.test(value))
        return "AWS access key";
    if (/^sk-[A-Za-z0-9_-]{20,}$/.test(value))
        return "API secret key";
    if (/^xox[abposr]-[A-Za-z0-9-]{10,}$/.test(value))
        return "Slack token";
    // name = "..." or ["x-api-key"] = "..." with a long, placeholder-free value
    // generic: long, random-looking (letters AND digits), not a URL or asset id, not a placeholder
    if (value.length >= 20 && !/\s/.test(value) && /[A-Za-z]/.test(value) && /\d/.test(value) && !value.includes("://") && !/^(your|my|insert|replace|todo|xxx|<|\$\{)/i.test(value) && !/^(.)\1+$/.test(value)) {
        for (let k = i - 1; k >= Math.max(0, i - 4); k--) {
            const p = toks[k];
            if (p.type === "op" && !["=", "[", "]", ":", "("].includes(p.value))
                break;
            if ((p.type === "name" || p.type === "string") && SECRET_NAME.test(p.value))
                return "hard-coded credential";
        }
    }
    return null;
}
function mech(kind, name, file, instancePath, lineStart, lineEnd, method, confidence, status, detail) {
    const src = { file, lineStart, lineEnd };
    if (instancePath)
        src.instancePath = instancePath;
    const m = {
        id: `${kind}:${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}:${file}`,
        kind,
        name,
        provenance: { sources: [src], method, confidence, status },
    };
    if (detail)
        m.detail = detail;
    return m;
}
function isOp(t, v) {
    return !!t && t.type === "op" && t.value === v;
}
function isName(t, v) {
    return !!t && t.type === "name" && (v === undefined || t.value === v);
}
/** Find index of the token that closes the block opened at `start` (a `function` keyword). */
export function blockEnd(toks, start) {
    // An if after one of these is a value: local x = if a then b else c. It has no end of its own.
    const before = (t) => !!t && (t.type === "op" ? !["...", ")", "]", "}", ";"].includes(t.value) : t.type === "keyword" && ["return", "and", "or", "not"].includes(t.value));
    const open = [];
    let elseOfValue = false;
    for (let i = start; i < toks.length; i++) {
        const t = toks[i];
        if (t.type !== "keyword")
            continue;
        if (t.value === "function" || t.value === "do" || t.value === "repeat")
            open.push("block");
        else if (t.value === "if") {
            const prev = toks[i - 1];
            const value = before(prev) || (prev?.type === "keyword" && (prev.value === "then" ? open.at(-1) === "value" : prev.value === "else" && elseOfValue));
            open.push(value ? "value" : "block");
        }
        else if (t.value === "else") {
            elseOfValue = open.at(-1) === "value";
            if (elseOfValue)
                open.pop();
        }
        else if (t.value === "end" || t.value === "until") {
            open.pop();
            if (open.length === 0)
                return i;
        }
    }
    return toks.length - 1;
}
const MAX_CALL_SITES = 3000;
// Calls that can't be a project's own data function: Luau and Roblox built-ins. Skipping them
// keeps the per-file cache small (call sites are stored for every file).
const BUILTIN_CALLS = new Set(["print", "warn", "error", "pcall", "xpcall", "typeof", "type", "tostring", "tonumber", "pairs", "ipairs", "require", "assert", "select", "next", "unpack", "rawget", "rawset", "rawequal", "setmetatable", "getmetatable", "wait", "spawn", "delay", "tick", "time", "newproxy", "gcinfo"]);
const BUILTIN_LIBS = new Set(["math", "string", "table", "task", "os", "coroutine", "debug", "buffer", "utf8", "bit32", "game", "workspace", "script", "Instance", "Vector3", "Vector2", "CFrame", "Color3", "UDim2", "UDim", "Enum", "TweenInfo", "NumberSequence", "ColorSequence", "NumberRange", "Ray", "Region3", "BrickColor", "RaycastParams", "OverlapParams", "DateTime", "Random", "PhysicalProperties", "Rect", "Font"]);
/**
 * One forward pass over the file recording every distinct call site, whether it is
 * protected (same rules as lineHasPcall: pcall on the line, or inside an anonymous
 * function handed to a protecting call), and the named function it sits in.
 */
export function collectCallSites(toks) {
    const requireAliases = new Set();
    // functions defined in this file: only calls to these, or through a require alias, can reach a project's data code
    const defined = new Set();
    for (let i = 0; i + 3 < toks.length; i++) {
        const t = toks[i];
        if (t.type === "keyword" && t.value === "local" && isName(toks[i + 1]) && isOp(toks[i + 2], "=") && isName(toks[i + 3], "require"))
            requireAliases.add(toks[i + 1].value);
        if (t.type === "keyword" && t.value === "function" && isName(toks[i + 1])) {
            let k = i + 1;
            while ((isOp(toks[k + 1], ".") || isOp(toks[k + 1], ":")) && isName(toks[k + 2]))
                k += 2;
            defined.add(toks[k].value);
        }
        else if (t.type === "keyword" && t.value === "function" && isOp(toks[i - 1], "=") && isName(toks[i - 2]))
            defined.add(toks[i - 2].value);
    }
    const stack = [{ prot: false, name: "" }];
    const seen = new Set();
    const out = [];
    for (let i = 0; i < toks.length; i++) {
        const t = toks[i];
        const top = stack[stack.length - 1];
        if (t.type === "keyword") {
            if (t.value === "function") {
                let name = "";
                if (isName(toks[i + 1])) {
                    let k = i + 1;
                    name = toks[k].value;
                    while ((isOp(toks[k + 1], ".") || isOp(toks[k + 1], ":")) && isName(toks[k + 2])) {
                        k += 2;
                        name = toks[k].value;
                    }
                }
                else if (isOp(toks[i - 1], "=") && isName(toks[i - 2]))
                    name = toks[i - 2].value;
                let prot = top.prot;
                if (!prot && (isOp(toks[i - 1], "(") || isOp(toks[i - 1], ","))) {
                    const callee = calleeOfArgument(toks, i - 1);
                    if (callee !== null && !NOT_PROTECTING.has(callee))
                        prot = true;
                }
                stack.push({ prot, name: name || top.name });
            }
            else if (t.value === "do" || t.value === "if" || t.value === "repeat")
                stack.push({ ...top });
            else if ((t.value === "end" || t.value === "until") && stack.length > 1)
                stack.pop();
            continue;
        }
        if (!isName(t) || !isOp(toks[i + 1], "("))
            continue;
        if (toks[i - 1]?.type === "keyword" && toks[i - 1].value === "function")
            continue; // a definition
        const dotted = isOp(toks[i - 1], ".") || isOp(toks[i - 1], ":");
        if (dotted && (toks[i - 2]?.type === "keyword" || toks[i - 3]?.value === "function"))
            continue;
        const qual = dotted && isName(toks[i - 2]) ? toks[i - 2].value : "";
        if (!defined.has(t.value) && !(qual && requireAliases.has(qual)))
            continue;
        if (!dotted && BUILTIN_CALLS.has(t.value))
            continue;
        if (qual && BUILTIN_LIBS.has(qual))
            continue;
        const prot = top.prot;
        const key = `${t.value}|${qual}|${top.name}|${prot ? 1 : 0}`;
        if (seen.has(key))
            continue;
        seen.add(key);
        out.push([t.value, qual, top.name, prot ? 1 : 0, qual && requireAliases.has(qual) ? 1 : 0]);
        if (out.length >= MAX_CALL_SITES)
            break;
    }
    return out;
}
/**
 * Is the call at idx protected? True when an enclosing function is an anonymous function
 * passed as an argument (pcall(function() ... end), or a retry/safe-call
 * helper like attempt(function() ... end)).
 */
function lineHasPcall(toks, idx) {
    let depth = 0;
    for (let j = idx - 1; j >= Math.max(0, idx - 20_000); j--) {
        const t = toks[j];
        if (t.type !== "keyword")
            continue;
        if (t.value === "end" || t.value === "until")
            depth++;
        else if (t.value === "function" || t.value === "do" || t.value === "if" || t.value === "repeat") {
            if (depth > 0) {
                depth--;
                continue;
            }
            // an enclosing block: is it an anonymous function handed to a protecting call?
            if (t.value === "function" && (isOp(toks[j - 1], "(") || isOp(toks[j - 1], ","))) {
                const callee = calleeOfArgument(toks, j - 1);
                if (callee !== null && !NOT_PROTECTING.has(callee))
                    return true;
            }
        }
    }
    return false;
}
// Calls that take a function but don't catch its errors. Any other callee
// (pcall, xpcall, or a project's own retry/safe-call helper) counts as protecting.
const NOT_PROTECTING = new Set([
    "Connect", "ConnectParallel", "Once", "Wait", "spawn", "defer", "delay", "wrap", "create", "resume",
    "sort", "foreach", "foreachi", "map", "filter", "forEach", "BindToClose", "BindToRenderStep", "OnInvoke",
    "SetCallback", "SetCore", "GetPropertyChangedSignal",
]);
/** Name of the function being called, given the index of the "(" or "," just before an argument. */
function calleeOfArgument(toks, k) {
    let depth = 0;
    for (let j = k; j >= Math.max(0, k - 2000); j--) {
        const t = toks[j];
        if (isOp(t, ")") || isOp(t, "}") || isOp(t, "]"))
            depth++;
        else if (isOp(t, "(") || isOp(t, "{") || isOp(t, "[")) {
            if (depth > 0) {
                depth--;
                continue;
            }
            if (!isOp(t, "("))
                return null; // inside a table constructor, not a call
            // task.spawn(pcall, function() ... end) calls pcall with the function
            if ((isName(toks[j + 1], "pcall") || isName(toks[j + 1], "xpcall")) && isOp(toks[j + 2], ",") && k >= j + 2)
                return toks[j + 1].value;
            const callee = toks[j - 1];
            return callee && callee.type === "name" ? callee.value : null;
        }
    }
    return null;
}
/** Name of the nearest named function around idx (local function f / function A.b / f = function), if any. */
function enclosingFunctionName(toks, idx) {
    let depth = 0;
    for (let j = idx - 1; j >= Math.max(0, idx - 20_000); j--) {
        const t = toks[j];
        if (t.type !== "keyword")
            continue;
        if (t.value === "end" || t.value === "until")
            depth++;
        else if (t.value === "function" || t.value === "do" || t.value === "if" || t.value === "repeat") {
            if (depth > 0) {
                depth--;
                continue;
            }
            if (t.value !== "function")
                continue;
            if (isName(toks[j + 1])) {
                let k = j + 1;
                let last = toks[k].value;
                while ((isOp(toks[k + 1], ".") || isOp(toks[k + 1], ":")) && isName(toks[k + 2])) {
                    k += 2;
                    last = toks[k].value;
                }
                return last;
            }
            if (isOp(toks[j - 1], "=") && isName(toks[j - 2]))
                return toks[j - 2].value;
        }
    }
    return undefined;
}
const LIBRARY_FILE = /(^|\/)(ProfileStore|ProfileService|DataStore2|Lapis|DocumentService|Quicksave|SuphisDataStoreModule|DataKeep)(\.[a-z]+)?\.(luau|lua)$|(^|\/)(vendor|Vendor|_Index|lib\/external)\//;
/** HttpService:GetAsync(url) is a web request, not a DataStore call. */
function receiverIsHttp(toks, colonIdx, aliases) {
    const prev = toks[colonIdx - 1];
    if (isName(prev, "HttpService"))
        return true;
    if (isName(prev) && aliases.get(prev.value)?.segments.at(-1) === "HttpService")
        return true;
    return isOp(prev, ")") && toks[colonIdx - 2]?.type === "string" && toks[colonIdx - 2].value === "HttpService";
}
/** `function Store:GetAsync(` is a method definition, not a call. */
function isMethodDefinition(toks, colonIdx) {
    let j = colonIdx - 1;
    while (j >= 0 && isName(toks[j])) {
        if (isOp(toks[j - 1], "."))
            j -= 2;
        else
            break;
    }
    const before = toks[j - 1];
    return !!before && before.type === "keyword" && before.value === "function";
}
export function analyzeLuauFile(file, text, scriptType, instancePath) {
    const raw = tokenize(text);
    // Direct inline handlers need no binding pass. Keep indexed access,
    // named arguments, signal aliases and assigned callbacks on the full path.
    const bindings = scriptType !== "client" && /Connect|Once|OnServer|\]\s*=/.test(text) &&
        raw.some((t, i) => (isName(t, "RBXScriptSignal") || isOp(t, "[") || (t.value === "local" && isOp(raw[i + 2], ":"))) || (isName(t) && ((t.value === "OnServerEvent" && !isOp(raw[i + 1], ":")) ||
            (t.value === "OnServerInvoke" && isName(raw[i + 2])) ||
            (["Connect", "ConnectParallel", "Once"].includes(t.value) && isName(raw[i + 2])))));
    const callbacks = (bindings || text.includes("-=")) ? callbackFacts(raw, /^(OnServerEvent|OnServerInvoke)$/) : undefined;
    const toks = callbacks?.tokens ?? raw;
    const mechanics = [];
    const requires = [];
    const economy = [];
    const debits = [];
    const multipliers = [];
    const facts = {
        dataStoreCalls: [],
        usesDataStoreService: false,
        usesSessionLibrary: false,
        bindToClose: false,
        playerRemoving: false,
        playerAdded: false,
        remotesCreated: [],
        remotesFiredFromClient: [],
        remotesHandledOnServer: [],
        remotesFiredToClient: [],
        remotesListenedOnClient: [],
        remoteHandlers: [],
        ...(callbacks?.unknown.length ? { dynamicConnections: callbacks.unknown } : {}),
        waitForChild: [],
        promptsProductPurchase: [],
        processReceipt: false,
        feedbackSignals: [],
        tutorialSignals: [],
        leaderstatsLine: null,
        hardcodedSecrets: [],
        strings: [],
    };
    const stringSet = new Set();
    const pcallTargets = new Set();
    const nameAliases = [];
    const add = (m) => {
        if (!mechanics.some((x) => x.id === m.id))
            mechanics.push(m);
    };
    // local name -> absolute instance segments (services and aliases)
    // relative aliases keep their "<script>"/"<parent>" segments (script.Parent:WaitForChild("X"))
    const aliases = new Map();
    // local var -> Instance.new class
    const instanceVars = new Map();
    // local var -> leaderstat name (after .Name = "X")
    const statVars = new Map();
    // The same string may appear earlier as a DataStore key. Cite the assignment.
    const statLines = new Map();
    // local var -> remote instance name (Instance.new + .Name, or :WaitForChild("X"))
    const remoteVars = new Map();
    const remoteName = (n) => (n ? remoteVars.get(n) ?? n : n);
    // client: locals holding the local player (local plr = Players.LocalPlayer) or a leaderstats folder/value
    const localPlayerVars = new Set();
    const leaderVars = new Set();
    for (let i = 0; i + 3 < toks.length; i++) {
        if (!(toks[i].type === "keyword" && toks[i].value === "local" && isName(toks[i + 1]) && isOp(toks[i + 2], "=")))
            continue;
        const line = toks[i].line;
        let k = i + 3;
        let lastName = "";
        let mentionsStats = false;
        while (k < toks.length && toks[k].line === line && !(toks[k].type === "keyword" && toks[k].value === "local")) {
            const x = toks[k];
            if (isName(x))
                lastName = x.value;
            if ((isName(x) && (x.value === "leaderstats" || leaderVars.has(x.value))) || (x.type === "string" && x.value === "leaderstats"))
                mentionsStats = true;
            k++;
        }
        if (lastName === "LocalPlayer" && isName(toks[k - 1], "LocalPlayer"))
            localPlayerVars.add(toks[i + 1].value);
        if (mentionsStats)
            leaderVars.add(toks[i + 1].value);
    }
    const keywordHits = new Map();
    const noteKeyword = (word, line) => {
        for (const k of KEYWORD_KINDS) {
            if (k.re.test(word)) {
                const hit = keywordHits.get(k.kind) ?? { label: k.label, first: line, last: line, terms: new Set() };
                hit.last = Math.max(hit.last, line);
                hit.first = Math.min(hit.first, line);
                if (hit.terms.size < 6)
                    hit.terms.add(word);
                keywordHits.set(k.kind, hit);
            }
        }
    };
    /** Parse an instance path expression starting at i; returns segments + next index. */
    const parsePathExpr = (i) => {
        const start = i;
        let segments = [];
        let relative = false;
        const t = toks[i];
        if (isName(t, "script")) {
            relative = true;
            segments = ["<script>"];
            i++;
        }
        else if (isName(t, "game")) {
            i++;
        }
        else if (isName(t) && aliases.has(t.value)) {
            const a = aliases.get(t.value);
            relative = a.relative;
            segments = [...a.segments];
            i++;
        }
        else {
            // unknown base: walk past it
            i++;
            segments = null;
        }
        for (;;) {
            if (isOp(toks[i], ".") && isName(toks[i + 1])) {
                const f = toks[i + 1].value;
                if (segments) {
                    if (f === "Parent")
                        segments.push("<parent>");
                    else
                        segments.push(f);
                }
                i += 2;
            }
            else if (isOp(toks[i], ":") && isName(toks[i + 1]) && isOp(toks[i + 2], "(")) {
                const method = toks[i + 1].value;
                const arg = toks[i + 3];
                if ((method === "WaitForChild" || method === "FindFirstChild" || method === "GetService" || method === "FindService") && arg?.type === "string") {
                    if (segments)
                        segments.push(arg.value);
                    if (method === "WaitForChild" && scriptType !== "unknown")
                        facts.waitForChild.push({ name: arg.value, line: arg.line });
                    // skip to closing paren
                    let d = 0;
                    let j = i + 2;
                    do {
                        if (isOp(toks[j], "("))
                            d++;
                        else if (isOp(toks[j], ")"))
                            d--;
                        j++;
                    } while (d > 0 && j < toks.length);
                    i = j;
                }
                else
                    break;
            }
            else if (isOp(toks[i], "[") && toks[i + 1]?.type === "string" && isOp(toks[i + 2], "]")) {
                if (segments)
                    segments.push(toks[i + 1].value);
                i += 3;
            }
            else
                break;
        }
        const text = toks.slice(start, i).map((x) => (x.type === "string" ? JSON.stringify(x.value) : x.value)).join("");
        return { segments, relative, next: i, text };
    };
    // numeric constants (local COIN_REWARD = 10) so `Coins.Value += COIN_REWARD` can be read as a reward
    const numConsts = new Map();
    for (let i = 0; i + 3 < toks.length; i++) {
        if (toks[i].type === "keyword" && toks[i].value === "local" && isName(toks[i + 1]) && isOp(toks[i + 2], "=") && toks[i + 3].type === "number" && !isOp(toks[i + 4], "*") && !isOp(toks[i + 4], "+")) {
            const v = parseLuauNumber(toks[i + 3].value);
            if (v !== null)
                numConsts.set(toks[i + 1].value, v);
        }
    }
    const numAt = (x) => {
        if (!x)
            return undefined;
        if (x.type === "number")
            return x;
        if (isName(x) && numConsts.has(x.value))
            return { type: "number", value: String(numConsts.get(x.value)), line: x.line };
        return undefined;
    };
    for (let i = 0; i < toks.length; i++) {
        const t = toks[i];
        // Only infer a policy for an explicit upgrade applied to an earning multiplier.
        // Generic boosts (damage, speed, temporary bonuses) must not change the shop.
        if (scriptType !== "client" && isName(t) && /^(?:click|coin|cash|reward|earnings?|income)Multiplier$/i.test(t.value)) {
            let rhs = i + 2;
            let mode;
            if (isOp(toks[i + 1], "*="))
                mode = "stack";
            if (isOp(toks[i + 1], "=")) {
                if (isName(toks[rhs], t.value) && isOp(toks[rhs + 1], "*")) {
                    rhs += 2;
                    mode = "stack";
                }
                else if (isName(toks[rhs], "math") && isOp(toks[rhs + 1], ".") && isName(toks[rhs + 2], "max") &&
                    isOp(toks[rhs + 3], "(") && isName(toks[rhs + 4], t.value) && isOp(toks[rhs + 5], ",")) {
                    rhs += 6;
                    mode = "highest";
                }
            }
            const end = rhs + (mode === "highest" ? 4 : 3);
            if (mode && isName(toks[rhs]) && /^(?:upgrade|item|upgradeData|upgradeConfig)$/i.test(toks[rhs].value)
                && isOp(toks[rhs + 1], ".") && isName(toks[rhs + 2]) && MULT_KEY.test(toks[rhs + 2].value)
                && (mode === "stack" || isOp(toks[rhs + 3], ")"))
                && (toks[end]?.type === "eof" || toks[end]?.line !== toks[end - 1]?.line || isOp(toks[end], ";"))) {
                multipliers.push({ mode, line: t.line });
            }
        }
        if ((t.type === "name" || t.type === "string") && /^(?:\w*Sound|SoundId|SoundService|SoundGroup|AudioPlayer|PlaybackLoudness|\w*SFX)$/.test(t.value))
            facts.audioSignal = true;
        // keyword notes from identifiers and short strings
        if (t.type === "name" && !(t.value === "task" && isOp(toks[i + 1], ".")) && !(t.value === "round" && isOp(toks[i + 1], "(")))
            noteKeyword(t.value, t.line);
        if (t.type === "string" && t.value.length <= 40)
            noteKeyword(t.value, t.line);
        if (t.type === "string" && t.value.length > 0 && t.value.length <= 64 && stringSet.size < 5000)
            stringSet.add(t.value);
        if ((isName(t, "pcall") || isName(t, "xpcall")) && isOp(toks[i + 1], "(") && isName(toks[i + 2])) {
            let k = i + 2;
            const target = [toks[k].value];
            while ((isOp(toks[k + 1], ".") || isOp(toks[k + 1], ":")) && isName(toks[k + 2])) {
                k += 2;
                target.push(toks[k].value);
            }
            if (isOp(toks[k + 1], ",") || isOp(toks[k + 1], ")"))
                pcallTargets.add(target.join("."));
        }
        if (isName(t) && isOp(toks[i + 1], "=") && !isOp(toks[i - 1], ".") && isName(toks[i + 2])) {
            // A = B   or   A = B or C
            const names = [];
            let k = i + 2;
            while (isName(toks[k]) && names.length < 4) {
                names.push(toks[k].value);
                if (toks[k + 1]?.type === "keyword" && toks[k + 1].value === "or" && isName(toks[k + 2]))
                    k += 2;
                else
                    break;
            }
            const after = toks[k + 1];
            if (!after || after.type === "eof" || isOp(after, ",") || isOp(after, "}") || isOp(after, ";") || after.type === "name" || (after.type === "keyword" && after.value !== "and" && after.value !== "or"))
                for (const n of names)
                    nameAliases.push([t.value, n]);
        }
        if (t.type === "string" && t.value.length >= 12) {
            const kind = secretKind(t.value, toks, i);
            if (kind && !facts.hardcodedSecrets.some((x) => x.line === t.line))
                facts.hardcodedSecrets.push({ kind, line: t.line });
        }
        // local X = game:GetService("Y") / local X = <path>
        if (t.type === "keyword" && t.value === "local" && isName(toks[i + 1]) && isOp(toks[i + 2], "=")) {
            const name = toks[i + 1].value;
            const rhs = toks[i + 3];
            if (isName(rhs, "game") || isName(rhs, "script") || (isName(rhs) && aliases.has(rhs.value))) {
                const p = parsePathExpr(i + 3);
                const lastTok = toks[p.next - 2];
                if (isOp(toks[p.next - 1], ")") && lastTok?.type === "string")
                    remoteVars.set(name, lastTok.value);
                // Only a plain path expression makes an alias: "local f = a and a:FindFirstChild(x)"
                // or "local c = folder:Clone()" must not.
                const after = toks[p.next];
                const endsStatement = !after || after.type === "eof" || after.type === "name" || (after.type === "op" && after.value === ";") || (after.type === "keyword" && !["and", "or", "not"].includes(after.value));
                if (p.segments && endsStatement)
                    aliases.set(name, { segments: p.segments, relative: p.relative });
                else
                    aliases.delete(name);
            }
            if (isName(rhs, "Instance") && isOp(toks[i + 4], ".") && isName(toks[i + 5], "new") && toks[i + 7]?.type === "string") {
                instanceVars.set(name, toks[i + 7].value);
                const cls = toks[i + 7].value;
                if (cls === "RemoteEvent" || cls === "RemoteFunction" || cls === "UnreliableRemoteEvent") {
                    // name assigned later via .Name
                }
                if (cls === "Folder" && isOp(toks[i + 8], ",") === false) {
                    /* leaderstats folder detected through its name string */
                }
            }
        }
        // A direct debit from a named balance can bind a config price to a
        // currency after Rojo resolves the module. Never evaluate expressions.
        if (isOp(t, "-=") && isName(toks[i + 1])) {
            const simpleEnd = (j, line) => toks[j]?.type === "eof" || isOp(toks[j], ";") ||
                (toks[j]?.type === "keyword" && !["and", "or", "not"].includes(toks[j].value)) ||
                (isName(toks[j]) && toks[j].line > line);
            const direct = isOp(toks[i + 2], ".");
            const source = direct ? i + 1 : simpleEnd(i + 2, t.line) ? callbacks?.initializer(i + 1) : undefined;
            const account = isName(toks[i - 1], "Value") && isOp(toks[i - 2], ".") ? i - 3 : i - 1;
            const path = [];
            const start = source ?? -2;
            let j = start + 1;
            while (j < start + 40 && isOp(toks[j], ".") && isName(toks[j + 1])) {
                path.push(toks[j + 1].value);
                j += 2;
            }
            if (isName(toks[account]) && path.length && isName(toks[start]) && simpleEnd(j, toks[start].line) &&
                !callbacks?.invalid.has(toks[start].value)) {
                debits.push({ alias: toks[start].value, path: path.join("."), currency: toks[account].value, line: t.line });
            }
        }
        // require(...)
        if (isName(t, "require") && isOp(toks[i + 1], "(")) {
            const argTok = toks[i + 2];
            if (argTok?.type === "number") {
                requires.push({ line: t.line, expression: `require(${argTok.value})`, segments: null, relative: false });
            }
            else {
                const p = parsePathExpr(i + 2);
                const closed = isOp(toks[p.next], ")");
                // require(ref.Value) follows an ObjectValue: the target is only known at run time
                const viaValue = p.segments !== null && p.segments[p.segments.length - 1] === "Value";
                const alias = isOp(toks[i - 1], "=") && isName(toks[i - 2]) && toks[i - 3]?.type === "keyword" && toks[i - 3].value === "local" ? toks[i - 2].value : undefined;
                requires.push({ line: t.line, expression: `require(${p.text}${closed ? ")" : "...)"}`, segments: closed && !viaValue ? p.segments : null, relative: p.relative, ...(p.text.includes("WaitForChild") ? { waits: true } : {}), ...(alias ? { alias } : {}) });
                const last = p.segments?.[p.segments.length - 1];
                if (last && /profileservice|profilestore|datastore2|suphisdatastore|lapis|documentservice/i.test(last))
                    facts.usesSessionLibrary = true;
            }
        }
        // X.Name = "..."
        if (isName(t) && isOp(toks[i + 1], ".") && isName(toks[i + 2], "Name") && isOp(toks[i + 3], "=") && toks[i + 4]?.type === "string") {
            const v = t.value;
            const nm = toks[i + 4].value;
            const cls = instanceVars.get(v);
            if (cls === "RemoteEvent" || cls === "RemoteFunction" || cls === "UnreliableRemoteEvent") {
                facts.remotesCreated.push(nm);
                remoteVars.set(v, nm);
                add(mech("remote", nm, file, instancePath, t.line, t.line, "luau:Instance.new-remote", "high", "confirmed", cls));
            }
            if (cls && /^(IntValue|NumberValue|StringValue)$/.test(cls)) {
                statVars.set(v, nm);
                statLines.set(v, t.line);
            }
            if (nm === "leaderstats")
                facts.leaderstatsLine = t.line;
        }
        if (t.type === "string" && t.value === "leaderstats" && facts.leaderstatsLine === null)
            facts.leaderstatsLine = t.line;
        // stat.Value = N  (starting amount)
        if (isName(t) && statVars.has(t.value) && isOp(toks[i + 1], ".") && isName(toks[i + 2], "Value") && isOp(toks[i + 3], "=") && toks[i + 4]?.type === "number" && !isOp(toks[i + 5], "+")) {
            const v = parseLuauNumber(toks[i + 4].value);
            const statName = statVars.get(t.value);
            if (v !== null && CURRENCY_NAME.test(statName))
                economy.push({ role: "start", path: `leaderstats.${statName}`, name: statName, value: v, line: t.line, confidence: "high", method: "luau:leaderstat-initial-value" });
        }
        // a LocalScript setting a leaderstats value: only this client sees it, the server never does
        if (scriptType === "client" && isOp(t, ".") && isName(toks[i + 1], "Value") && (isOp(toks[i + 2], "=") || isOp(toks[i + 2], "+=") || isOp(toks[i + 2], "-="))) {
            let k = i - 1;
            let hit = false;
            while (k >= 0 && toks[k].line === t.line && (isName(toks[k]) || isOp(toks[k], ".") || isOp(toks[k], ":") || isOp(toks[k], "(") || isOp(toks[k], ")") || toks[k].type === "string")) {
                const x = toks[k];
                if ((isName(x) && (x.value === "leaderstats" || leaderVars.has(x.value))) || (x.type === "string" && x.value === "leaderstats"))
                    hit = true;
                k--;
            }
            if (hit && !(facts.clientStatWrites ?? []).includes(t.line))
                (facts.clientStatWrites ??= []).push(t.line);
        }
        // X.Value = X.Value + N  |  X.Value += N   (reward per action, inferred)
        if (isName(t) && isOp(toks[i + 1], ".") && isName(toks[i + 2], "Value")) {
            let numTok;
            const endsStmt = (k) => toks[k]?.line !== toks[k - 1]?.line || !(isOp(toks[k], "*") || isOp(toks[k], "/") || isOp(toks[k], ".") || isOp(toks[k], "("));
            if (isOp(toks[i + 3], "+=") && numAt(toks[i + 4]) && endsStmt(i + 5))
                numTok = numAt(toks[i + 4]);
            if (isOp(toks[i + 3], "=") && isName(toks[i + 4], t.value) && isOp(toks[i + 5], ".") && isName(toks[i + 6], "Value") && isOp(toks[i + 7], "+") && numAt(toks[i + 8]) && endsStmt(i + 9))
                numTok = numAt(toks[i + 8]);
            if (numTok) {
                const v = parseLuauNumber(numTok.value);
                const stat = statVars.get(t.value) ?? t.value;
                if (v !== null && v > 0)
                    economy.push({ role: "reward", path: `code:${stat}.Value += ${v}`, name: stat, value: v, line: t.line, confidence: "medium", method: "luau:value-increment" });
            }
        }
        // data.Coins += 5 | profile.Data.Cash += REWARD  (session-library style)
        if (isOp(t, ".") && isName(toks[i + 1]) && CURRENCY_NAME.test(toks[i + 1].value) && isOp(toks[i + 2], "+=") && numAt(toks[i + 3])) {
            const v = parseLuauNumber(numAt(toks[i + 3]).value);
            const stat = toks[i + 1].value;
            if (v !== null && v > 0 && (toks[i + 4]?.line !== toks[i + 3].line || !(isOp(toks[i + 4], "*") || isOp(toks[i + 4], "/"))))
                economy.push({ role: "reward", path: `code:${stat} += ${v}`, name: stat, value: v, line: t.line, confidence: "medium", method: "luau:field-increment" });
        }
        // AddCoins(player, 10) | Data.addCash(plr, REWARD) | GiveCurrency(player, "Coins", 5)
        if (isName(t) && /^(add|give|award|grant|increment)([A-Z_]\w*)?$/i.test(t.value) && isOp(toks[i + 1], "(") && isName(toks[i + 2]) && isOp(toks[i + 3], ",")) {
            const named = /(coins?|cash|money|gems?|gold|currency|points)$/i.exec(t.value)?.[1];
            let k = i + 4;
            let stat = named;
            if (!stat && toks[k]?.type === "string" && CURRENCY_NAME.test(toks[k].value) && isOp(toks[k + 1], ",")) {
                stat = toks[k].value;
                k += 2;
            }
            const num = numAt(toks[k]);
            if (stat && num && isOp(toks[k + 1], ")")) {
                const v = parseLuauNumber(num.value);
                if (v !== null && v > 0)
                    economy.push({ role: "reward", path: `code:${t.value}(${v})`, name: stat, value: v, line: t.line, confidence: "medium", method: "luau:reward-call" });
            }
        }
        // DataStore
        if (t.type === "string" && t.value === "DataStoreService")
            facts.usesDataStoreService = true;
        if (t.type === "string" && t.value === "MemoryStoreService")
            facts.usesMemoryStore = true;
        // pcall(store.SetAsync, store, key, value)
        if (isOp(t, ".") && isName(toks[i + 1]) && /^(GetAsync|SetAsync|UpdateAsync|RemoveAsync|IncrementAsync)$/.test(toks[i + 1].value) && isName(toks[i - 1]) && isOp(toks[i - 2], "(") && isName(toks[i - 3]) && /^x?pcall$/.test(toks[i - 3].value) && !receiverIsHttp(toks, i, aliases)) {
            const fn = enclosingFunctionName(toks, i);
            facts.dataStoreCalls.push({ method: toks[i + 1].value, line: t.line, protected: true, ...(fn ? { fn } : {}) });
        }
        if (isOp(t, ":") && isName(toks[i + 1]) && isOp(toks[i + 2], "(")) {
            const m = toks[i + 1].value;
            if (/^(GetAsync|SetAsync|UpdateAsync|RemoveAsync|IncrementAsync)$/.test(m) && !isMethodDefinition(toks, i) && !receiverIsHttp(toks, i, aliases)) {
                const fn = enclosingFunctionName(toks, i);
                facts.dataStoreCalls.push({ method: m, line: t.line, protected: lineHasPcall(toks, i), ...(fn ? { fn } : {}), ...(isName(toks[i - 1], "self") && !isOp(toks[i - 2], ".") ? { selfCall: true } : {}) });
            }
            if (m === "PromptProductPurchase")
                facts.promptsProductPurchase.push(t.line);
            if (m === "Play" || m === "Create" /* TweenService:Create */)
                facts.feedbackSignals.push({ kind: m === "Play" ? "sound/animation" : "tween", line: t.line });
            if (m === "SetCore" && toks[i + 3]?.type === "string" && toks[i + 3].value === "SendNotification")
                facts.feedbackSignals.push({ kind: "notification", line: t.line });
            if (m === "FireServer") {
                const raw = remoteNameBefore(toks, i);
                const p = remoteName(raw);
                const named = !!raw && (toks[i - 1]?.type !== "name" || remoteVars.has(raw));
                if (p)
                    facts.remotesFiredFromClient.push({ name: p, line: t.line, named });
                // FireServer(LocalPlayer, ...): the server already gets the player first, so every argument shifts by one
                const a0 = toks[i + 3];
                let k = i + 3;
                while (isName(toks[k]) && isOp(toks[k + 1], ".") && isName(toks[k + 2]))
                    k += 2;
                const endsArg = isOp(toks[k + 1], ",") || isOp(toks[k + 1], ")");
                if (scriptType === "client" && a0 && endsArg && ((isName(toks[k], "LocalPlayer") && k > i + 3) || (k === i + 3 && isName(a0) && localPlayerVars.has(a0.value)))) {
                    (facts.fireServerWithPlayer ??= []).push({ remote: p ?? "remote", line: t.line });
                }
            }
            if (m === "InvokeClient" && scriptType !== "client" && !isMethodDefinition(toks, i))
                (facts.invokeClient ??= []).push(t.line);
            if (m === "FireClient" || m === "FireAllClients") {
                const p = remoteName(remoteNameBefore(toks, i));
                if (p)
                    facts.remotesFiredToClient.push(p);
            }
        }
        if (scriptType !== "client" && isName(t, "ProcessReceipt") && isOp(toks[i + 1], "=")) {
            facts.processReceipt = true;
            add(mech("monetization", "Developer product receipts", file, instancePath, t.line, t.line, "luau:ProcessReceipt", "high", "confirmed"));
        }
        if (isName(t, "PromptGamePassPurchase") || isName(t, "UserOwnsGamePassAsync"))
            add(mech("monetization", "Game passes", file, instancePath, t.line, t.line, "luau:gamepass-api", "high", "confirmed"));
        if (isName(t, "ParticleEmitter") || (t.type === "string" && /^(ParticleEmitter|Sound|Highlight|BillboardGui)$/.test(t.value)))
            facts.feedbackSignals.push({ kind: "vfx/sfx", line: t.line });
        if (t.type === "string" && /^(Beam|Highlight)$/.test(t.value))
            facts.tutorialSignals.push({ kind: "visual pointer", line: t.line });
        // Players.PlayerAdded / PlayerRemoving / CharacterAdded / Died
        if (isOp(t, ".") && isName(toks[i + 1])) {
            const ev = toks[i + 1].value;
            if (ev === "PlayerAdded") {
                facts.playerAdded = true;
                add(mech("lifecycle", "Player joins", file, instancePath, t.line, t.line, "luau:PlayerAdded", "high", "confirmed"));
            }
            else if (ev === "PlayerRemoving") {
                facts.playerRemoving = true;
                add(mech("lifecycle", "Player leaves", file, instancePath, t.line, t.line, "luau:PlayerRemoving", "high", "confirmed"));
            }
            else if (ev === "CharacterAdded")
                add(mech("lifecycle", "Character spawns", file, instancePath, t.line, t.line, "luau:CharacterAdded", "high", "confirmed"));
            else if (ev === "Died")
                add(mech("lifecycle", "Character dies", file, instancePath, t.line, t.line, "luau:Humanoid.Died", "high", "confirmed"));
            else if (ev === "MouseButton1Click" || ev === "Activated") {
                const owner = toks[i - 1]?.type === "name" ? toks[i - 1].value : "button";
                add(mech("ui-entry", owner, file, instancePath, t.line, t.line, `luau:${ev}`, "high", "confirmed", "GUI button handler"));
            }
            else if (ev === "Triggered" && /prompt/i.test(toks[i - 1]?.value ?? "")) {
                add(mech("ui-entry", toks[i - 1].value, file, instancePath, t.line, t.line, "luau:ProximityPrompt.Triggered", "high", "confirmed", "ProximityPrompt"));
            }
            else if (ev === "MouseClick") {
                add(mech("ui-entry", toks[i - 1]?.value ?? "ClickDetector", file, instancePath, t.line, t.line, "luau:ClickDetector.MouseClick", "high", "confirmed", "ClickDetector"));
            }
            else if (ev === "OnClientEvent") {
                const p = remoteName(remoteNameBefore(toks, i));
                if (p)
                    facts.remotesListenedOnClient.push(p);
            }
            else if (ev === "OnServerEvent" || ev === "OnServerInvoke") {
                const remote = remoteName(remoteNameBefore(toks, i)) ?? "remote";
                facts.remotesHandledOnServer.push(remote);
                const h = analyzeHandler(toks, i, remote, statVars, callbacks);
                if (h)
                    facts.remoteHandlers.push({ ...h, event: t.line });
                add(mech("remote", remote, file, instancePath, t.line, h?.endLine ?? t.line, `luau:${ev}`, "high", "confirmed", "server handler"));
            }
            else if (isName(toks[i - 1], "Client") && isOp(toks[i + 2], ":") && isName(toks[i + 3], "Connect") && scriptType !== "client") {
                // Knit RemoteSignal: self.Client.Buy:Connect(function(player, ...) ... end)
                const remote = `${ev} (Knit signal)`;
                facts.remotesHandledOnServer.push(ev);
                const h = analyzeHandler(toks, i, remote, statVars, callbacks);
                if (h)
                    facts.remoteHandlers.push({ ...h, framework: "knit" });
                add(mech("remote", ev, file, instancePath, t.line, h?.endLine ?? t.line, "luau:knit-remote-signal", "high", "confirmed", "server handler (Knit)"));
            }
            else if (ev === "Touched") {
                const owner = toks[i - 1]?.type === "name" ? toks[i - 1].value : "part";
                noteKeyword(owner, t.line);
            }
        }
    }
    if (scriptType !== "client") {
        for (let i = 0; i + 2 < toks.length; i++) {
            // Knit: function ShopService.Client:Buy(player, itemId) is a remote the client can call
            if (toks[i].type === "keyword" && toks[i].value === "function" && isName(toks[i + 1]) && isOp(toks[i + 2], ".") && isName(toks[i + 3], "Client") && isOp(toks[i + 4], ":") && isName(toks[i + 5]) && isOp(toks[i + 6], "(")) {
                const remote = `${toks[i + 1].value}.Client:${toks[i + 5].value}`;
                facts.remotesHandledOnServer.push(toks[i + 5].value);
                const h = analyzeFunction(toks, i, remote, statVars);
                facts.remoteHandlers.push({ ...h, framework: "knit" });
                add(mech("remote", remote, file, instancePath, toks[i].line, h.endLine, "luau:knit-client-method", "high", "confirmed", "server handler (Knit)"));
            }
        }
        if (toks.some(t => t.value === "BindToClose" || t.value === "ProcessReceipt" || t.value === "PlayerRemoving")) {
            Object.assign(facts, readLifecycle(toks));
            facts.bindToClose = !!facts.shutdown?.length;
            facts.receipt = facts.receipts?.[0];
            if (facts.receipt && !facts.processReceipt) {
                facts.processReceipt = true;
                add(mech("monetization", "Developer product receipts", file, instancePath, facts.receipt.line, facts.receipt.line, "luau:ProcessReceipt", "high", "confirmed"));
            }
        }
    }
    // leaderstats
    if (facts.leaderstatsLine !== null) {
        for (const [variable, statName] of statVars) {
            const line = statLines.get(variable);
            if (CURRENCY_NAME.test(statName))
                add(mech("currency", statName, file, instancePath, line, line, "luau:leaderstats-value", "high", "confirmed", "leaderstat currency"));
            else if (PROGRESS_STAT.test(statName))
                add(mech("leaderstat", statName, file, instancePath, line, line, "luau:leaderstats-value", "high", "confirmed", "progress stat"));
            else
                add(mech("leaderstat", statName, file, instancePath, line, line, "luau:leaderstats-value", "medium", "confirmed"));
        }
    }
    // persistence
    if (facts.usesDataStoreService || facts.dataStoreCalls.length > 0 || facts.usesSessionLibrary) {
        const first = facts.dataStoreCalls[0]?.line ?? findLine(toks, "DataStoreService") ?? 1;
        add(mech("persistence", facts.usesSessionLibrary ? "Session-locked data library" : "DataStore", file, instancePath, first, facts.dataStoreCalls.at(-1)?.line ?? first, "luau:datastore-api", "high", "confirmed"));
    }
    // keyword-derived mechanics are inferred, not confirmed
    for (const [kind, hit] of keywordHits) {
        const terms = [...hit.terms];
        const conf = terms.length >= 2 ? "medium" : "low";
        add(mech(kind, hit.label, file, instancePath, hit.first, hit.last, "luau:identifier-keywords", conf, "inferred", `terms: ${terms.join(", ")}`));
    }
    for (const h of facts.tutorialSignals)
        noteKeyword("hint", h.line);
    // module constants -> economy candidates
    if (scriptType === "module") {
        try {
            const mc = extractModuleConstants(text);
            const value = mc.returned && mc.returned.kind === "table" ? mc.returned : undefined;
            if (value) {
                economy.push(...economyFromTable(value, "", PAID_FILE.test(file)));
                if (economy.some((e) => e.method.startsWith("config"))) {
                    add(mech("config", "Game config", file, instancePath, value.line, value.kind === "table" ? value.endLine : value.line, "luau:constant-table", "high", "confirmed", "constant data module"));
                }
            }
        }
        catch {
            /* malformed module: skip constants, keep other facts */
        }
    }
    if (scriptType !== "client") {
        const sinks = [];
        const defined = new Set();
        // nested functions get read once per enclosing definition: cap the total work per file
        let budget = 400_000;
        for (let i = 0; i + 2 < toks.length && sinks.length < 500 && budget > 0; i++) {
            if (!(toks[i].type === "keyword" && toks[i].value === "function" && isName(toks[i + 1])))
                continue;
            let k = i + 1;
            let qual;
            while (isName(toks[k]) && (isOp(toks[k + 1], ".") || isOp(toks[k + 1], ":"))) {
                qual = toks[k].value;
                k += 2;
            }
            if (!(isName(toks[k]) && isOp(toks[k + 1], "(")))
                continue;
            if (defined.size < 2000)
                defined.add(qual ? `${qual}.${toks[k].value}` : toks[k].value);
            // a sink needs a second argument (the first is the player by convention)
            let commas = 0;
            for (let q = k + 2; q < toks.length && !isOp(toks[q], ")"); q++)
                if (isOp(toks[q], ","))
                    commas++;
            if (commas === 0)
                continue;
            const fa = analyzeFunction(toks, i, toks[k].value, statVars);
            budget -= Math.max(1, blockEnd(toks, i) - i);
            const writes = fa.unvalidatedWrites.map((w) => ({ arg: fa.params.indexOf(w.param), line: w.line, ...(w.target ? { target: w.target } : {}) })).filter((w) => w.arg > 0);
            const args = [...new Set(writes.map((w) => w.arg))];
            const fwd = (fa.forwards ?? []).map((f) => ({ fn: f.fn, ...(f.qual ? { qual: f.qual } : {}), arg: f.arg, from: fa.params.indexOf(f.param), line: f.line })).filter((f) => f.from > 0).slice(0, 20);
            if (args.length || fwd.length)
                sinks.push({ fn: toks[k].value, ...(qual ? { qual } : {}), line: toks[i].line, args, ...(writes.length ? { writes: writes.slice(0, 20) } : {}), ...(fwd.length ? { forwards: fwd } : {}) });
        }
        if (sinks.length)
            facts.functionSinks = sinks;
        const shared = readShared(toks, (at, name) => analyzeFunction(toks, at, name, statVars));
        if (shared)
            facts.shared = shared;
        if (defined.size)
            facts.definedFns = [...defined];
    }
    facts.strings = [...stringSet];
    if (!LIBRARY_FILE.test(file)) {
        const script = parseLuau(text, raw);
        // Scripts under StarterGui, StarterPack and StarterCharacterScripts start again with every character.
        const persistent = /^(?:StarterPlayer\.StarterPlayerScripts|ReplicatedFirst|ReplicatedStorage)\b/.test(instancePath ?? "");
        const kind = { client: scriptType !== "server", server: scriptType === "server" || /^Server/.test(instancePath ?? ""), persistent, test: /(?:^|[/._-])(?:tests?|specs?|bench|stories|story)(?:[/._-]|$)/i.test(file) };
        const slips = script ? [...findSlips(script, kind), ...findHabits(script, kind)] : [];
        if (slips.length)
            facts.slips = slips;
        const halves = readHalves(script, toks);
        if (halves)
            facts.halves = halves;
    }
    if (pcallTargets.size)
        facts.pcallTargets = [...pcallTargets];
    const sites = collectCallSites(toks);
    if (sites.length)
        facts.callSites = sites.map((s) => s.join("\t")).join("\n");
    if (nameAliases.length)
        facts.nameAliases = nameAliases.slice(0, 500);
    if (facts.usesMemoryStore && !facts.usesDataStoreService)
        for (const c of facts.dataStoreCalls)
            c.memory = true;
    return { path: file, scriptType, mechanics, requires, economy, facts, ...(debits.length ? { debits } : {}), ...(multipliers.length ? { multipliers } : {}), ...(LIBRARY_FILE.test(file) ? { library: true } : {}) };
}
function findLine(toks, value) {
    return toks.find((t) => (t.type === "string" || t.type === "name") && t.value === value)?.line;
}
/** Name of the remote an event/method is called on: `Remotes.BuyItem.OnServerEvent`, `remote:FireServer`, `X:WaitForChild("Buy").OnServerEvent`. */
function remoteNameBefore(toks, i) {
    const prev = toks[i - 1];
    if (!prev)
        return null;
    if (prev.type === "name")
        return prev.value;
    if (isOp(prev, ")") && toks[i - 2]?.type === "string")
        return toks[i - 2].value;
    if (isOp(prev, "]") && toks[i - 2]?.type === "string")
        return toks[i - 2].value;
    return null;
}
/** Index of the `function` keyword for `local function name(`, `function name(` or `local name = function(`. */
function findFunctionDef(toks, name) {
    for (let i = 0; i + 2 < toks.length; i++) {
        const t = toks[i];
        if (t.type === "keyword" && t.value === "function" && isName(toks[i + 1], name) && isOp(toks[i + 2], "("))
            return i;
        if (isName(t, name) && isOp(toks[i + 1], "=") && toks[i + 2].type === "keyword" && toks[i + 2].value === "function" && isOp(toks[i + 3], "("))
            return i + 2;
    }
    return null;
}
/**
 * function(...) [return] Path(...) end, or function(player, ...) Path(player, ...) end:
 * the index of Path's definition in this file, when it is defined here.
 */
function forwardedTarget(toks, fnIdx) {
    if (!isOp(toks[fnIdx + 1], "("))
        return null;
    let k = fnIdx + 2;
    const params = [];
    while (k < toks.length && !isOp(toks[k], ")")) {
        if (isName(toks[k]))
            params.push(toks[k].value);
        else if (isOp(toks[k], "..."))
            params.push("...");
        k++;
    }
    if (params.at(-1) !== "...")
        return null;
    k++;
    if (toks[k]?.type === "keyword" && toks[k].value === "return")
        k++;
    if (!isName(toks[k]))
        return null;
    const path = [toks[k].value];
    k++;
    while ((isOp(toks[k], ".") || isOp(toks[k], ":")) && isName(toks[k + 1])) {
        path.push(toks[k + 1].value);
        k += 2;
    }
    if (!isOp(toks[k], "("))
        return null;
    // the arguments must be exactly the wrapper's parameters, in order
    k++;
    for (let p = 0; p < params.length; p++) {
        const want = params[p];
        if (want === "..." ? !isOp(toks[k], "...") : !isName(toks[k], want))
            return null;
        k++;
        if (p < params.length - 1) {
            if (!isOp(toks[k], ","))
                return null;
            k++;
        }
    }
    if (!isOp(toks[k], ")") || !(toks[k + 1]?.type === "keyword" && toks[k + 1].value === "end"))
        return null;
    return path.length === 1 ? findFunctionDef(toks, path[0]) : findQualifiedFunctionDef(toks, path);
}
/** `function A.b.c(` or `A.b.c = function(` in this file; returns the index of the `function` keyword. */
function findQualifiedFunctionDef(toks, path) {
    const matchesAt = (i) => {
        for (let p = 0; p < path.length; p++) {
            if (!isName(toks[i + p * 2], path[p]))
                return null;
            // Mod.sub.fn or Mod:fn (a method definition) before the last name
            if (p < path.length - 1 && !isOp(toks[i + p * 2 + 1], ".") && !(p === path.length - 2 && isOp(toks[i + p * 2 + 1], ":")))
                return null;
        }
        return i + path.length * 2 - 1; // index just after the last name
    };
    for (let i = 0; i + 2 < toks.length; i++) {
        const t = toks[i];
        if (t.type === "keyword" && t.value === "function") {
            const after = matchesAt(i + 1);
            if (after !== null && isOp(toks[after], "("))
                return i;
        }
        else if (isName(t, path[0]) && !isOp(toks[i - 1], ".")) {
            const after = matchesAt(i);
            if (after !== null && isOp(toks[after], "=") && toks[after + 1]?.type === "keyword" && toks[after + 1].value === "function" && isOp(toks[after + 2], "("))
                return after + 1;
        }
    }
    return null;
}
function isComparison(t) {
    return !!t && t.type === "op" && ["<", ">", "<=", ">="].includes(t.value);
}
/** The other side of a comparison sets a floor: 0, 1, a negative literal, or a name like MIN_AMOUNT. */
function isLowerBoundOperand(toks) {
    const [a, b] = toks;
    if (!a)
        return false;
    if (a.type === "number" && Number(a.value) <= 1)
        return true;
    if (isOp(a, "-") && b?.type === "number")
        return true;
    if (a.type === "name" && /min|floor|lowest/i.test(a.value))
        return true;
    return false;
}
/** Field names that mark a table as saved or per-player data. */
const DATA_SEG = /^(data|profile|profiles|save|saves|saved|savedata|stats|playerdata|playerstats|inventory|inventories|items|pets|eggs|currency|currencies|wallet|wallets|balance|balances|session|sessions|leaderstats|replica|upgrades|tools|weapons|units)$/i;
/** The assignment target before the operator at opIdx, when it is a path like a.b[c].d (at least one step). */
function tableWriteTarget(body, opIdx) {
    const line = body[opIdx].line;
    const segs = [];
    let j = opIdx - 1;
    while (j >= 0 && segs.length < 16) {
        const x = body[j];
        if (isName(x) && isOp(body[j - 1], ".")) {
            segs.unshift({ field: x.value });
            j -= 2;
            continue;
        }
        if (isOp(x, "]")) {
            let depth = 0;
            let k = j;
            for (; k >= Math.max(0, j - 200); k--) {
                if (isOp(body[k], "]"))
                    depth++;
                else if (isOp(body[k], "[") && --depth === 0)
                    break;
            }
            if (k < 0 || !isOp(body[k], "["))
                return null;
            segs.unshift({ index: body.slice(k + 1, j) });
            j = k - 1;
            continue;
        }
        if (!isName(x) || segs.length === 0)
            return null;
        const before = body[j - 1];
        // the root has to start the statement: a.b = 1, not f(a.b = ...) or local x.y
        if (before && before.line === line) {
            const startsStatement = (before.type === "keyword" && ["then", "do", "else", "end"].includes(before.value)) || isOp(before, ";") || isOp(before, ")");
            if (!startsStatement)
                return null;
        }
        return { root: x.value, segs };
    }
    return null;
}
const PLAYER_MEMBER = /^(UserId|Name|DisplayName|Character|CharacterAdded|leaderstats|Kick|Team|TeamColor|PlayerGui|Backpack|GetAttribute|SetAttribute|FindFirstChild|WaitForChild|IsA|AccountAge|MembershipType|LoadCharacter|DistanceFromCharacter|GetMouse|IsInGroup|GetRankInGroup|Parent|RespawnLocation|Neutral)$/;
const PERMISSION_NAME = /^(UserId|GetRankInGroup|GetRoleInGroup|IsInGroup|IsInGroupAsync|CreatorId|isAdmin|IsAdmin|is_admin|admins?|Admins?|ADMINS?|whitelist|Whitelist|WHITELIST|whitelisted|isOwner|IsOwner|owners?|Owners?|OWNERS?|hasPermission|HasPermission|permissions?|Permissions?|PERMISSIONS|isMod|IsMod|isModerator|moderators?|Moderators?|isStaff|staff|Staff|getRank|GetRank|rank|Rank|canUse|CanUse|authorized|isAuthorized|IsAuthorized)$/;
/** Client argument names that hand the client a decision the server must make: what something costs, who is an admin, how much damage. */
const TRUSTED_PARAM = /^(price|cost|itemPrice|itemCost|isAdmin|admin|isOwner|isVip|isVIP|isPremium|rank|permission|role|multiplier|reward|rewardAmount|damage|dmg|payout|isValid|verified|owned|ownsPass|hasPass|hasGamepass)$/;
const DANGEROUS_METHODS = /^(Destroy|Remove|ClearAllChildren|BreakJoints|PivotTo|SetPrimaryPartCFrame|TakeDamage|Kick)$/;
/** Calls that decide whether the caller may do something: canAcceptDeveloperCommand(player), isStaffMember(p), hasAdminRights(p). */
const PERMISSION_CALL = /^(can[A-Z]\w*|\w*(Admin|Owner|Staff|Developer|Permission|Whitelist|Authori[sz]ed|Moderator|Creator)\w*)$/;
/** Names that gate a handler to admins or staff (an ownership check like plot.Owner == player is not one). */
const ADMIN_GATE = /admin|whitelist|staff|moderator|developer|^isDev$|^devs?$|^DEVS?$|CreatorId|GetRankInGroup|GetRoleInGroup|IsInGroup|hasPermission|HasPermission|^permissions?$|^Permissions?$/i;
/** Saved settings and looks the player picks for themselves: music on/off, theme, camera, keybinds. */
const COSMETIC_FIELD = /^(settings?|preferences?|prefs|options|music|sounds?|sfx|volume|theme|themes|ui|hud|keybinds?|controls|camera|fov|sensitivity|graphics|quality|language|locale|notifications?|tutorialSeen|wallpaper|ringtone)$/i;
/** Per-frame input the client owns by nature: where it looks, which way it faces, its mouse. */
const CLIENT_INPUT = /^(facing\w*|\w*Dir|\w*Direction|look\w*|aim\w*|mouse\w*|cursor\w*|input\w*|camera\w*|moveVector|lookVector)$/;
const CUSTOM_VALIDATOR = /^(is[A-Z_]\w*|valid\w*|validate\w*|check\w*|verify\w*|sanit\w*|\w*(Valid|Allowed|Ok|OK)\w*)$/;
const VALIDATORS = new Set(["typeof", "type", "tonumber", "math", "assert", "clamp", "IsA", "table"]);
// A line break can follow an assignment, fall inside a call, or wrap
// arithmetic. A top-level semicolon always starts another statement.
const RHS_OPERATORS = new Set(["+", "-", "*", "/", "//", "%", "^", "..", "==", "~=", "<", ">", "<=", ">=", ".", ":", "::", "and", "or"]);
function writeExpression(body, start) {
    let i = start, depth = 0, conditional = 0;
    let previous = "";
    for (; i < body.length; i++) {
        const token = body[i];
        const op = token.type === "op" || token.type === "keyword" ? token.value : "";
        if (!depth) {
            if (op === ";" || op === "end" || op === "until" || op === "return" || op === "local")
                break;
            if (!conditional && (op === "else" || op === "elseif"))
                break;
            if (i > start && token.line !== body[i - 1].line &&
                !RHS_OPERATORS.has(previous) && !RHS_OPERATORS.has(op) &&
                !["if", "then", "else", "elseif", "not", "#"].includes(previous) &&
                !(conditional && ["then", "else", "elseif"].includes(op)))
                break;
            if (op === "if")
                conditional++;
            if (op === "else")
                conditional--;
        }
        if (op === "(" || op === "[" || op === "{")
            depth++;
        if (op === ")" || op === "]" || op === "}") {
            if (!depth)
                break;
            depth--;
        }
        previous = op;
    }
    return body.slice(start, i);
}
function analyzeHandler(toks, evIdx, remote, statVars, callbacks) {
    // .OnServerEvent:Connect(function(player, a, b) ... end)
    let j = evIdx + 2;
    if (isOp(toks[j], ":") && isName(toks[j + 1]) && /^(Connect|Once|ConnectParallel)$/.test(toks[j + 1].value) && isOp(toks[j + 2], "("))
        j += 3;
    else if (isOp(toks[j], "="))
        j += 1; // OnServerInvoke = function
    else
        return null;
    if (toks[j]?.type === "keyword" && toks[j].value === "nil")
        return null; // OnServerInvoke = nil takes the handler away
    let fnIdx = j;
    if (isName(toks[fnIdx]) && (isOp(toks[fnIdx + 1], ")") || toks[fnIdx + 1]?.type === "eof" || isOp(toks[fnIdx + 1], ";") || (!isOp(toks[fnIdx + 1], ".") && toks[fnIdx + 1]?.line !== toks[fnIdx].line))) {
        // handler passed by name: follow it when it's a function defined in this file
        const def = findFunctionDef(toks, toks[fnIdx].value);
        if (def !== null)
            fnIdx = def;
    }
    else if (isName(toks[fnIdx])) {
        // handler passed as a table field: Connect(Shop.onBuy) / Connect(Handlers.Shop.onBuy)
        const path = [toks[fnIdx].value];
        let q = fnIdx + 1;
        while (isOp(toks[q], ".") && isName(toks[q + 1])) {
            path.push(toks[q + 1].value);
            q += 2;
        }
        if (path.length > 1 && (isOp(toks[q], ")") || (isOp(toks[evIdx + 2], "=") &&
            (toks[q]?.type === "eof" || isOp(toks[q], ";") || toks[q]?.line !== toks[q - 1]?.line)))) {
            const field = path.length === 2 ? callbacks?.resolve(fnIdx, path[1]) : undefined;
            const def = field === undefined ? findQualifiedFunctionDef(toks, path) : field;
            if (def !== null)
                fnIdx = def;
        }
    }
    if (toks[fnIdx]?.type === "keyword" && toks[fnIdx].value === "function") {
        // a thin wrapper that only forwards its arguments: function(...) Shop:onBuy(...) end
        const target = forwardedTarget(toks, fnIdx);
        if (target !== null)
            fnIdx = target;
    }
    // Connect(limited(function(player, id) ... end)): the wrapper is not read, so it gets the benefit of the doubt
    let call = fnIdx;
    while (isName(toks[call]) && isOp(toks[call + 1], "."))
        call += 2;
    if (isName(toks[call]) && isOp(toks[call + 1], "(")) {
        const inner = callArgs(toks, call + 1).find(([a]) => toks[a].type === "keyword" && toks[a].value === "function");
        if (inner) {
            const { forwards: _, ...h } = analyzeFunction(toks, inner[0], remote, statVars);
            return { ...h, unvalidatedWrites: [], hasCooldown: true, allChecked: false };
        }
    }
    if (!(toks[fnIdx]?.type === "keyword" && toks[fnIdx].value === "function")) {
        // handler defined elsewhere: can't follow without a call graph
        return { remote, line: toks[evIdx].line, endLine: toks[evIdx].line, params: [], unvalidatedWrites: [], grantsReward: false, hasCooldown: false, validatesTypes: false, followed: false, allChecked: false };
    }
    return analyzeFunction(toks, fnIdx, remote, statVars);
}
/**
 * Read one function as if its arguments after the first come from a client
 * (the Roblox convention for remote handlers and the service functions they call).
 */
function analyzeFunction(toks, fnIdx, remote, statVars) {
    const params = [];
    let k = fnIdx + 1;
    while (isName(toks[k]) && (isOp(toks[k + 1], ".") || isOp(toks[k + 1], ":")))
        k += 2; // function Mod.sub:name(
    if (isName(toks[k]) && isOp(toks[k + 1], "("))
        k++; // function name(
    if (isOp(toks[k], "(")) {
        k++;
        while (k < toks.length && !isOp(toks[k], ")")) {
            if (isName(toks[k]))
                params.push(toks[k].value);
            if (isOp(toks[k], ":")) {
                // skip the whole type annotation: number?, {string}, (number) -> (), Map<string, number>
                k++;
                let depth = 0;
                while (k < toks.length) {
                    const x = toks[k];
                    if (isOp(x, "(") || isOp(x, "{") || isOp(x, "[") || isOp(x, "<"))
                        depth++;
                    else if (isOp(x, ")") || isOp(x, "}") || isOp(x, "]") || isOp(x, ">")) {
                        if (depth === 0)
                            break;
                        depth--;
                    }
                    else if (depth === 0 && isOp(x, ","))
                        break;
                    k++;
                }
            }
            else
                k++;
        }
    }
    // function(player, ...) forwards arguments to code that a per-handler read can't follow (Net wrappers, routers)
    let varargs = false;
    for (let q = fnIdx + 1; q < k; q++)
        if (isOp(toks[q], "..."))
            varargs = true;
    const end = blockEnd(toks, fnIdx);
    const body = toks.slice(k, end);
    const clientParams = new Set(params.slice(1));
    const validated = new Set();
    let hasCooldown = false;
    let grantsReward = false;
    const unvalidatedWrites = [];
    const lower = new Set();
    const upper = new Set();
    const nanSafe = new Set();
    const condParams = new Set();
    const condCompared = [];
    const guardCompared = new Set();
    const numericUses = [];
    const guards = writeGuards(body, params[0]);
    const writeEvidence = [];
    function recordWrite(x, target) {
        const row = guards.evidence(x.value, x.line, target);
        writeEvidence.push(row);
        if (!row.typeChecked && !row.customValidator && !unvalidatedWrites.some(w => w.param === x.value && w.line === x.line)) {
            unvalidatedWrites.push({ param: x.value, line: x.line, ...(!target.endsWith(".Value") ? { target } : {}) });
        }
    }
    function recordTarget(x) {
        const row = guards.evidence(x.value, x.line, "client-selected target", "target");
        writeEvidence.push(row);
        if (row.authorized || !row.existsOnly)
            return { checked: row.authorized };
        // An entry in an allow-list limits what the client can pick. An entry in the very table that is
        // written only says that there is something to write.
        let at = body.indexOf(x) - 1;
        const table = [];
        if (isOp(body[at], "["))
            while (isName(body[at - 1]) || isOp(body[at - 1], "."))
                table.unshift(body[--at].value);
        return guards.tables().has(table.join("")) ? { checked: false, existsOnly: true } : { checked: true };
    }
    /** local plot = Plots[plotId], then plot:Destroy(): the client picked it, so it needs a server decision too. */
    function recordFound(x, target) {
        const key = isName(x) && !clientParams.has(x.value) ? guards.found(x.value) : undefined;
        if (key && clientParams.has(key))
            writeEvidence.push(guards.evidence(key, x.line, target, "target"));
    }
    const targetUses = [];
    const forwards = [];
    // locals holding a table built here (a return value), locals holding the calling player's own data,
    // and locals looked up with a client key (local item = Items[itemId]): testing those checks the key
    const localTables = new Set();
    const playerScoped = new Set();
    const derivedFrom = new Map();
    // index: local def = Items[itemId] (a nil test proves the key exists); call: local ok = owns(player, itemId)
    const derivedKind = new Map();
    // inside a condition that tests the caller's rights: if not isAdmin(player) then return end
    let permissionGate = false;
    let inCond = false;
    for (let b = 0; b < body.length; b++) {
        const t = body[b];
        guards.step(b);
        if (t.type === "keyword" && t.value === "local" && isName(body[b + 1])) {
            let q = b + 2;
            if (isOp(body[q], ":"))
                while (q < body.length && body[q].line === t.line && !isOp(body[q], "="))
                    q++;
            if (isOp(body[q], "=")) {
                const name = body[b + 1].value;
                if (isOp(body[q + 1], "{"))
                    localTables.add(name);
                const from = [];
                let kind = "call";
                for (let c = q + 1; c < body.length && body[c].line === t.line; c++) {
                    const x = body[c];
                    if (!isName(x) || isOp(body[c - 1], ".") || isOp(body[c - 1], ":"))
                        continue;
                    if (params[0] && x.value === params[0])
                        playerScoped.add(name);
                    // a client value used as a key or an argument: Items[itemId], getItem(itemId), table.find(list, itemId)
                    if (clientParams.has(x.value) && x.value !== name && (isOp(body[c - 1], "[") || isOp(body[c - 1], "(") || isOp(body[c - 1], ","))) {
                        from.push(x.value);
                        if (isOp(body[c - 1], "["))
                            kind = "index";
                    }
                }
                if (from.length && !clientParams.has(name)) {
                    derivedFrom.set(name, from);
                    derivedKind.set(name, kind);
                }
            }
        }
        if (inCond && isName(t) && derivedFrom.has(t.value) && !isOp(body[b - 1], ".")) {
            for (const p of derivedFrom.get(t.value)) {
                condParams.add(p);
                // a lookup in the game's own table that is tested before use: only known keys get through
                validated.add(p);
                if (derivedKind.get(t.value) === "index")
                    for (const set of [lower, upper, nanSafe])
                        set.add(p);
            }
        }
        if (inCond && isName(t) && ADMIN_GATE.test(t.value))
            permissionGate = true;
        if (inCond && isName(t) && clientParams.has(t.value) && !isOp(body[b - 1], ".") && !isOp(body[b - 1], ":")) {
            // Items[itemId] in a condition: the key has to exist in the game's table
            if (isOp(body[b - 1], "[") && isOp(body[b + 1], "]"))
                for (const set of [validated, lower, upper, nanSafe])
                    set.add(t.value);
            // owns(player, itemId) / table.find(ALLOWED, key) in a condition: checked by the call
            else if ((isOp(body[b - 1], "(") || isOp(body[b - 1], ",")) && (isOp(body[b + 1], ")") || isOp(body[b + 1], ",")))
                validated.add(t.value);
            // key == "Red" / mode ~= Config.Default: compared with a fixed value
            else if ((isOp(body[b + 1], "==") || isOp(body[b + 1], "~=")) && body[b + 2] && !(body[b + 2].type === "keyword" && body[b + 2].value === "nil") && !isName(body[b + 2], t.value))
                for (const set of [validated, lower, upper, nanSafe])
                    set.add(t.value);
            else if ((isOp(body[b - 1], "==") || isOp(body[b - 1], "~=")) && !isOp(body[b + 1], ".") && !isOp(body[b + 1], ":") && !isOp(body[b + 1], "[") && !isOp(body[b + 1], "(") && body[b - 2] && !(body[b - 2].type === "keyword" && body[b - 2].value === "nil") && !isName(body[b - 2], t.value))
                for (const set of [validated, lower, upper, nanSafe])
                    set.add(t.value);
        }
        // aliases keep the client's value: local n = amount / local n = amount :: number / local n = tonumber(amount)
        if (t.type === "keyword" && t.value === "local" && isName(body[b + 1]) && isOp(body[b + 2], "=") && !clientParams.has(body[b + 1].value)) {
            const q = b + 3;
            const viaToNumber = isName(body[q], "tonumber") && isOp(body[q + 1], "(") && isName(body[q + 2]) && isOp(body[q + 3], ")");
            const src = viaToNumber ? body[q + 2] : body[q];
            let end = viaToNumber ? q + 4 : q + 1;
            if (!viaToNumber && isOp(body[end], "::"))
                while (end < body.length && body[end].line === src.line && !isOp(body[end], ";"))
                    end++;
            const endsStatement = end >= body.length || body[end].line !== src.line || isOp(body[end], ";");
            if (isName(src) && clientParams.has(src.value) && endsStatement) {
                const alias = body[b + 1].value;
                clientParams.add(alias);
                for (const set of [validated, lower, upper, nanSafe, condParams])
                    if (set.has(src.value))
                        set.add(alias);
                if (viaToNumber)
                    validated.add(alias);
            }
        }
        if (t.type === "keyword" && (t.value === "if" || t.value === "elseif" || t.value === "while")) {
            inCond = true;
            condCompared.length = 0;
        }
        else if (t.type === "keyword" && (t.value === "then" || t.value === "do")) {
            inCond = false;
            // "if amount < 1 or amount > MAX then return end" rejects bad values, and NaN fails every comparison,
            // so it slips past; "if amount >= 1 and amount <= MAX then <use> end" only runs for real numbers
            const n = body[b + 1];
            const guard = (n?.type === "keyword" && n.value === "return") || isName(n, "error") || (isName(n) && isOp(body[b + 2], ":") && isName(body[b + 3], "Kick"));
            for (const p of condCompared)
                (guard ? guardCompared : nanSafe).add(p);
        }
        else if (inCond && isName(t) && clientParams.has(t.value))
            condParams.add(t.value);
        // client values handed to another function: Economy.add(player, amount) / Economy:Add(player, amount) / give(player, amount)
        if (isName(t) && isOp(body[b + 1], "(") && !VALIDATORS.has(t.value) && !CUSTOM_VALIDATOR.test(t.value) && !inCond) {
            const qual = isOp(body[b - 1], ".") || isOp(body[b - 1], ":") ? (isName(body[b - 2]) ? body[b - 2].value : undefined) : undefined;
            let depth = 0;
            let arg = 0;
            for (let c = b + 1; c < body.length; c++) {
                const x = body[c];
                if (isOp(x, "(") || isOp(x, "{") || isOp(x, "["))
                    depth++;
                else if (isOp(x, ")") || isOp(x, "}") || isOp(x, "]")) {
                    if (--depth === 0)
                        break;
                }
                else if (depth === 1 && isOp(x, ","))
                    arg++;
                else if (depth === 1 && isName(x) && clientParams.has(x.value) && !validated.has(x.value) && (isOp(body[c - 1], ",") || isOp(body[c - 1], "("))) {
                    // give(player, amount), or a field of a message: give(player, message.amount)
                    let last = c;
                    while (isOp(body[last + 1], ".") && isName(body[last + 2]))
                        last += 2;
                    if (!isOp(body[last + 1], ",") && !isOp(body[last + 1], ")"))
                        continue;
                    forwards.push({ fn: t.value, ...(qual ? { qual } : {}), arg, param: x.value, line: x.line });
                }
            }
        }
        // the client hands over an instance and the server destroys or moves it: obj:Destroy(), target:PivotTo(...)
        if (isName(t) && clientParams.has(t.value) && isOp(body[b + 1], ":") && isName(body[b + 2]) && DANGEROUS_METHODS.test(body[b + 2].value) && !inCond && !isOp(body[b - 1], ".")) {
            targetUses.push({ param: t.value, line: t.line, ...recordTarget(t) });
        }
        if (isName(t) && isOp(body[b + 1], ":") && isName(body[b + 2]) && DANGEROUS_METHODS.test(body[b + 2].value) && !inCond && !isOp(body[b - 1], "."))
            recordFound(t, "object found by a client key");
        // x ~= x is the NaN test; typeof alone lets NaN through
        if (isName(t) && clientParams.has(t.value) && (isOp(body[b + 1], "~=") || isOp(body[b + 1], "==")) && isName(body[b + 2], t.value))
            nanSafe.add(t.value);
        if (isName(t, "math") && isOp(body[b + 1], ".") && isName(body[b + 2], "min")) {
            for (let c = b + 3; c < Math.min(body.length, b + 10); c++)
                if (isName(body[c]) && clientParams.has(body[c].value))
                    upper.add(body[c].value);
        }
        if (isName(t, "math") && isOp(body[b + 1], ".") && isName(body[b + 2]) && /^(clamp|max|abs)$/.test(body[b + 2].value)) {
            for (let c = b + 3; c < Math.min(body.length, b + 10); c++)
                if (isName(body[c]) && clientParams.has(body[c].value)) {
                    lower.add(body[c].value);
                    // math.clamp(NaN, lo, hi) returns NaN in Luau, so clamp bounds the value but doesn't stop NaN
                    if (body[b + 2].value === "clamp")
                        upper.add(body[c].value);
                }
        }
        // a project's own validator in a condition: if not isValidAmount(amount) then return end
        if (inCond && isName(t) && CUSTOM_VALIDATOR.test(t.value) && isOp(body[b + 1], "(")) {
            let depth = 0;
            for (let c = b + 1; c < body.length; c++) {
                if (isOp(body[c], "("))
                    depth++;
                else if (isOp(body[c], ")") && --depth === 0)
                    break;
                else if (isName(body[c]) && clientParams.has(body[c].value)) {
                    validated.add(body[c].value);
                    lower.add(body[c].value);
                    upper.add(body[c].value);
                    nanSafe.add(body[c].value);
                }
            }
        }
        // table.insert(profile.Data.Items, itemName): the client decides what goes into saved data
        if (isName(t, "table") && isOp(body[b + 1], ".") && isName(body[b + 2], "insert") && isOp(body[b + 3], "(") && isName(body[b + 4])) {
            let c = b + 4;
            const path = [];
            while (c < body.length && (isName(body[c]) || isOp(body[c], ".")) && path.length < 12)
                path.push(body[c++]);
            const root = path[0].value;
            if (isOp(body[c], ",") && path.length >= 3 && !localTables.has(root) && !clientParams.has(root) && path.some((x) => isName(x) && DATA_SEG.test(x.value))) {
                let depth = 0;
                for (let d = c + 1; d < body.length; d++) {
                    const x = body[d];
                    if (isOp(x, "(") || isOp(x, "{") || isOp(x, "["))
                        depth++;
                    else if (isOp(x, ")") || isOp(x, "}") || isOp(x, "]")) {
                        if (depth-- === 0)
                            break;
                    }
                    else if (depth === 0 && isName(x) && clientParams.has(x.value) && !validated.has(x.value) && !condParams.has(x.value) && !isOp(body[d - 1], ".")) {
                        unvalidatedWrites.push({ param: x.value, line: x.line, target: path.map((p) => p.value).join("") });
                    }
                }
            }
        }
        // writes into data tables: profile.Data.Coins += amount, data.Items[itemId] = (data.Items[itemId] or 0) + count
        if (t.type === "op" && (t.value === "=" || t.value === "+=" || t.value === "-=" || t.value === "*=") && !inCond) {
            const w = tableWriteTarget(body, b);
            const last = w?.segs[w.segs.length - 1];
            if (w && last && !(last.field && /^(Value|Health|WalkSpeed|JumpPower|JumpHeight|MaxHealth)$/.test(last.field)) && !localTables.has(w.root) && !clientParams.has(w.root) && !/^(game|workspace|script|_G|shared|self)$/.test(w.root)) {
                const fields = w.segs.map((s) => s.field).filter((x) => !!x);
                const lastField = last.field ?? "";
                const moneyLike = CURRENCY_NAME.test(lastField) || PROGRESS_STAT.test(lastField) || /coins|cash|money|gems|points|xp|level|currency|balance/i.test(lastField);
                const stateLike = moneyLike || /data|profile|stats|inventory|save|wallet|balance|session|replica/i.test(w.root) || fields.some((f) => DATA_SEG.test(f));
                // the player's own settings and cosmetic choices are the client's to make
                const cosmetic = fields.some((f) => COSMETIC_FIELD.test(f));
                if (stateLike && !cosmetic) {
                    const rhs = writeExpression(body, b + 1);
                    const isIncrease = t.value === "+=" || rhs.some((x) => isOp(x, "+"));
                    if (isIncrease && (CURRENCY_NAME.test(lastField) || /coins|cash|money|gems|currency/i.test(lastField)))
                        grantsReward = true;
                    const target = [w.root, ...w.segs.map((s) => (s.field ? `.${s.field}` : "[…]"))].join("");
                    for (let r = 0; r < rhs.length; r++) {
                        const x = rhs[r];
                        if (!(isName(x) && clientParams.has(x.value)) || isOp(rhs[r - 1], ".") || isOp(rhs[r - 1], ":"))
                            continue;
                        // a client key used to read config on the right side (Prices[item]) isn't the value written
                        if (isOp(rhs[r - 1], "["))
                            continue;
                        if (moneyLike || /reward|grant|amount|payout/i.test(lastField))
                            recordWrite(x, target);
                        else if (!validated.has(x.value) && !CLIENT_INPUT.test(x.value))
                            unvalidatedWrites.push({ param: x.value, line: x.line, target });
                        const arith = t.value !== "=" || ["+", "-", "*"].some((o) => isOp(rhs[r - 1], o) || isOp(rhs[r + 1], o));
                        if (arith && !isOp(rhs[r + 1], ".") && !isOp(rhs[r + 1], ":") && !isOp(rhs[r + 1], "("))
                            numericUses.push({ param: x.value, line: x.line, spend: t.value === "-=" || isOp(rhs[r - 1], "-") });
                    }
                    const ownScope = playerScoped.has(w.root) || w.root === params[0] || (w.segs.find((s) => s.index)?.index?.length === 1 && w.segs.find((s) => s.index).index[0].value === params[0]);
                    for (const s of w.segs)
                        for (const x of s.index ?? []) {
                            if (isName(x) && clientParams.has(x.value))
                                targetUses.push({ param: x.value, line: x.line, ...recordTarget(x), ...(ownScope ? { ownScope } : {}) });
                        }
                    recordFound({ ...t, type: "name", value: w.root }, target);
                }
            }
        }
        if (isName(t) && VALIDATORS.has(t.value)) {
            // mark params appearing in the next few tokens as validated
            for (let c = b + 1; c < Math.min(body.length, b + 10); c++)
                if (isName(body[c]) && clientParams.has(body[c].value))
                    validated.add(body[c].value);
        }
        if (isName(t) && /^(tick|os|time|DateTime|workspace)$/.test(t.value)) {
            const nxt = body.slice(b, b + 4).map((x) => x.value).join("");
            if (/^(tick\(|os\.clock|os\.time|time\(|workspace:GetServerTimeNow|DateTime)/.test(nxt))
                hasCooldown = true;
        }
        if (isName(t) && /cooldown|debounce|lastfire|lastused|ratelimit|throttle|limiter|spam/i.test(t.value))
            hasCooldown = true;
        // allow(player, "Rebirth") / RateLimit.check(player) style helpers
        if (isName(t) && /^(allow|canFire|tryConsume|consumeToken)$/.test(t.value) && isOp(body[b + 1], "(") && params[0] && body.slice(b + 2, b + 6).some((x) => isName(x, params[0])))
            hasCooldown = true;
        // comparisons with a client param count as validation (e.g. if amount > 0 and amount <= price)
        if (isName(t) && clientParams.has(t.value) && (isOp(body[b + 1], "<") || isOp(body[b + 1], ">") || isOp(body[b + 1], "<=") || isOp(body[b + 1], ">=") || isOp(body[b - 1], "<") || isOp(body[b - 1], ">") || isOp(body[b - 1], "<=") || isOp(body[b - 1], ">="))) {
            validated.add(t.value);
            if (inCond)
                condCompared.push(t.value);
            const other = isComparison(body[b + 1]) ? body.slice(b + 2, b + 4) : isComparison(body[b - 1]) ? [body[b - 2], body[b - 3]].filter((x) => !!x) : [];
            if (other.length && isLowerBoundOperand(other))
                lower.add(t.value);
            else if (other.length)
                upper.add(t.value);
        }
        // client value passed straight into damage
        if (isOp(t, ":") && isName(body[b + 1], "TakeDamage") && isOp(body[b + 2], "(")) {
            for (let c = b + 3; c < body.length && !isOp(body[c], ")"); c++) {
                const x = body[c];
                if (isName(x) && clientParams.has(x.value) && !validated.has(x.value))
                    unvalidatedWrites.push({ param: x.value, line: x.line });
            }
        }
        // writes through attributes: target:SetAttribute("Coins", target:GetAttribute("Coins") + amount)
        if (isOp(t, ":") && isName(body[b + 1], "SetAttribute") && isOp(body[b + 2], "(")) {
            let depth = 0;
            let comma = -1;
            let close = body.length;
            for (let c = b + 2; c < body.length; c++) {
                if (isOp(body[c], "(") || isOp(body[c], "{") || isOp(body[c], "["))
                    depth++;
                else if (isOp(body[c], ")") || isOp(body[c], "}") || isOp(body[c], "]")) {
                    if (--depth === 0) {
                        close = c;
                        break;
                    }
                }
                else if (depth === 1 && comma < 0 && isOp(body[c], ","))
                    comma = c;
            }
            if (comma > 0) {
                const rhs = body.slice(comma + 1, close);
                const attr = body[b + 3]?.type === "string" ? body[b + 3].value : "";
                // cosmetic attributes (IsSprinting, Location) are client-owned by design; stats and money are not
                const statLike = CURRENCY_NAME.test(attr) || PROGRESS_STAT.test(attr) || /coins|cash|money|gems|points|xp|level|health|damage/i.test(attr);
                for (let r = 0; r < rhs.length; r++) {
                    const x = rhs[r];
                    if (!(isName(x) && clientParams.has(x.value)))
                        continue;
                    const arith = ["+", "-", "*"].some((o) => isOp(rhs[r - 1], o) || isOp(rhs[r + 1], o));
                    if (statLike && !isOp(rhs[r - 1], "["))
                        recordWrite(x, attr);
                    else if (!validated.has(x.value) && arith)
                        unvalidatedWrites.push({ param: x.value, line: x.line });
                    if (arith && !isOp(rhs[r + 1], ".") && !isOp(rhs[r + 1], ":") && !isOp(rhs[r + 1], "("))
                        numericUses.push({ param: x.value, line: x.line, spend: isOp(rhs[r - 1], "-") });
                }
                if (statLike && isName(body[b - 1]) && clientParams.has(body[b - 1].value) && !isOp(body[b - 2], "."))
                    targetUses.push({ param: body[b - 1].value, line: body[b - 1].line, ...recordTarget(body[b - 1]) });
                if (statLike && !isOp(body[b - 2], "."))
                    recordFound(body[b - 1], attr);
            }
        }
        // writes: X.Value = ... / X.Value += ... / Humanoid.Health -= ...
        if (isOp(t, ".") && isName(body[b + 1]) && /^(Value|Health|WalkSpeed|JumpPower|JumpHeight|MaxHealth)$/.test(body[b + 1].value) && (isOp(body[b + 2], "=") || isOp(body[b + 2], "+=") || isOp(body[b + 2], "-="))) {
            const target = body[b - 1]?.type === "name" ? body[b - 1].value : "";
            const rhs = writeExpression(body, b + 3);
            const isIncrease = isOp(body[b + 2], "+=") || rhs.some((x) => isOp(x, "+"));
            if (isIncrease && body[b + 1].value === "Value" && (statVars.has(target) || CURRENCY_NAME.test(target) || PROGRESS_STAT.test(target) || /coins|cash|money|gems|points|stat/i.test(target)))
                grantsReward = true;
            const op = body[b + 2].value;
            const currency = statVars.has(target) || CURRENCY_NAME.test(target) || PROGRESS_STAT.test(target) || /coins|cash|money|gems|balance|reward|grant|currency/i.test(target);
            if (currency && rhs[0]?.type === "number" && rhs.length === 1) {
                writeEvidence.push({ param: "", line: body[b + 2].line, target, typeChecked: false, boundsChecked: false, finiteChecked: false,
                    serverDerived: true, authorized: false, unknown: false, customValidator: false });
            }
            for (let r = 0; r < rhs.length; r++) {
                const x = rhs[r];
                if (!(isName(x) && clientParams.has(x.value)))
                    continue;
                if (isOp(rhs[r - 1], "[") || isOp(rhs[r - 1], ".") || isOp(rhs[r - 1], ":"))
                    continue;
                if (currency)
                    recordWrite(x, target + ".Value");
                else if (!validated.has(x.value) && !CLIENT_INPUT.test(x.value))
                    unvalidatedWrites.push({ param: x.value, line: x.line });
                const arith = op !== "=" || ["+", "-", "*"].some((o) => isOp(rhs[r - 1], o) || isOp(rhs[r + 1], o));
                // a call or index right after the name means it isn't the number itself (e.g. amount.Value, getPrice(item))
                if (arith && !isOp(rhs[r + 1], ".") && !isOp(rhs[r + 1], ":") && !isOp(rhs[r + 1], "(") && !isOp(rhs[r - 1], "[")) {
                    numericUses.push({ param: x.value, line: x.line, spend: op === "-=" || isOp(rhs[r - 1], "-") });
                }
            }
            // which object is written is chosen by the client: target.Data.Coins.Value = ..., Stats[att].Value += ...
            let start = b - 1;
            while (start - 1 >= 0 && body[start - 1].line === t.line && !isOp(body[start - 1], ";") && !(body[start - 1].type === "keyword" && ["then", "do", "else"].includes(body[start - 1].value)))
                start--;
            const ownScope = isName(body[start], params[0]) && params.length > 0;
            for (let c = b - 1; c >= start; c--) {
                const x = body[c];
                if (isName(x) && clientParams.has(x.value) && !isOp(body[c - 1], ".") && !isOp(body[c - 1], ":"))
                    targetUses.push({ param: x.value, line: x.line, ...recordTarget(x), ...(ownScope ? { ownScope } : {}) });
            }
            recordFound(body[start], target + "." + body[b + 1].value);
        }
    }
    const used = new Set(body.filter((x) => isName(x) && clientParams.has(x.value)).map((x) => x.value));
    let firstParamUse = "unused";
    if (params[0])
        for (let q = 0; q < body.length; q++) {
            if (!isName(body[q], params[0]) || isOp(body[q - 1], ".") || isOp(body[q - 1], ":"))
                continue;
            if ((isOp(body[q + 1], ".") || isOp(body[q + 1], ":")) && isName(body[q + 2]) && PLAYER_MEMBER.test(body[q + 2].value)) {
                firstParamUse = "player";
                break;
            }
            // handed on to another function (give(player, x)) or compared with something: can't tell, treat as a player
            if (isOp(body[q - 1], "(") || isOp(body[q - 1], ",") || isOp(body[q + 1], ",") || isOp(body[q + 1], ")") || isOp(body[q - 1], "[") || isOp(body[q + 1], "==") || isOp(body[q + 1], "~=")) {
                firstParamUse = "player";
                break;
            }
            firstParamUse = "other";
        }
    const checksPermission = permissionGate || body.some((x, q) => (isName(x) && PERMISSION_NAME.test(x.value)) || (isName(x) && PERMISSION_CALL.test(x.value) && isOp(body[q + 1], "(")) || (x.type === "string" && /^(admin|admins|owner|mod|moderator|staff)$/i.test(x.value)));
    const trustedParams = [];
    for (const p of params.slice(1)) {
        if (!TRUSTED_PARAM.test(p))
            continue;
        const use = body.find((x) => isName(x, p) && !isOp(body[body.indexOf(x) - 1], ".") && !isOp(body[body.indexOf(x) + 1], "="));
        if (use)
            trustedParams.push({ param: p, line: use.line });
    }
    const allChecked = !writeEvidence.some(w => w.unknown) && [...used].every((p) => validated.has(p) || condParams.has(p) || lower.has(p));
    const seenNum = new Set();
    // a missing floor matters everywhere (negative amounts flip costs); a missing ceiling matters when the number is added
    const unboundedNumbers = numericUses
        .filter((u) => validated.has(u.param) && (!lower.has(u.param) || (!upper.has(u.param) && !u.spend)))
        .filter((u) => (seenNum.has(u.param) ? false : (seenNum.add(u.param), true)))
        .map((u) => ({ ...u, spend: numericUses.some((v) => v.param === u.param && v.spend), nanOpen: !nanSafe.has(u.param), noFloor: !lower.has(u.param), noCeiling: !upper.has(u.param) }));
    // bounded on both sides, but only by guard clauses with no NaN test: NaN passes every one of them
    const seenNan = new Set();
    const nanOpenNumbers = numericUses
        .filter((u) => validated.has(u.param) && lower.has(u.param) && upper.has(u.param) && guardCompared.has(u.param) && !nanSafe.has(u.param))
        .filter((u) => (seenNan.has(u.param) ? false : (seenNan.add(u.param), true)))
        .map(({ param, line }) => ({ param, line }));
    const seenTarget = new Set();
    // only checks that come before the use count (a later "if project.Color == ..." doesn't protect project:Destroy())
    const clientTargets = targetUses
        .filter((u) => !u.checked)
        .filter((u) => (seenTarget.has(u.param) ? false : (seenTarget.add(u.param), true)))
        .map(({ param, line, ownScope, existsOnly }) => ({ param, line, ...(ownScope ? { ownScope } : {}), ...(existsOnly ? { existsOnly } : {}) }));
    return {
        remote,
        line: toks[fnIdx].line,
        endLine: toks[end]?.line ?? toks[fnIdx].line,
        params,
        unvalidatedWrites,
        ...(unboundedNumbers.length ? { unboundedNumbers } : {}),
        ...(clientTargets.length ? { clientTargets } : {}),
        ...(nanOpenNumbers.length ? { nanOpenNumbers } : {}),
        grantsReward: grantsReward && !paysFirst(body),
        ...(params[0] ? { firstParam: params[0], firstParamUse } : {}),
        ...(checksPermission ? { checksPermission } : {}),
        ...(permissionGate ? { permissionGate } : {}),
        ...(trustedParams.length ? { trustedParams } : {}),
        hasCooldown,
        validatesTypes: validated.size > 0,
        ...(writeEvidence.length ? { writeEvidence } : {}),
        followed: !varargs,
        allChecked: allChecked && !varargs && !unvalidatedWrites.length && !unboundedNumbers.length && !clientTargets.length,
        ...(forwards.length ? { forwards: forwards.slice(0, 50) } : {}),
        ...(() => {
            const r = findRaceWindow(body);
            return r ? { raceWindow: r } : {};
        })(),
    };
}
/** `if coins.Value < cost then return end ... coins.Value = 0`: the reward is bought, so it can't be had for nothing. */
function paysFirst(body) {
    const compared = new Set();
    for (let b = 1; b + 3 < body.length; b++) {
        if (!isOp(body[b], ".") || !isName(body[b + 1]) || !isName(body[b - 1]))
            continue;
        const field = `${body[b - 1].value}.${body[b + 1].value}`, op = body[b + 2], next = body[b + 3];
        if (isComparison(op) || isComparison(body[b - 2]) || (isOp(body[b - 2], ".") && isComparison(body[b - 4])))
            compared.add(field);
        if (!compared.has(field))
            continue;
        if (isOp(op, "-="))
            return true;
        if (!isOp(op, "="))
            continue;
        if (next.type === "number" && !["+", "*"].some((o) => isOp(body[b + 4], o)))
            return true;
        if (isName(next, body[b - 1].value) && isOp(body[b + 6], "-"))
            return true;
        if (isOp(body[b + 4], ".") && isName(body[b + 5], body[b - 1].value) && isOp(body[b + 8], "-"))
            return true;
    }
    return usesUp(body);
}
/** if bag[fish] < 1 then return end ... bag[fish] -= 1: the reward costs something that runs out */
function usesUp(body) {
    const seen = [];
    let conditions = 0, text = "";
    for (let b = 0; b < body.length; b++) {
        const t = body[b];
        if (t.type === "keyword" && (t.value === "if" || t.value === "elseif"))
            conditions++;
        if (isName(t, "table") && isOp(body[b + 1], ".") && isName(body[b + 2], "remove") && isName(body[b + 4]) && conditions && seen.some((x) => x.startsWith(body[b + 4].value + "[")))
            return true;
        if (!isOp(t, "]"))
            continue;
        // back to the name in front of the brackets: bags[player][fish]
        let i = b;
        while (i >= 0 && isOp(body[i], "]")) {
            let deep = 1;
            for (i--; i >= 0 && deep; i--)
                deep += isOp(body[i], "]") ? 1 : isOp(body[i], "[") ? -1 : 0;
        }
        if (i < 0 || !isName(body[i]))
            continue;
        while (isOp(body[i - 1], ".") && isName(body[i - 2]))
            i -= 2;
        text = body.slice(i, b + 1).map((x) => x.value).join("");
        const op = body[b + 1], next = body[b + 2];
        const less = isOp(op, "-=") || isOp(op, "=") && (next?.value === "nil" || body.slice(b + 2, b + 2 + (b + 1 - i)).map((x) => x.value).join("") === text && isOp(body[b + 2 + (b + 1 - i)], "-"));
        if (less && conditions && seen.includes(text))
            return true;
        if (!less)
            seen.push(text);
    }
    return false;
}
const ASYNC_CALLEES = new Set(["spawn", "defer", "delay", "Connect", "ConnectParallel", "Once", "wrap", "create", "SetCallback", "BindToClose", "OnInvoke"]);
const LOCK_NAME = /busy|processing|inprogress|pending|lock|debounce|purchasing|buying|cooldown|mutex/i;
/**
 * Check, yield, spend: `if coins.Value >= price then ... task.wait() / store:UpdateAsync() ... coins.Value -= price`.
 * Two calls fired back to back both pass the check before either spends. Yields inside nested
 * functions (task.spawn(function() ... end)) don't count, and a per-player lock or debounce
 * anywhere in the handler turns the rule off.
 */
function findRaceWindow(body) {
    if (body.some((t) => isName(t) && LOCK_NAME.test(t.value)))
        return null;
    const checks = [];
    const yields = [];
    const blocks = [];
    let inCond = false;
    const field = (b) => `${body[b - 1].value}.${body[b + 1].value}`;
    for (let b = 0; b < body.length; b++) {
        const t = body[b];
        if (t.type === "keyword") {
            if (t.value === "function") {
                // a function passed to pcall(...) runs right here, so its yields count; a spawned,
                // connected or merely defined function runs later
                const callee = isOp(body[b - 1], "(") || isOp(body[b - 1], ",") ? calleeOfArgument(body, b - 1) : null;
                blocks.push(callee !== null && !ASYNC_CALLEES.has(callee) ? "sync-function" : "function");
            }
            else if (t.value === "do" || t.value === "if" || t.value === "repeat")
                blocks.push(t.value);
            else if ((t.value === "end" || t.value === "until") && blocks.length)
                blocks.pop();
            if (t.value === "if" || t.value === "elseif" || t.value === "while")
                inCond = true;
            else if (t.value === "then" || t.value === "do")
                inCond = false;
            continue;
        }
        const nested = blocks.includes("function");
        // a balance read in a condition: coins.Value >= price / Coins.Value < cost / profile.Cash < price
        if (inCond && !nested && isOp(t, ".") && isName(body[b + 1]) && isName(body[b - 1]) && (isComparison(body[b + 2]) || isComparison(body[b - 2])))
            checks.push({ target: field(b), idx: b, line: t.line });
        // yields: task.wait(), wait(), anything:SomethingAsync(), :InvokeClient()
        if (!nested && isName(t) && isOp(body[b + 1], "(")) {
            const qualified = isOp(body[b - 1], ".") || isOp(body[b - 1], ":");
            const yieldsHere = (t.value === "wait" && (!qualified || isName(body[b - 2], "task"))) || (qualified && (/Async$/.test(t.value) || t.value === "InvokeClient"));
            if (yieldsHere)
                yields.push({ idx: b, line: t.line, call: (qualified ? `${body[b - 2]?.value ?? ""}${body[b - 1].value}` : "") + t.value });
        }
        // a spend: X.Value -= n  /  X.Value = X.Value - n
        if (!nested && isOp(t, ".") && isName(body[b + 1]) && isName(body[b - 1])) {
            const target = field(b);
            const spend = isOp(body[b + 2], "-=") || (isOp(body[b + 2], "=") && isName(body[b + 3], body[b - 1].value) && isOp(body[b + 4], ".") && isName(body[b + 5], body[b + 1].value) && isOp(body[b + 6], "-"));
            if (!spend)
                continue;
            const check = checks.find((c) => c.target === target && c.idx < b);
            if (!check)
                continue;
            const y = yields.find((x) => x.idx > check.idx && x.idx < b);
            if (y)
                return { target, checkLine: check.line, yieldLine: y.line, writeLine: t.line, yieldCall: y.call };
        }
    }
    return null;
}
const COST_KEY = /price|cost|^(?:fee|entryfee|craftfee|purchasefee|unlockfee|chargeamount)$/i;
const MULT_KEY = /^(multiplier|mult|boost|incomemultiplier|clickmultiplier)$/i;
const REWARD_KEY = /^(reward|coinsperclick|perclick|clickreward|clickvalue|coinreward|pickupvalue|coinvalue|earn(ings)?|gain|amountperclick|value)$/i;
const PASSIVE_KEY = /persecond|per_second|ratepersecond|income|droppervalue|dropvalue|generationrate/i;
/** a per-second number that takes away (DrainPerSecond, DecayRate): not income */
const DRAIN_KEY = /drain|decay|consum|upkeep|loss|burn|cost|heat|damage/i;
/** files and config sections that hold Robux products, whose prices are Robux even under a plain Price key */
const PAID_FILE = /monetiz|gamepass|marketplace|devproduct|robux|premium/i;
const PAID_SEG = /^(gamepass(es)?|passes|devproducts?|developerproducts?|products|robux|premium|boosts?|monetization)$/i;
const START_KEY = /^start(ing)?_?(coins|cash|money|gems|balance|currency|amount)$/i;
const NAME_KEYS = ["Name", "name", "DisplayName", "Id", "id"];
const ROBUX_KEY = /robux|^r\$|^rprice$/i;
const PASS_ID_KEY = /^(gamepassid|gamepass|passid|productid|devproductid|developerproductid)$/i;
const SELL_KEY = /^(sell|sellprice|sellvalue|sellfor|sellamount|sellworth|resale|resaleprice|resalevalue|refund|refundamount)$/i;
const ODDS_KEY = /^(chance|chances|weight|odds|probability|prob|dropchance|droprate|rarityweight|percent|percentage)$/i;
export function economyFromTable(t, basePath = "", paidFile = false) {
    const out = [];
    const leaves = flatten(t, basePath);
    // path -> string value, for finding an item's Name next to its Price in one pass
    const strings = new Map();
    for (const l of leaves)
        if (l.value.kind === "string")
            strings.set(l.path, l.value.value);
    // parent path -> numeric keys under it, to read an item's effect next to its price
    const numbersByParent = new Map();
    const parentOf = (p) => {
        const segs = p.split(/\.|(?=\[)/);
        const last = segs[segs.length - 1] ?? "";
        return { parent: p.slice(0, p.length - last.length).replace(/\.$/, ""), key: last.replace(/^\[|\]$/g, "").replace(/"/g, "") };
    };
    for (const l of leaves) {
        if (l.value.kind !== "number")
            continue;
        const { parent, key } = parentOf(l.path);
        if (!parent)
            continue;
        const list = numbersByParent.get(parent) ?? [];
        list.push({ key, value: l.value.value });
        numbersByParent.set(parent, list);
    }
    const hasPriceSibling = (parent) => (numbersByParent.get(parent) ?? []).some((x) => COST_KEY.test(x.key));
    const effectOf = (parent) => {
        for (const x of numbersByParent.get(parent) ?? []) {
            if (!Number.isFinite(x.value) || x.value <= 0 || COST_KEY.test(x.key))
                continue;
            if (MULT_KEY.test(x.key) && x.value > 1)
                return { kind: "multiplier", value: x.value, key: x.key };
            if (PASSIVE_KEY.test(x.key) && !DRAIN_KEY.test(x.key))
                return { kind: "income", value: x.value, key: x.key };
        }
        return undefined;
    };
    for (const leaf of leaves) {
        if (leaf.value.kind !== "number")
            continue;
        const segs = leaf.path.split(/\.|(?=\[)/);
        const key = (segs[segs.length - 1] ?? "").replace(/^\[|\]$/g, "").replace(/"/g, "");
        const num = leaf.value.value;
        const parentPath = leaf.path.slice(0, leaf.path.length - (segs[segs.length - 1] ?? "").length).replace(/\.$/, "");
        const parentSegs = parentPath.split(/\.|\[/).map((x) => x.replace(/\]$/, "").replace(/"/g, "")).filter(Boolean);
        const own = parentSegs[parentSegs.length - 1];
        const group = parentSegs[parentSegs.length - 2];
        const itemName = siblingName(strings, parentPath) ?? (own ? (group && !/^\d+$/.test(own) ? `${own} (${singular(group)})` : own) : key);
        const siblings = numbersByParent.get(parentPath) ?? [];
        const sibling = (k) => strings.get(parentPath ? parentPath + "." + k : k);
        const unit = sibling("Currency") ?? sibling("currency") ?? sibling("Resource");
        const gate = siblings.find(s => /^(RequiredLevel|UnlockLevel|MinLevel|RequiredRebirths)$/i.test(s.key) && s.value > 0);
        const unlock = gate ? gate.key + " " + gate.value : sibling("Requires") ?? sibling("Unlock");
        const costKind = siblings.some(x => /^(gamepass|gamepassid|passid)$/i.test(x.key)) ? "gamepass" :
            siblings.some(x => /productid$/i.test(x.key)) ? "product" : undefined;
        if (START_KEY.test(key))
            out.push({ role: "start", path: leaf.path, name: key, value: num, line: leaf.value.line, confidence: "high", method: "config:starting-key" });
        else if (SELL_KEY.test(key)) {
            const cost = siblings.find((x) => COST_KEY.test(x.key) && !SELL_KEY.test(x.key) && !ROBUX_KEY.test(x.key));
            // Something that takes time to make earns its price. That is the game, not a loop.
            const made = siblings.some((x) => /(?:time|duration|seconds|cooldown)$/i.test(x.key) && x.value > 0);
            out.push({ role: "sell", path: leaf.path, name: itemName || key, value: num, line: leaf.value.line, confidence: "high", method: "config:sell-key", ...(cost && !made ? { pairedCost: cost.value } : {}) });
        }
        else if (/^(chances|odds|weights|probabilities|rates|droprates|rarities)$/i.test(own ?? "") && !COST_KEY.test(key)) {
            out.push({ role: "odds", path: leaf.path, name: key, value: num, line: leaf.value.line, confidence: "medium", method: "config:odds-table", group: parentPath });
        }
        else if (ODDS_KEY.test(key)) {
            out.push({ role: "odds", path: leaf.path, name: itemName || key, value: num, line: leaf.value.line, confidence: "high", method: "config:odds-key", group: parentOf(parentPath).parent });
        }
        else if (ROBUX_KEY.test(key) || (COST_KEY.test(key) && (paidFile || siblings.some((x) => PASS_ID_KEY.test(x.key)) || parentSegs.some((x) => PAID_SEG.test(x)) || /gamepass|game pass/i.test(itemName)))) {
            const effect = parentPath ? effectOf(parentPath) : undefined;
            out.push({ role: "paid", costKind, unlock, path: leaf.path, name: itemName || key, value: num, line: leaf.value.line, confidence: "medium", method: "config:robux-price", ...(effect ? { effect } : {}) });
        }
        // a cost per second (SprintCostPerSecond) is an ongoing drain: neither a price nor income
        else if (COST_KEY.test(key) && /per_?sec/i.test(key))
            continue;
        // CostScale, PriceMultiplier, CostGrowth: how prices grow, not a price
        else if (COST_KEY.test(key) && /scale|mult|factor|exponent|growth|rate|ratio|percent|pct|discount/i.test(key))
            continue;
        else if (COST_KEY.test(key)) {
            const effect = parentPath ? effectOf(parentPath) : undefined;
            out.push({ role: "cost", unit, unlock, path: leaf.path, name: itemName || key, value: num, line: leaf.value.line, confidence: "high", method: "config:cost-key", ...(effect ? { effect } : {}) });
        }
        else if (PASSIVE_KEY.test(key) && !DRAIN_KEY.test(key))
            out.push({ role: "passive", path: leaf.path, name: itemName || key, value: num, line: leaf.value.line, confidence: "medium", method: "config:passive-key", ...(parentPath && hasPriceSibling(parentPath) ? { itemIncome: true } : {}) });
        else if (REWARD_KEY.test(key))
            out.push({ role: "reward", path: leaf.path, name: itemName || key, value: num, line: leaf.value.line, confidence: key.toLowerCase() === "value" ? "low" : "high", method: "config:reward-key" });
        else if (/Prices?$|Costs?$/i.test(parentPath.split(".").pop() ?? ""))
            out.push({ role: "cost", unit, unlock, path: leaf.path, name: key, value: num, line: leaf.value.line, confidence: "medium", method: "config:price-table" });
    }
    return out;
}
function singular(word) {
    return word.endsWith("s") && word.length > 3 ? word.slice(0, -1) : word;
}
function siblingName(strings, parentPath) {
    if (!parentPath)
        return undefined;
    for (const k of NAME_KEYS) {
        const v = strings.get(`${parentPath}.${k}`);
        if (v !== undefined)
            return v;
    }
    return undefined;
}
