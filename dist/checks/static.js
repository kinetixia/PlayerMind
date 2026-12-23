// Static (level A) rules. Each rule states exactly what it saw and how sure
// it is. Rules about player experience are hypotheses by construction.
import { shortId } from "../util/hash.js";
import { joinHalves } from "../analyze/halves.js";
import { SLIP_LIMITS, missingText, slipText } from "./slips.js";
import { buildFlow, MAX_HOPS } from "../analyze/flow.js";
/** Where each rule stops looking: why a finding (or its absence) may be incomplete. */
const RULE_LIMITS = {
    ...SLIP_LIMITS,
    "integrity/unvalidated-remote-write": "Reads the handler body (Connect, Once, ConnectParallel, OnServerInvoke), local aliases of client values, functions it names in the same file (also as table fields like Shop.onBuy), and module functions up to 6 calls deep (through require aliases, the same file, or a Service.f name that is unique in the project; a bare f() call never leaves its file). Arguments forwarded with ... aren't followed, and validation done in a wrapper, middleware or framework isn't seen. Writes into the player's settings (music, theme, camera, keybinds), per-frame input (facing direction, mouse, aim) and handlers gated by an admin/staff check aren't reported.",
    "integrity/client-number-out-of-range": "Bounds count when they come from comparisons, math.clamp/min/max/abs or a validator function in a condition before the use. NaN is only treated as handled by an explicit x ~= x test (math.clamp passes NaN through in Luau). Guard objects and schema libraries aren't followed.",
    "integrity/client-chosen-target": "Only checks that come before the write or destroy in the same handler count. Ownership checks in other functions aren't followed.",
    "integrity/nan-passes-guard": "Only reported when a client number is bounded on both sides by guard clauses that return early, has no x ~= x test, and then changes server state. What NaN does to an IntValue or a DataStore save depends on the value type and hasn't been confirmed in Studio.",
    "integrity/check-then-spend-race": "Looks for a balance read in a condition, a yield (task.wait, wait, any ...Async call, InvokeClient) and a spend of the same value in one handler. Yields inside functions the handler calls, and locks kept in another module, aren't seen.",
    "integrity/reward-remote-no-cooldown": "Looks for time checks, names like cooldown, debounce, throttle or limiter, and allow(player, ...) helpers inside the handler. Rate limits in a shared networking layer aren't seen.",
    "integrity/client-decides-trusted-value": "Fires on client argument names that say the client makes the decision (price, cost, isAdmin, damage, reward). A parameter with a neutral name that carries the same thing isn't recognised.",
    "integrity/admin-remote-without-permission-check": "Recognises admin remotes by name (admin, kick, ban, give/set cash, command) and looks for UserId, group rank, admin lists or permission calls in the handler. A check done in a wrapper or middleware isn't seen.",
    "integrity/server-invokes-client": "Every server-side InvokeClient call is reported, one finding per file; a project may already wrap it with a timeout playermind doesn't follow.",
    "logic/handler-first-param-not-player": "Fires only when the first parameter has a name like amount or itemId and isn't used like a Player (UserId, Character, leaderstats, passed on).",
    "logic/fireserver-sends-local-player": "Recognises Players.LocalPlayer and locals assigned from it.",
    "logic/client-writes-leaderstats": "Looks for .Value writes on a path through leaderstats in client scripts, or on a local assigned from one on a single line.",
    "monetization/receipt-grants-missing-player": "Recognises an if-not-player branch that returns PurchaseGranted inside the ProcessReceipt callback in the same file.",
    "monetization/receipt-not-idempotent": "Looks for a grant and a receipt ID check. Dynamic keys, wrappers and external modules can hide deduplication.",
    "monetization/receipt-durability-unverified": "Follows up to six same-file calls. Only a replay test can confirm durable grant behavior.",
    "integrity/hardcoded-secret": "Pattern-based: known key formats and names like apiKey or webhook. Obfuscated or split secrets aren't found.",
    "data/unprotected-datastore-call": "Checks pcall callbacks and aliases in the same file, and through resolved require aliases. Dynamic registration and ambiguous names can obscure the caller.",
    "data/loaded-never-saved": "Session libraries are recognised by name (ProfileStore, ProfileService, DataStore2 and others). Saving through an unrecognised wrapper isn't seen.",
    "data/no-save-on-leave": "Looks for save calls in files with a PlayerRemoving handler. Saves triggered indirectly, e.g. through events, aren't followed.",
    "data/no-bindtoclose": "Looks for direct game:BindToClose registration outside client and library files.",
    "data/shutdown-save-unverified": "Follows direct local calls, protected calls and scheduled callbacks. Module boundaries, synchronization and successful completion need independent checks.",
    "reference/unresolved-require": "Uses the Rojo project's mappings. Instances created at run time or inserted in Studio (outside the files) aren't visible.",
    "reference/remote-never-handled": "Handlers are matched by remote name, including names used as strings in server code. Remotes renamed at run time aren't tracked.",
    "monetization/product-without-receipt": "Looks for a ProcessReceipt assignment anywhere. A receipt handler in a package outside the scanned files isn't seen.",
    "experience/no-onboarding-guidance": "A hypothesis from identifiers. Tutorials built in Studio (outside the scripts) aren't visible, and whether players understand the game needs a live test.",
    "experience/no-reward-feedback": "Looks for sounds, tweens, particles or UI updates near the reward code. Feedback driven from the client by attribute changes may be missed.",
    "experience/shop-without-entry-point": "Entry points are buttons, prompts and click detectors found in scripts. UI built in Studio and wired elsewhere isn't seen.",
    "experience/hazards-without-checkpoints": "Checkpoints and hazards are recognised from names and touch handlers. Parts placed in Studio aren't visible offline.",
};
function finding(m) {
    const loc = m.sources.map((s) => `${s.file}:${s.lineStart}`).join(",");
    return {
        id: `F-${shortId(m.rule, loc, m.title)}`,
        rule: m.rule,
        title: m.title,
        category: m.category,
        severity: m.severity,
        profiles: m.profiles,
        scenario: m.scenario,
        evidence: m.evidence,
        provenance: { sources: m.sources, method: `static-rule:${m.rule}`, confidence: m.confidence, status: m.status, ...(RULE_LIMITS[m.rule] ? { limits: RULE_LIMITS[m.rule] } : {}) },
        level: "A-static",
        suggestedFix: m.fix,
        retest: m.retest,
        ...(m.attack ? { attack: m.attack } : {}),
        ...(m.chain ? { chain: m.chain } : {}),
    };
}
const ref = (file, line, endLine = line, instancePath) => (instancePath ? { file, lineStart: line, lineEnd: endLine, instancePath } : { file, lineStart: line, lineEnd: endLine });
export function runStaticChecks(pa, opts = {}) {
    const out = [];
    const { analyses, index } = pa;
    const facts = analyses.map((a) => ({ path: a.path, scriptType: a.scriptType, f: a.facts }));
    const kinds = new Set(index.mechanics.map((m) => m.kind));
    const fileByPath = new Map(index.files.map((f) => [f.path, f]));
    const flow = buildFlow(pa, opts.maxCallDepth ? { maxHops: opts.maxCallDepth } : {});
    const remoteAttack = (remote) => `Any player running an exploit client can fire ${remote} with arguments of their choosing, as often as they like.`;
    // --- integrity (adversarial profile) ---
    for (const { path, f } of facts) {
        for (const h of f.remoteHandlers) {
            // only admins or staff get past the first check: a player can't reach the writes below it
            if (h.permissionGate)
                continue;
            // a client price, damage or reward gets the more specific trusted-value finding below
            const trusted = new Set((h.trustedParams ?? []).map((t) => t.param));
            const reported = new Set([...h.unvalidatedWrites.map((w) => w.param), ...trusted]);
            for (const fw of h.forwards ?? []) {
                if (reported.has(fw.param))
                    continue;
                const sink = flow.resolve(path, fw.fn, fw.qual);
                const chain = sink ? flow.reach(sink, fw.arg) : null;
                if (!sink || !chain)
                    continue;
                reported.add(fw.param);
                const last = chain[chain.length - 1];
                const hops = chain.filter((c) => c.label.endsWith("()"));
                const route = hops.map((c) => c.label).join(" -> ");
                out.push(finding({
                    rule: "integrity/unvalidated-remote-write",
                    title: `Client-supplied "${fw.param}" reaches server state through ${route} from ${h.remote}`,
                    category: "integrity",
                    severity: "high",
                    profiles: ["adversarial"],
                    scenario: "adversarial",
                    evidence: `The ${h.remote} handler passes "${fw.param}" (sent by the client) unchecked to ${fw.qual ? `${fw.qual}.` : ""}${fw.fn}() on line ${fw.line}. ${hops.length > 1 ? `It is handed on through ${route} (${hops.length} functions, none of which checks it) and ` : "It "}${last.label === "writes server state" ? "is written into a .Value or attribute" : last.label.replace(/^writes /, "is written into ")} at ${last.file}:${last.line} with no type or range check.`,
                    sources: [ref(path, h.line, h.endLine), ...hops.map((c) => ref(c.file, c.line)), ref(last.file, last.line)],
                    confidence: "medium",
                    status: "inferred",
                    fix: `Check "${fw.param}" in the ${h.remote} handler (type, NaN, range) before calling ${fw.fn}(), or make ${fw.fn}() validate its own input.`,
                    retest: `Run /playermind:verify, then (with Studio) fire ${h.remote} with a huge or negative "${fw.param}" and confirm server state does not change.`,
                    chain: [{ file: path, line: fw.line, label: `${h.remote} handler` }, ...chain],
                    attack: { preconditions: [remoteAttack(h.remote)], impact: `The client decides the value written into ${last.label.replace(/^writes /, "") || "server state"}: unlimited currency or items, or negative amounts that wipe a balance. It is saved with the player's data if that field is saved.` },
                }));
            }
            const seenWrite = new Set();
            for (const w of h.unvalidatedWrites) {
                if (seenWrite.has(w.param) || trusted.has(w.param))
                    continue;
                seenWrite.add(w.param);
                out.push(finding({
                    rule: "integrity/unvalidated-remote-write",
                    title: `Client-supplied "${w.param}" is written into server state by ${h.remote}`,
                    category: "integrity",
                    severity: "high",
                    profiles: ["adversarial"],
                    scenario: "adversarial",
                    evidence: `In the ${h.remote} server handler, parameter "${w.param}" (sent by the client) reaches ${w.target ? `a write into ${w.target}` : "a .Value write"} on line ${w.line} without a recognized check that rejects invalid input on every path.`,
                    sources: [ref(path, h.line, h.endLine)],
                    confidence: "medium",
                    status: "inferred",
                    fix: `Treat "${w.param}" as untrusted: check typeof/range, or compute the amount on the server from your config instead of accepting it from the client.`,
                    retest: `Run /playermind:verify, then (with Studio) fire ${h.remote} from a client with a huge or negative "${w.param}" and confirm server state does not change.`,
                    attack: { preconditions: [remoteAttack(h.remote)], impact: `The client decides the value written${w.target ? ` into ${w.target}` : ""}: unlimited currency, stats or items, or negative amounts that wipe a balance.` },
                }));
            }
            for (const u of h.unboundedNumbers ?? []) {
                if (trusted.has(u.param))
                    continue;
                const gap = u.noFloor ? `a negative${u.nanOpen ? " or NaN" : ""} value` : `a huge${u.nanOpen ? " or NaN" : ""} value`;
                out.push(finding({
                    rule: "integrity/client-number-out-of-range",
                    title: `"${u.param}" from the client is checked, but ${gap} still gets through in ${h.remote}`,
                    category: "integrity",
                    severity: u.spend && u.noFloor ? "critical" : "high",
                    profiles: ["adversarial"],
                    scenario: "adversarial",
                    evidence: `In the ${h.remote} handler, "${u.param}" is checked, but ${u.noFloor ? "never against a lower bound" : "never against an upper bound"}, then used in arithmetic on server state on line ${u.line}.${u.noFloor ? (u.spend ? ` It is subtracted, so a negative "${u.param}" adds instead of costing.` : ` A negative "${u.param}" lowers the value instead of raising it.`) : ` Nothing stops a client from sending 1e308.`}${u.nanOpen ? ` NaN also passes: every comparison with NaN is false, so "if ${u.param} > MAX then return end" lets it through.` : ""}`,
                    sources: [ref(path, h.line, h.endLine)],
                    confidence: "medium",
                    status: "inferred",
                    fix: `Reject anything outside the allowed range before using it: if typeof(${u.param}) ~= "number" or ${u.param} ~= ${u.param} or ${u.param} < MIN or ${u.param} > MAX then return end. Where you can, compute the amount on the server instead.`,
                    retest: `Run /playermind:verify, then (with Studio) fire ${h.remote} with ${u.param} = -1000, 1e308 and 0/0 (NaN), and confirm server state does not change.`,
                    attack: { preconditions: [remoteAttack(h.remote), `The check on "${u.param}" ${u.noFloor ? "has no lower bound" : "has no upper bound"}${u.nanOpen ? " and no NaN test" : ""}.`], impact: u.noFloor && u.spend ? `A negative "${u.param}" turns a cost into a gain: free currency on every call.` : u.noFloor ? `A negative "${u.param}" lowers server values (for example another stat or a shared total).` : `A huge "${u.param}" adds as much as the client wants.` },
                }));
            }
            for (const u of h.nanOpenNumbers ?? []) {
                out.push(finding({
                    rule: "integrity/nan-passes-guard",
                    title: `NaN gets past the range check on "${u.param}" in ${h.remote}`,
                    category: "integrity",
                    severity: "low",
                    profiles: ["adversarial"],
                    scenario: "adversarial",
                    evidence: `In the ${h.remote} handler, "${u.param}" is range-checked with guard clauses that return early, then used on server state on line ${u.line}. NaN (0/0) fails every comparison, so "if ${u.param} < MIN or ${u.param} > MAX then return end" lets it through, and there is no "${u.param} ~= ${u.param}" test. A NaN stored in a NumberValue or a saved table can spread to every later calculation.`,
                    sources: [ref(path, h.line, h.endLine)],
                    confidence: "medium",
                    status: "inferred",
                    fix: `Add the NaN test to the guard: if ${u.param} ~= ${u.param} or ${u.param} < MIN or ${u.param} > MAX then return end.`,
                    retest: `With Studio: fire ${h.remote} with ${u.param} = 0/0 and confirm server state doesn't change.`,
                    attack: { preconditions: [remoteAttack(h.remote), "The client sends 0/0 (NaN), which fails every comparison."], impact: "NaN lands in server state. Saved NaN values can break leaderboards, sorting and every later calculation for that player." },
                }));
            }
            if (h.raceWindow) {
                const r = h.raceWindow;
                out.push(finding({
                    rule: "integrity/check-then-spend-race",
                    title: `${h.remote} checks ${r.target}, waits, then spends it`,
                    category: "integrity",
                    severity: "medium",
                    profiles: ["adversarial"],
                    scenario: "adversarial",
                    evidence: `In the ${h.remote} handler, ${r.target} is checked on line ${r.checkLine}, the handler yields at ${r.yieldCall}() on line ${r.yieldLine}, and ${r.target} is spent on line ${r.writeLine}. If the client fires ${h.remote} twice quickly, both calls can pass the check before either one spends, so the player gets two purchases for one check and the balance can go negative.`,
                    sources: [ref(path, r.checkLine, r.writeLine)],
                    confidence: "medium",
                    status: "inferred",
                    fix: `Spend before the yield (subtract first, refund if the later step fails), or keep a per-player lock: if busy[player] then return end; busy[player] = true ... busy[player] = nil.`,
                    retest: `With Studio: fire ${h.remote} twice in the same frame with just enough ${r.target} for one purchase, and confirm only one succeeds and ${r.target} never goes below 0.`,
                    attack: { preconditions: [remoteAttack(h.remote), `The player has enough ${r.target} for one purchase and fires twice before the first call resumes from ${r.yieldCall}().`], impact: "Two purchases for the price of one (item duplication), and the balance can go negative." },
                }));
            }
            for (const t of h.clientTargets ?? []) {
                out.push(finding({
                    rule: "integrity/client-chosen-target",
                    title: t.ownScope ? `The client picks which of the player's own values ${h.remote} changes ("${t.param}")` : `The client picks which object ${h.remote} changes ("${t.param}")`,
                    category: "integrity",
                    severity: t.ownScope || t.existsOnly ? "medium" : "high",
                    profiles: ["adversarial"],
                    scenario: "adversarial",
                    evidence: t.existsOnly
                        ? `In the ${h.remote} handler, "${t.param}" (sent by the client) decides which object is changed on line ${t.line}. The code checks that this object exists, but not that it belongs to the player who asks. If other players have objects in the same table, a cheater can change theirs.`
                        : t.ownScope
                            ? `In the ${h.remote} handler, "${t.param}" (sent by the client) picks which value under the player's own data is written on line ${t.line}, and it isn't checked first. The path starts at the player the server passed in, so other players are out of reach, but a cheater can write to any value in that folder, including ones the UI never offers.`
                            : `In the ${h.remote} handler, "${t.param}" (sent by the client) decides which object is changed, moved or destroyed on line ${t.line}, and it isn't checked first. A cheater can point it at another stat, another player or anything else in the game.`,
                    sources: [ref(path, h.line, h.endLine)],
                    confidence: "medium",
                    status: "inferred",
                    fix: t.existsOnly ? `Compare the owner before the change, for example if entry.Owner ~= player then return end. If everybody may change this object, mark the finding as intended.` : `Check "${t.param}" against an allow-list before using it (if not ALLOWED[${t.param}] then return end), and never let the client name another player's objects. Use the player argument the server gives you instead.`,
                    retest: `With Studio: fire ${h.remote} with "${t.param}" set to a stat or player it shouldn't reach, and confirm nothing changes.`,
                    attack: { preconditions: [remoteAttack(h.remote)], impact: t.ownScope ? `The player can write any value under their own data, including items or stats the game never offers.` : `The client picks another player's stat, another player or any instance to change or delete.` },
                }));
            }
            if (h.grantsReward && !h.hasCooldown) {
                out.push(finding({
                    rule: "integrity/reward-remote-no-cooldown",
                    title: `${h.remote} grants currency with no visible rate limit`,
                    category: "integrity",
                    severity: "medium",
                    profiles: ["adversarial", "competitive"],
                    scenario: "adversarial",
                    evidence: `The ${h.remote} handler increases a currency/stat value and no cooldown, debounce or timestamp check was found inside it.`,
                    sources: [ref(path, h.line, h.endLine)],
                    confidence: "medium",
                    status: "inferred",
                    fix: "Track the last accepted request time per player on the server and ignore requests that arrive faster than gameplay allows.",
                    retest: `With Studio: fire ${h.remote} 100 times in one frame from a client and check the currency only increases by the allowed amount.`,
                    attack: { preconditions: [remoteAttack(h.remote), "The reward doesn't depend on anything the server checks first (time, position, a finished task)."], impact: "Currency on demand: a loop firing the remote earns as much as the server can process." },
                }));
            }
        }
    }
    // --- trust, permissions and RemoteFunction misuse ---
    const NOT_PLAYER = /^(amount|amt|value|val|item|itemId|itemName|id|data|args|price|cost|count|qty|quantity|name|target|choice|option|index|idx|slot|key|message|msg|text|action|request|req|info|payload|num|number|level|stage|tool|toolName|pet|petId|petName|upgrade|upgradeName|egg|eggName|direction|position|pos|cframe|mode|state|enabled|bool)$/i;
    const ADMIN_REMOTE = /admin|^kick|kick(player|user)|^ban|ban(player|user)|give(cash|coins|money|gems|currency|item|all)|set(stat|cash|coins|money|level|currency)|command|^cmd|godmode|shutdown|announce|teleportall|killall|resetdata|wipedata/i;
    for (const { path, f } of facts) {
        for (const h of f.remoteHandlers) {
            if (h.permissionGate)
                continue;
            for (const tp of h.trustedParams ?? []) {
                const kind = /price|cost/i.test(tp.param) ? "price" : /damage|dmg/i.test(tp.param) ? "damage" : /reward|payout|multiplier/i.test(tp.param) ? "reward" : "permission";
                out.push(finding({
                    rule: "integrity/client-decides-trusted-value",
                    title: `${h.remote} lets the client send its own ${kind === "permission" ? `"${tp.param}"` : kind} ("${tp.param}")`,
                    category: "integrity",
                    severity: "high",
                    profiles: ["adversarial"],
                    scenario: "adversarial",
                    evidence: `The ${h.remote} handler takes "${tp.param}" from the client and uses it on line ${tp.line}. ${kind === "price" ? "The client decides what the purchase costs." : kind === "damage" ? "The client decides how much damage is dealt." : kind === "reward" ? "The client decides how much it is paid." : "The client decides its own permission or ownership."} A type or range check doesn't help here: any value inside the range is still the client's choice.`,
                    sources: [ref(path, h.line, h.endLine), ref(path, tp.line)],
                    confidence: "medium",
                    status: "inferred",
                    fix: kind === "price" ? `Drop "${tp.param}" from the remote and look the price up on the server (Config.Items[itemId].Price).` : kind === "damage" ? `Send only what was hit; compute damage on the server from the weapon's config and check range and cooldown.` : kind === "reward" ? `Compute the reward on the server from what the player actually did.` : `Drop "${tp.param}" from the remote and decide it on the server (UserId, group rank, owned game passes via MarketplaceService).`,
                    retest: `With Studio: fire ${h.remote} with "${tp.param}" set to ${kind === "price" ? "0" : kind === "permission" ? "true" : "a huge number"} and confirm the server ignores it.`,
                    attack: { preconditions: [remoteAttack(h.remote)], impact: kind === "price" ? "Everything in the shop for free (or for a negative price)." : kind === "damage" ? "One-hit kills on any player or boss in range of the remote." : kind === "reward" ? "Any payout the client asks for." : "Admin-only or paid actions for anyone." },
                }));
            }
            if (h.followed !== false && h.framework !== "knit" && h.firstParam && NOT_PLAYER.test(h.firstParam) && h.firstParamUse === "other") {
                out.push(finding({
                    rule: "logic/handler-first-param-not-player",
                    title: `${h.remote}: the first parameter "${h.firstParam}" is actually the Player`,
                    category: "broken-mechanic",
                    severity: "medium",
                    profiles: ["first-time", "casual"],
                    scenario: "shop",
                    evidence: `Roblox always passes the Player who fired the remote as the first argument of OnServerEvent/OnServerInvoke. This handler names it "${h.firstParam}" and uses it like ${/amount|count|qty|price|cost|num|number|value|val/i.test(h.firstParam) ? "a number" : "a value the client sent"}, so every argument is shifted by one: "${h.firstParam}" is a Player object, and what the client sent is in the next parameter.`,
                    sources: [ref(path, h.line, h.endLine)],
                    confidence: "medium",
                    status: "inferred",
                    fix: `Add the player as the first parameter: function(player, ${h.firstParam}, ...)`,
                    retest: `Run /playermind:verify. With Studio: trigger the action and check the server output for errors from ${h.remote}.`,
                }));
            }
            if (ADMIN_REMOTE.test(h.remote) && h.followed !== false && !h.checksPermission) {
                out.push(finding({
                    rule: "integrity/admin-remote-without-permission-check",
                    title: `${h.remote} looks like an admin action, but the server never checks who sent it`,
                    category: "integrity",
                    severity: "high",
                    profiles: ["adversarial"],
                    scenario: "adversarial",
                    evidence: `The remote's name suggests an admin or moderation action, and its server handler doesn't look at the sender (no UserId, group rank, admin list or permission check in the handler). Hiding the button on the client doesn't stop anyone from firing the remote.`,
                    sources: [ref(path, h.line, h.endLine)],
                    confidence: "medium",
                    status: "inferred",
                    fix: `Check the sender on the server first: if not ADMINS[player.UserId] then return end (or a group rank check). Never trust a flag the client sends.`,
                    retest: `With Studio: fire ${h.remote} from a non-admin test player and confirm nothing happens.`,
                    attack: { preconditions: [remoteAttack(h.remote)], impact: "Anyone gets the admin action: kicking or banning players, giving currency, or changing stats." },
                }));
            }
        }
        if ((f.invokeClient ?? []).length) {
            const lines = f.invokeClient;
            out.push(finding({
                rule: "integrity/server-invokes-client",
                title: lines.length === 1 ? "The server waits on a client with InvokeClient" : `The server waits on a client with InvokeClient (${lines.length} calls in this file)`,
                category: "integrity",
                severity: "medium",
                profiles: ["adversarial"],
                scenario: "adversarial",
                evidence: `${lines.length === 1 ? `Line ${lines[0]} calls` : `Lines ${lines.slice(0, 6).join(", ")}${lines.length > 6 ? ", …" : ""} call`} RemoteFunction:InvokeClient. The server thread waits until that client answers: a cheater can never answer (the thread hangs forever), throw an error, or return any value. Roblox's own documentation warns against it.`,
                sources: lines.slice(0, 3).map((l) => ref(path, l)),
                confidence: "high",
                status: "confirmed",
                fix: "Use a RemoteEvent to ask the client and another RemoteEvent for the answer, with a timeout on the server, and validate the answer like any client input.",
                retest: "Run /playermind:verify; the rule clears when InvokeClient is gone.",
                attack: { preconditions: ["The client is in the server when InvokeClient is called and runs an exploit that never returns."], impact: "The server code after the call never runs (stuck rounds, trades or saves), or it acts on whatever the client returned." },
            }));
        }
        for (const fp of f.fireServerWithPlayer ?? []) {
            out.push(finding({
                rule: "logic/fireserver-sends-local-player",
                title: `FireServer on "${fp.remote}" sends the local player as an argument`,
                category: "broken-mechanic",
                severity: "medium",
                profiles: ["first-time", "casual"],
                scenario: "shop",
                evidence: `Line ${fp.line} passes LocalPlayer as the first FireServer argument. The server already receives the player first, so the handler gets (player, player, ...) and every value after it lands in the wrong parameter.`,
                sources: [ref(path, fp.line)],
                confidence: "high",
                status: "confirmed",
                fix: `Remove the player argument: ${fp.remote}:FireServer(...) without LocalPlayer.`,
                retest: "Run /playermind:verify. With Studio: trigger it and check the server handler receives the right values.",
            }));
        }
        if ((f.clientStatWrites ?? []).length) {
            const lines = f.clientStatWrites;
            out.push(finding({
                rule: "logic/client-writes-leaderstats",
                title: "A LocalScript changes leaderstats, which the server never sees",
                category: "broken-mechanic",
                severity: "medium",
                profiles: ["first-time", "casual", "progression"],
                scenario: "first-reward",
                evidence: `${lines.length === 1 ? `Line ${lines[0]}` : `Lines ${lines.slice(0, 5).join(", ")}`} set${lines.length === 1 ? "s" : ""} a leaderstats value from client code. Changes made on a client don't replicate: the player sees the new number, but the server, other players and the save all keep the old one.`,
                sources: lines.slice(0, 3).map((l) => ref(path, l)),
                confidence: "high",
                status: "confirmed",
                fix: "Fire a RemoteEvent and let the server change the value after checking that the action is allowed.",
                retest: "With Studio: earn the reward on the client, then check the value in the server view (or rejoin).",
            }));
        }
        for (const rc of f.receipts ?? []) {
            if (rc.grantsMissingPlayer !== undefined) {
                out.push(finding({
                    rule: "monetization/receipt-grants-missing-player",
                    title: "ProcessReceipt marks a purchase as granted when the buyer isn't in the server",
                    category: "integrity",
                    severity: "high",
                    profiles: ["collector", "progression"],
                    scenario: "shop",
                    evidence: `On line ${rc.grantsMissingPlayer}, the receipt callback returns PurchaseGranted when the player can't be found. Roblox then treats the purchase as delivered and never retries it, so a player who left (or crashed) right after paying loses the Robux and gets nothing.`,
                    sources: [ref(path, rc.line, rc.endLine), ref(path, rc.grantsMissingPlayer)],
                    confidence: "high",
                    status: "confirmed",
                    fix: "Return Enum.ProductPurchaseDecision.NotProcessedYet when the player isn't in the server; Roblox calls ProcessReceipt again when they rejoin.",
                    retest: "Run /playermind:verify; the rule clears when that branch returns NotProcessedYet.",
                }));
            }
            if (rc.durability === "NOT_APPLICABLE")
                continue;
            const noKey = rc.grants && !rc.delegated && (rc.observation === "no-id" || rc.observation === "id-only");
            const why = {
                "no-id": "A grant is visible without a PurchaseId check on the paths followed.",
                "id-only": "PurchaseId is read. Reading or logging the ID alone cannot prevent a repeated grant.",
                "memory-table": "A local table uses the purchase ID. Server memory alone cannot protect a grant across restarts or different servers.",
                "id-in-update": rc.updateGuardAndMark
                    ? "UpdateAsync contains an early return for a recorded ID and a subsequent mark. Check whether the reward is committed atomically."
                    : "UpdateAsync references the ID. No matching early return and mark were recognized in the same call.",
                "unresolved": "Part of the purchase decision could not be followed. Inspect the callback, helpers and external modules.",
                "retry-only": "",
            }[rc.observation];
            out.push(finding({
                rule: noKey ? "monetization/receipt-not-idempotent" : "monetization/receipt-durability-unverified",
                title: noKey ? "ProcessReceipt grants without a visible duplicate check" : "Receipt durability is NOT_VERIFIED",
                category: "integrity",
                severity: rc.observation === "id-in-update" || !rc.grants ? "info" : "low",
                profiles: ["collector"],
                scenario: "shop",
                evidence: `${why} Durable deduplication is NOT_VERIFIED.${rc.delegated ? " The receipt handler delegates work." : ""}`,
                sources: [ref(path, rc.line, rc.endLine), ...(rc.grantLine ? [ref(path, rc.grantLine)] : [])],
                confidence: noKey ? "medium" : "low",
                status: "inferred",
                fix: "Review whether the reward and PurchaseId are committed together before acknowledging the purchase. Return NotProcessedYet when persistence fails.",
                retest: "In an isolated test store, replay one receipt across two sessions and simulate a failed save. Check that the reward is granted exactly once.",
            }));
        }
    }
    // --- credentials in scripts ---
    const clientSide = /^(ReplicatedStorage|ReplicatedFirst|StarterPlayer|StarterGui|StarterPack|Workspace|Lighting|SoundService)\b/;
    for (const a of analyses) {
        for (const s of a.facts.hardcodedSecrets ?? []) {
            const ip = fileByPath.get(a.path)?.instancePath;
            const replicated = a.scriptType === "client" || (ip !== undefined && clientSide.test(ip));
            out.push(finding({
                rule: "integrity/hardcoded-secret",
                title: replicated ? `A ${s.kind} is in a script that players can download` : `A ${s.kind} is written into a script`,
                category: "integrity",
                severity: replicated ? "critical" : "high",
                profiles: ["adversarial"],
                scenario: "adversarial",
                evidence: replicated
                    ? `Line ${s.line} contains a string that looks like a ${s.kind}. This script replicates to clients${ip ? ` (${ip})` : ""}, so exploiters can read it. playermind did not copy the value anywhere.`
                    : `Line ${s.line} contains a string that looks like a ${s.kind}. Anyone with edit access to the place or this repository can read it. playermind did not copy the value anywhere.`,
                sources: [ref(a.path, s.line, s.line, ip)],
                confidence: s.kind === "hard-coded credential" ? "medium" : "high",
                status: "confirmed",
                fix: "Revoke and replace the credential now, then load it on the server only, e.g. with HttpService:GetSecret() (Secrets Store), and never send it to clients.",
                retest: "Run /playermind:verify and confirm this finding is resolved. Also check git history: a removed secret is still in old commits until it is revoked.",
                attack: { preconditions: replicated ? ["Anyone in a server can read client-side scripts with an exploit tool."] : ["Someone with access to the place file or this repository."], impact: `Whoever reads the ${s.kind} can use it as you: post to the webhook, call the API, or act as the account.` },
            }));
        }
    }
    // --- data persistence ---
    const dsCalls = facts.flatMap(({ path, f }) => f.dataStoreCalls.map((c) => ({ ...c, path })));
    const usesSessionLib = facts.some(({ f }) => f.usesSessionLibrary) || analyses.some((a) => a.library && a.facts.dataStoreCalls.length > 0);
    const libraryFiles = new Set(analyses.filter((a) => a.library).map((a) => a.path));
    // Scope protected callbacks to their file or the actual imported module.
    // A pcall(save) elsewhere says nothing about a local function also named save.
    const protectedTargets = new Set();
    const imports = new Map();
    for (const edge of index.requires) {
        if (edge.alias && edge.status === "resolved" && edge.resolvedTo)
            imports.set(`${edge.from}\0${edge.alias}`, edge.resolvedTo);
    }
    for (const a of analyses) {
        if (!a.facts.pcallTargets?.length)
            continue;
        const aliases = new Map();
        for (const [alias, name] of a.facts.nameAliases ?? []) {
            if (!aliases.has(alias))
                aliases.set(alias, []);
            aliases.get(alias).push(name);
        }
        const names = new Set();
        for (const target of a.facts.pcallTargets) {
            const parts = target.split(".");
            const name = parts.at(-1);
            const module = parts.length > 1 && imports.get(`${a.path}\0${parts[0]}`);
            if (module)
                protectedTargets.add(`${module}\0${name}`);
            else
                names.add(name);
        }
        for (const name of names) {
            protectedTargets.add(`${a.path}\0${name}`);
            for (const alias of aliases.get(name) ?? [])
                names.add(alias);
        }
    }
    const callerSafe = protectedByCallers(analyses, protectedTargets, new Set(dsCalls.flatMap((c) => c.fn && !c.protected ? [c.fn] : [])), imports);
    // one finding per file and enclosing function, listing every unprotected call in it
    const groups = new Map();
    for (const c of dsCalls) {
        // vendored libraries handle their own errors; self:GetAsync() calls the module's own method
        if (libraryFiles.has(c.path) || c.selfCall)
            continue;
        // every call of the enclosing function (in its own file, or through a require of its module) is protected
        if (c.fn && callerSafe(c.path, c.fn))
            continue;
        if (c.protected)
            continue;
        const key = `${c.path}|${c.fn ?? ""}`;
        const g = groups.get(key);
        if (g)
            g.push(c);
        else
            groups.set(key, [c]);
    }
    for (const calls of groups.values()) {
        const c = calls[0];
        // Inside a named function, a caller in another file may still wrap it in pcall,
        // which a per-file read can't always see: say so instead of claiming certainty.
        const inNamedFn = !!c.fn;
        const methods = [...new Set(calls.map((x) => x.method))];
        const lines = calls.map((x) => x.line);
        const where = lines.length === 1 ? `on line ${lines[0]}` : `on lines ${lines.join(", ")}`;
        const store = calls.every((x) => x.memory) ? "MemoryStore" : "DataStore";
        out.push(finding({
            rule: "data/unprotected-datastore-call",
            title: `${methods.join(", ")}${inNamedFn ? ` in ${c.fn}()` : ""} ${calls.length > 1 ? `(${calls.length} calls) are` : "is"} not wrapped in pcall${inNamedFn ? " here" : ""}`,
            category: "data-loss-risk",
            severity: methods.includes("GetAsync") ? "high" : "medium",
            profiles: ["first-time", "progression", "collector"],
            scenario: "session-flow",
            evidence: `${methods.join(", ")} ${where} ${calls.length > 1 ? "are" : "is"} called outside pcall. ${store} requests can fail (throttling, outages), and an unhandled error stops this code path.${inNamedFn ? ` No caller was found that wraps ${c.fn}() in pcall, but one could still protect it in a way playermind can't follow.` : ""}`,
            sources: [{ ...ref(c.path, Math.min(...lines)), lineEnd: Math.max(...lines) }],
            confidence: inNamedFn ? "medium" : "high",
            status: inNamedFn ? "inferred" : "confirmed",
            fix: `Wrap each call in pcall, retry with backoff, and if loading fails do not let the player overwrite their saved data with defaults.`,
            retest: "Run /playermind:verify; the rule clears when the calls are protected.",
        }));
    }
    // MemoryStore data is temporary by design, so the "progress lost" rules only look at DataStores
    const saves = dsCalls.filter((c) => !c.memory && (c.method === "SetAsync" || c.method === "UpdateAsync"));
    const loads = dsCalls.filter((c) => !c.memory && c.method === "GetAsync");
    const paths = persistencePaths(analyses);
    const leaveSaves = saves.filter(s => paths.leaveFiles.has(s.path));
    const potentialLeaveSave = paths.leaves.some(h => h.observation !== "no-write");
    if (!usesSessionLib && saves.length && potentialLeaveSave && paths.shutdown !== "write-observed") {
        const missing = paths.shutdown === "missing";
        const why = {
            missing: "No game:BindToClose registration was found.",
            "no-write": "A shutdown callback exists but no reachable DataStore write was found in the functions followed.",
            detached: "Shutdown starts a background save. Waiting for it to finish could not be established.",
            unknown: "The shutdown callback or its storage helper could not be resolved.",
        }[paths.shutdown];
        out.push(finding({
            rule: missing ? "data/no-bindtoclose" : "data/shutdown-save-unverified",
            title: missing ? "No shutdown callback found for session saves" : "Shutdown save is NOT_VERIFIED",
            category: "data-loss-risk",
            severity: paths.shutdown === "unknown" ? "low" : "medium",
            profiles: ["progression", "collector"],
            scenario: "session-flow",
            evidence: `${why} Shutdown persistence is NOT_VERIFIED. Players still connected at server shutdown could lose progress.`,
            sources: [...paths.closes, ...paths.leaves, ...leaveSaves].slice(0, 4).map(s => ref(s.path, s.line)),
            confidence: paths.shutdown === "unknown" ? "low" : "medium",
            status: "inferred",
            fix: "Check that game:BindToClose saves connected players and waits for completion within the server shutdown window.",
            retest: "Test a shutdown with players still connected, including slow and failed writes. Rejoin a separate test server and compare the saved fields.",
        }));
    }
    if (!usesSessionLib && loads.length > 0 && saves.length === 0) {
        out.push(finding({
            rule: "data/loaded-never-saved",
            title: "Player data is loaded but never saved",
            category: "data-loss-risk",
            severity: "high",
            profiles: ["progression", "collector", "first-time"],
            scenario: "session-flow",
            evidence: `GetAsync is used (${loads.length}x) but no SetAsync/UpdateAsync call exists in the scanned files.`,
            sources: loads.slice(0, 3).map((s) => ref(s.path, s.line)),
            confidence: "medium",
            status: "inferred",
            fix: "Save data on PlayerRemoving and BindToClose (UpdateAsync is safer than SetAsync).",
            retest: "Run /playermind:verify. Live: earn currency, leave, rejoin, compare balance.",
        }));
    }
    if (!usesSessionLib && saves.length > 0 && !facts.some(({ f }) => f.playerRemoving)) {
        out.push(finding({
            rule: "data/no-save-on-leave",
            title: "No save when a player leaves",
            category: "data-loss-risk",
            severity: "medium",
            profiles: ["progression", "collector"],
            scenario: "session-flow",
            evidence: "Save calls exist but no Players.PlayerRemoving handler was found.",
            sources: saves.slice(0, 3).map((s) => ref(s.path, s.line)),
            confidence: "medium",
            status: "inferred",
            fix: "Save the player's data in Players.PlayerRemoving.",
            retest: "Run /playermind:verify.",
        }));
    }
    // --- monetization integrity ---
    const prompts = facts.flatMap(({ path, f }) => f.promptsProductPurchase.map((line) => ({ path, line })));
    if (prompts.length > 0 && !facts.some(({ f }) => f.processReceipt)) {
        out.push(finding({
            rule: "monetization/product-without-receipt",
            title: "Developer products are sold but never granted",
            category: "integrity",
            severity: "high",
            profiles: ["collector", "progression"],
            scenario: "shop",
            evidence: "PromptProductPurchase is called but MarketplaceService.ProcessReceipt is never assigned in the scanned files. Players could pay without receiving the item.",
            sources: prompts.slice(0, 3).map((p) => ref(p.path, p.line)),
            confidence: "medium",
            status: "inferred",
            fix: "Assign MarketplaceService.ProcessReceipt once on the server, grant the product, and return PurchaseGranted only after saving.",
            retest: "Run /playermind:verify. Live: Studio test purchases are free; buy the product and confirm it is granted.",
        }));
    }
    // --- broken references ---
    // one finding per missing target, however many scripts require it
    const byTarget = new Map();
    for (const r of index.requires) {
        if (r.status !== "unresolved")
            continue;
        const k = r.resolvedTo ?? r.expression;
        byTarget.set(k, [...(byTarget.get(k) ?? []), r]);
    }
    for (const [target, rs] of byTarget) {
        const first = rs[0];
        const waits = rs.every((r) => r.waits);
        out.push(finding({
            rule: "reference/unresolved-require",
            title: `require target does not exist: ${target}`,
            category: "broken-reference",
            severity: "high",
            profiles: ["first-time", "casual", "progression"],
            scenario: "onboarding",
            evidence: `${first.expression} resolves to ${target}, which is inside a Rojo-managed folder that is present in this project, but no file maps to it.${rs.length > 1 ? ` ${rs.length} require() calls in ${new Set(rs.map((r) => r.from)).size} file(s) point at it.` : ""}${waits ? " The path uses WaitForChild, so unless another script creates or moves it there at run time, the script will hang or error." : " The script will error when it runs."}`,
            sources: rs.slice(0, 5).map((r) => ref(r.from, r.line)),
            confidence: waits ? "medium" : "high",
            status: waits ? "inferred" : "confirmed",
            fix: "Fix the path or create the missing ModuleScript.",
            retest: "Run /playermind:verify; the require must resolve.",
        }));
    }
    const handled = new Set(facts.flatMap(({ f }) => f.remotesHandledOnServer));
    // Server code that mentions the remote's name at all (Net.Connect("X"), Remotes.get("X"), a
    // handler table keyed by name) probably handles it through a wrapper we can't follow.
    const serverOnly = /^(ServerScriptService|ServerStorage)\b/;
    const serverMentions = new Set();
    for (const a of analyses) {
        const ip = fileByPath.get(a.path)?.instancePath;
        const handlesServerEvents = a.scriptType !== "client" && a.facts.remotesHandledOnServer.length > 0;
        if (a.scriptType === "server" || handlesServerEvents || (ip !== undefined && serverOnly.test(ip)))
            for (const str of a.facts.strings ?? [])
                serverMentions.add(str);
    }
    const reportedRemote = new Set();
    for (const { path, f } of facts) {
        for (const fired of f.remotesFiredFromClient) {
            if (fired.named === false)
                continue; // only a variable name: we don't know which remote it is
            if (handled.has(fired.name) || serverMentions.has(fired.name) || reportedRemote.has(fired.name))
                continue;
            reportedRemote.add(fired.name);
            out.push(finding({
                rule: "reference/remote-never-handled",
                title: `Client fires "${fired.name}" but no server script listens`,
                category: "dead-end",
                severity: "medium",
                profiles: ["first-time", "casual"],
                scenario: "shop",
                evidence: `FireServer on "${fired.name}" (line ${fired.line}) has no matching OnServerEvent/OnServerInvoke in the scanned files. The player's action may silently do nothing.`,
                sources: [ref(path, fired.line)],
                confidence: "medium",
                status: "inferred",
                fix: `Add a server handler for ${fired.name}, or remove the client call. If the handler lives in a place file, add it to source control.`,
                retest: "Run /playermind:verify. Live: press the button in a playtest and watch the server output.",
            }));
        }
    }
    // --- player-experience hypotheses ---
    const hasGuidance = kinds.has("tutorial") || facts.some(({ f }) => f.tutorialSignals.length > 0);
    const complexity = ["shop", "upgrade", "egg", "quest", "zone", "tycoon-button"].filter((k) => kinds.has(k));
    if (!hasGuidance && complexity.length > 0) {
        const firstSrc = index.mechanics.find((m) => complexity.includes(m.kind))?.provenance.sources[0];
        out.push(finding({
            rule: "experience/no-onboarding-guidance",
            title: "No tutorial, hints or pointers found for a multi-system game",
            category: "unclear-next-action",
            severity: "medium",
            profiles: ["first-time", "casual", "accessibility"],
            scenario: "onboarding",
            evidence: `Detected systems: ${complexity.join(", ")}. No tutorial/hint/onboarding code, Beam or Highlight pointers were found in the scanned scripts.`,
            sources: firstSrc ? [firstSrc] : [],
            confidence: "low",
            status: "hypothetical",
            fix: "Add a short first-session objective (text + arrow/Beam toward the first reward source) and remove it after the first purchase.",
            retest: "Static: rerun /playermind:start friction. Live: run the onboarding journey as first-time in Studio and record whether the first reward is reached without outside help.",
        }));
    }
    const clientFeedback = facts.filter(({ scriptType }) => scriptType === "client" || scriptType === "module").some(({ f }) => f.feedbackSignals.length > 0);
    const rewardsExist = !!index.economy?.rewardPerAction || facts.some(({ f }) => f.remoteHandlers.some((h) => h.grantsReward)) || kinds.has("currency");
    if (rewardsExist && !clientFeedback) {
        out.push(finding({
            rule: "experience/no-reward-feedback",
            title: "Rewards change a number, but nothing plays, pops or animates",
            category: "missing-feedback",
            severity: "low",
            profiles: ["casual", "first-time", "accessibility"],
            scenario: "first-reward",
            evidence: "Currency is granted, but no sounds, tweens, particles or notifications were found in client-side code.",
            sources: [
                ...index.mechanics.filter((m) => m.kind === "currency").flatMap((m) => m.provenance.sources),
                ...facts.flatMap(({ path, f }) => f.remoteHandlers.filter((h) => h.grantsReward).map((h) => ref(path, h.line, h.endLine))),
            ].slice(0, 2),
            confidence: "low",
            status: "hypothetical",
            fix: "Add one clear feedback beat on reward: a sound, a +N popup near the player, or a short tween on the currency counter.",
            retest: "Live: earn the first reward in a playtest and capture a screenshot/console line showing the feedback.",
        }));
    }
    if (kinds.has("shop") && !kinds.has("ui-entry")) {
        out.push(finding({
            rule: "experience/shop-without-entry-point",
            title: "Shop logic exists but no button, prompt or click detector opens it",
            category: "undiscoverable-ui",
            severity: "medium",
            profiles: ["first-time", "casual", "accessibility"],
            scenario: "shop",
            evidence: "A shop/purchase system was detected, but no GUI button handler, ProximityPrompt or ClickDetector was found in scanned scripts.",
            sources: index.mechanics.filter((m) => m.kind === "shop").flatMap((m) => m.provenance.sources).slice(0, 2),
            confidence: "low",
            status: "inferred",
            fix: "Give the shop a visible entry point (a ProximityPrompt at the shop or a HUD button) and point new players to it.",
            retest: "Static: rerun /playermind:start analyze. Live: find the shop as first-time without reading code.",
        }));
    }
    if (index.gameType.type === "obby" && kinds.has("hazard") && !kinds.has("checkpoint")) {
        out.push(finding({
            rule: "experience/hazards-without-checkpoints",
            title: "Hazards reset players but no checkpoints were found",
            category: "unclear-recovery",
            severity: "medium",
            profiles: ["casual", "first-time"],
            scenario: "session-flow",
            evidence: "Kill parts/hazards were detected but no checkpoint or RespawnLocation logic exists in the scanned scripts.",
            sources: index.mechanics.filter((m) => m.kind === "hazard").flatMap((m) => m.provenance.sources).slice(0, 2),
            confidence: "medium",
            status: "inferred",
            fix: "Add checkpoints that set player.RespawnLocation, and persist the reached stage.",
            retest: "Live: die after stage 2 and confirm you respawn at stage 2.",
        }));
    }
    for (const { path, f } of facts)
        for (const slip of f.slips ?? []) {
            const { also, ...t } = slipText(slip);
            out.push(finding({ ...t, profiles: ["first-time", "casual"], scenario: "session-flow", sources: [ref(path, slip.line), ...(also ? [ref(path, also)] : [])],
                confidence: ["unknown-class", "stale-character", "layout-order-ignored", "loaded-not-saved", "window-too-big", "player-table", "owner-unchecked", "shared-cooldown", "late-join", "memory-cooldown", "votes-again", "placed-by-client", "saved-as-sent", "touch-pays", "join-unprotected", "trade-unchecked", "timer-cut-short", "past-the-last", "text-too-early", "gui-vanishes", "made-without-limit", "leavers-stay", "no-character", "field-not-saved", "never-marked", "entry-again", "paid-refused", "shared-lists", "stage-goes-back", "in-list-twice", "paid-overwritten", "paid-for-asking", "touch-stacks", "notice-stays", "relay-without-limit", "place-without-prize", "worse-for-more", "sold-at-loss", "loop-ends", "list-hole"].includes(slip.kind) ? "medium" : "high", status: "inferred", retest: "Run /playermind:verify. The rule clears when the line is corrected." }));
        }
    for (const m of joinHalves(facts.map(({ path, f }) => ({ path, halves: f.halves, strings: f.strings })))) {
        const { also, ...t } = missingText(m);
        const client = facts.find((x) => x.path === m.file)?.scriptType === "client";
        out.push(finding({ ...t, severity: client && t.severity === "high" ? "medium" : t.severity, profiles: ["optimizer", "casual"], scenario: "session-flow", sources: [ref(m.file, m.line), ...(also ? [ref(also.file, also.line)] : [])],
            confidence: m.kind === "refusal" || m.kind === "argument" ? "high" : "medium", status: "inferred", retest: "Run /playermind:verify. The rule clears when the missing half exists." }));
    }
    // A search that stopped at a limit says nothing about safety: say where, so "no finding" isn't read as "checked".
    const cut = flow.incomplete();
    if (cut.length) {
        const depth = opts.maxCallDepth ?? MAX_HOPS;
        const where = cut.slice(0, 5).map((c) => `${c.fn}() at ${c.file}:${c.line}${c.reason === "budget" ? " (work limit)" : ""}`).join(", ");
        const note = `Partial analysis: ${cut.length} client value(s) passed into ${where}${cut.length > 5 ? ", ..." : ""} were followed for ${depth} calls without reaching a check or a write, and the search stopped there. Whether they are checked further down is unknown. Raise maxCallDepth in .playermind/config.json (up to 32) to follow them further.`;
        if (!pa.index.unknowns.includes(note))
            pa.index.unknowns.push(note);
    }
    return out;
}
function persistencePaths(analyses) {
    const sources = analyses.filter(a => a.scriptType !== "client" && !a.library);
    const leaves = sources.flatMap(a => (a.facts.leave ?? []).map(h => ({ ...h, path: a.path })));
    const closes = sources.flatMap(a => (a.facts.shutdown ?? []).map(h => ({ ...h, path: a.path })));
    const leaveFiles = new Set(leaves.map(h => h.path));
    const shutdown = closes.length === 0 ? "missing" :
        closes.some(h => h.observation === "write-observed") ? "write-observed" :
            closes.some(h => h.observation === "detached") ? "detached" :
                closes.some(h => h.observation === "unknown") ? "unknown" : "no-write";
    return { leaves, closes, leaveFiles, shutdown };
}
/**
 * Facts the experiment engine uses to settle the adversarial and session-flow
 * journeys from code alone. They describe what the code does, not what a
 * player saw, and runs that use them say so.
 */
export function codeContracts(pa) {
    const handlers = pa.analyses.filter((a) => a.scriptType !== "client").flatMap((a) => a.facts.remoteHandlers.filter((h) => !h.shared).map((h) => ({ ...h, path: a.path })));
    const followed = handlers.filter((h) => h.followed !== false);
    const checked = followed.filter((h) => h.allChecked);
    const writes = handlers.flatMap(h => (h.writeEvidence ?? []).map(w => ({ ...w, file: h.path, remote: h.remote })));
    const paths = persistencePaths(pa.analyses);
    const critical = new Set(pa.analyses.filter(a => a.scriptType !== "client" &&
        (a.facts.remoteHandlers.length || a.facts.processReceipt || a.facts.bindToClose || a.facts.playerRemoving ||
            a.facts.dataStoreCalls.length || a.facts.dynamicConnections?.length)).map(a => a.path));
    const dependencies = pa.index.requires;
    // Follow resolved dependencies from each critical file, including cycles.
    const children = new Map();
    for (const edge of dependencies)
        if (edge.status === "resolved" && edge.resolvedTo) {
            const targets = children.get(edge.from) ?? [];
            targets.push(edge.resolvedTo);
            children.set(edge.from, targets);
        }
    for (const file of critical)
        for (const target of children.get(file) ?? [])
            critical.add(target);
    const unresolved = dependencies.filter(r => critical.has(r.from) && r.status !== "resolved");
    const dynamic = pa.analyses.flatMap(a => (a.facts.dynamicConnections ?? []).map(line => `${a.path}:${line} · dynamic connection key`));
    const reasons = [
        ...[...paths.leaves, ...paths.closes].filter(h => h.observation === "unknown" || h.observation === "detached")
            .map(h => `${h.path}:${h.line} · ${h.observation} persistence callback · completion NOT_VERIFIED`),
        ...dynamic,
        ...handlers.filter(h => h.followed === false).map(h => `${h.path}:${h.line} · ${h.remote} · ${h.params.length ? "variadic forwarding" : "external, mutated or ambiguous callback"}`),
        ...unresolved.map(r => `${r.from}:${r.line} · ${r.status} dependency in a critical file`),
    ];
    const ds = pa.analyses.filter((a) => !a.library && a.scriptType !== "client").flatMap((a) => a.facts.dataStoreCalls.filter((c) => !c.memory).map((c) => ({ ...c, a })));
    const saves = ds.filter((c) => c.method === "SetAsync" || c.method === "UpdateAsync");
    return {
        writes: writes.sort((a, b) => Number(b.unknown) - Number(a.unknown)).slice(0, 100),
        unverifiedWrites: writes.filter(w => w.unknown).length,
        receipts: pa.analyses.flatMap(a => (a.facts.receipts ?? []).map(r => ({ ...r, file: a.path }))),
        coverage: { dynamic: dynamic.length, dependencies: dependencies.length, resolved: dependencies.filter(r => r.status === "resolved").length,
            criticalUnknown: unresolved.length, reasons: reasons.slice(0, 40) },
        remotes: {
            handlers: handlers.length,
            followed: followed.length,
            allChecked: checked.length,
            unchecked: followed.filter((h) => !h.allChecked).map((h) => `${h.remote} (${h.path}:${h.line})`).slice(0, 20),
            unfollowed: handlers.filter((h) => h.followed === false).map((h) => `${h.remote} (${h.path}:${h.line})`).slice(0, 20),
        },
        persistence: {
            dataStores: ds.length > 0,
            sessionLibrary: pa.analyses.some((a) => a.facts.usesSessionLibrary) || pa.analyses.some((a) => a.library && a.facts.dataStoreCalls.length > 0),
            loads: ds.filter((c) => c.method === "GetAsync").length,
            saves: saves.length,
            savesOnLeave: paths.leaves.some(h => h.observation === "write-observed"),
            bindToClose: paths.closes.length > 0,
            shutdown: paths.shutdown,
            completion: "NOT_VERIFIED",
            leaveHandler: paths.leaves.length > 0,
        },
    };
}
/** Module name a require alias usually carries: Services/PlayerDataService.luau and PlayerDataService/init.luau -> PlayerDataService */
export function moduleNameOf(file) {
    const parts = file.split("/");
    let base = parts.at(-1) ?? "";
    base = base.replace(/\.(luau|lua)$/, "").replace(/\.(server|client)$/, "");
    if (base === "init" && parts.length > 1)
        base = parts.at(-2);
    return base;
}
/**
 * A function counts as protected by its callers when it has at least one caller and every caller
 * is protected (pcall around it, or inside a function that is itself protected this way).
 * Callers are looked for in the function's own file (except calls through another module's
 * require alias) and in modules with a resolved require alias. Unresolved aliases fall back to the module name.
 */
export function protectedByCallers(analyses, pcalled, asked = new Set(), imports = new Map()) {
    // One pass groups call sites by callee as packed numbers (file index, site index); site objects
    // are only built for the callees reached breadth-first from the functions asked about.
    const packed = new Map();
    const lines = analyses.map((a) => (a.facts.callSites ? a.facts.callSites.split("\n") : []));
    lines.forEach((ls, ai) => ls.forEach((line, si) => {
        const callee = line.slice(0, line.indexOf("\t"));
        const list = packed.get(callee);
        if (list)
            list.push(ai * 4096 + si);
        else
            packed.set(callee, [ai * 4096 + si]);
    }));
    const byCallee = new Map();
    const indexed = new Set();
    const index = (names) => {
        let wanted = [...names].filter((n) => !indexed.has(n));
        for (let round = 0; wanted.length && round < 8; round++) {
            const next = [];
            for (const callee of wanted) {
                indexed.add(callee);
                for (const ref of packed.get(callee) ?? []) {
                    const a = analyses[Math.floor(ref / 4096)];
                    const [, qual = "", fn = "", prot, ext] = lines[Math.floor(ref / 4096)][ref % 4096].split("\t");
                    const site = { file: a.path, qual, fn, prot: prot === "1", ext: ext === "1" };
                    // by callee and file (calls in the function's own file) and by callee and qualifier (calls through a require alias)
                    const target = site.ext ? imports.get(`${a.path}\0${qual}`) : undefined;
                    const destination = target ? `f${target}` : site.ext ? `q${qual}` : `f${a.path}`;
                    const k = `${callee}\u0000${destination}`;
                    if (!byCallee.has(k))
                        byCallee.set(k, []);
                    byCallee.get(k).push(site);
                    if (fn && !indexed.has(fn))
                        next.push(fn);
                }
            }
            wanted = [...new Set(next)].filter((n) => !indexed.has(n));
        }
    };
    index(asked);
    const memo = new Map();
    const sitesOf = (file, fn) => {
        const mod = moduleNameOf(file);
        const own = byCallee.get(`${fn}\u0000f${file}`) ?? [];
        const viaAlias = (byCallee.get(`${fn}\u0000q${mod}`) ?? []).filter((s) => s.file !== file);
        return [...own, ...viaAlias];
    };
    // fixpoint: start from "not safe" and only ever add, so recursion and cycles end
    const pending = new Set();
    const safe = (file, fn, depth = 0) => {
        const key = `${file}|${fn}`;
        const known = memo.get(key);
        if (known !== undefined)
            return known;
        if (pending.has(key) || depth > 8)
            return false;
        pending.add(key);
        const sites = sitesOf(file, fn);
        const ok = (sites.length > 0 || pcalled.has(`${file}\0${fn}`)) && sites.every((s) => s.prot || (s.fn !== "" && s.fn !== fn && safe(s.file, s.fn, depth + 1)));
        pending.delete(key);
        memo.set(key, ok);
        return ok;
    };
    return (file, fn) => {
        index(new Set([fn]));
        return safe(file, fn);
    };
}
