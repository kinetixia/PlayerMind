// Static (level A) rules. Each rule states exactly what it saw and how sure
// it is. Rules about player experience are hypotheses by construction.
import { shortId } from "../util/hash.js";
/** Where each rule stops looking: why a finding (or its absence) may be incomplete. */
const RULE_LIMITS = {
    "integrity/unvalidated-remote-write": "Reads the handler body (Connect, Once, ConnectParallel, OnServerInvoke), local aliases of client values, functions it names in the same file (also as table fields like Shop.onBuy), and one hop into module functions. Arguments forwarded with ... and method handlers (Shop:onBuy) aren't followed, and validation done in a wrapper, middleware or framework isn't seen.",
    "integrity/client-number-out-of-range": "Bounds count when they come from comparisons, math.clamp/min/max/abs or a validator function in a condition before the use. NaN is only treated as handled by an explicit x ~= x test (math.clamp passes NaN through in Luau). Guard objects and schema libraries aren't followed.",
    "integrity/client-chosen-target": "Only checks that come before the write or destroy in the same handler count. Ownership checks in other functions aren't followed.",
    "integrity/reward-remote-no-cooldown": "Looks for time checks and names like cooldown or debounce inside the handler. Rate limits in a shared networking layer aren't seen.",
    "integrity/hardcoded-secret": "Pattern-based: known key formats and names like apiKey or webhook. Obfuscated or split secrets aren't found.",
    "data/unprotected-datastore-call": "pcall is followed in the same file and through functions handed to pcall anywhere. Callers several steps away aren't, which is why calls inside named functions are only inferred.",
    "data/loaded-never-saved": "Session libraries are recognised by name (ProfileStore, ProfileService, DataStore2 and others). Saving through an unrecognised wrapper isn't seen.",
    "data/no-save-on-leave": "Looks for save calls in files with a PlayerRemoving handler. Saves triggered indirectly, e.g. through events, aren't followed.",
    "data/no-bindtoclose": "Looks for game:BindToClose anywhere in the project. Whether it actually waits for the saves needs a live shutdown test.",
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
    };
}
const ref = (file, line, endLine = line, instancePath) => (instancePath ? { file, lineStart: line, lineEnd: endLine, instancePath } : { file, lineStart: line, lineEnd: endLine });
export function runStaticChecks(pa) {
    const out = [];
    const { analyses, index } = pa;
    const facts = analyses.map((a) => ({ path: a.path, scriptType: a.scriptType, f: a.facts }));
    const kinds = new Set(index.mechanics.map((m) => m.kind));
    const fileByPath = new Map(index.files.map((f) => [f.path, f]));
    // functions anywhere in the project whose arguments reach a write unchecked
    const sinksByName = new Map();
    for (const { path, f } of facts)
        for (const sk of f.functionSinks ?? []) {
            const list = sinksByName.get(sk.fn) ?? [];
            list.push({ path, ...(sk.qual ? { qual: sk.qual } : {}), line: sk.line, args: sk.args });
            sinksByName.set(sk.fn, list);
        }
    // --- integrity (adversarial profile) ---
    for (const { path, f } of facts) {
        for (const h of f.remoteHandlers) {
            const reported = new Set(h.unvalidatedWrites.map((w) => w.param));
            for (const fw of h.forwards ?? []) {
                if (reported.has(fw.param))
                    continue;
                let cands = sinksByName.get(fw.fn) ?? [];
                if (fw.qual) {
                    const q = cands.filter((c) => c.qual === fw.qual);
                    if (q.length)
                        cands = q;
                }
                // a common name defined in several places can't be resolved without types: stay quiet
                if (cands.length !== 1 || !cands[0].args.includes(fw.arg))
                    continue;
                const sink = cands[0];
                reported.add(fw.param);
                out.push(finding({
                    rule: "integrity/unvalidated-remote-write",
                    title: `Client-supplied "${fw.param}" reaches server state through ${fw.qual ? `${fw.qual}.` : ""}${fw.fn}() from ${h.remote}`,
                    category: "integrity",
                    severity: "high",
                    profiles: ["adversarial"],
                    scenario: "adversarial",
                    evidence: `The ${h.remote} handler passes "${fw.param}" (sent by the client) unchecked to ${fw.fn}() on line ${fw.line}. In ${sink.path}:${sink.line}, ${fw.fn}() writes that argument into a .Value or attribute with no type or range check.`,
                    sources: [ref(path, h.line, h.endLine), ref(sink.path, sink.line)],
                    confidence: "medium",
                    status: "inferred",
                    fix: `Check "${fw.param}" in the ${h.remote} handler (type, NaN, range) before calling ${fw.fn}(), or make ${fw.fn}() validate its own input.`,
                    retest: `Run /playermind:verify, then (with Studio) fire ${h.remote} with a huge or negative "${fw.param}" and confirm server state does not change.`,
                }));
            }
            for (const w of h.unvalidatedWrites) {
                out.push(finding({
                    rule: "integrity/unvalidated-remote-write",
                    title: `Client-supplied "${w.param}" is written into server state by ${h.remote}`,
                    category: "integrity",
                    severity: "high",
                    profiles: ["adversarial"],
                    scenario: "adversarial",
                    evidence: `In the ${h.remote} server handler, parameter "${w.param}" (sent by the client) reaches a .Value write on line ${w.line} with no type or range check before it.`,
                    sources: [ref(path, h.line, h.endLine)],
                    confidence: "medium",
                    status: "inferred",
                    fix: `Treat "${w.param}" as untrusted: check typeof/range, or compute the amount on the server from your config instead of accepting it from the client.`,
                    retest: `Run /playermind:verify, then (with Studio) fire ${h.remote} from a client with a huge or negative "${w.param}" and confirm server state does not change.`,
                }));
            }
            for (const u of h.unboundedNumbers ?? []) {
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
                }));
            }
            for (const t of h.clientTargets ?? []) {
                out.push(finding({
                    rule: "integrity/client-chosen-target",
                    title: t.ownScope ? `The client picks which of the player's own values ${h.remote} changes ("${t.param}")` : `The client picks which object ${h.remote} changes ("${t.param}")`,
                    category: "integrity",
                    severity: t.ownScope ? "medium" : "high",
                    profiles: ["adversarial"],
                    scenario: "adversarial",
                    evidence: t.ownScope
                        ? `In the ${h.remote} handler, "${t.param}" (sent by the client) picks which value under the player's own data is written on line ${t.line}, and it isn't checked first. The path starts at the player the server passed in, so other players are out of reach, but a cheater can write to any value in that folder, including ones the UI never offers.`
                        : `In the ${h.remote} handler, "${t.param}" (sent by the client) decides which object is changed, moved or destroyed on line ${t.line}, and it isn't checked first. A cheater can point it at another stat, another player or anything else in the game.`,
                    sources: [ref(path, h.line, h.endLine)],
                    confidence: "medium",
                    status: "inferred",
                    fix: `Check "${t.param}" against an allow-list before using it (if not ALLOWED[${t.param}] then return end), and never let the client name another player's objects. Use the player argument the server gives you instead.`,
                    retest: `With Studio: fire ${h.remote} with "${t.param}" set to a stat or player it shouldn't reach, and confirm nothing changes.`,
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
                }));
            }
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
                    ? `Line ${s.line} contains a string that looks like a ${s.kind}. This script replicates to clients${ip ? ` (${ip})` : ""}, so exploiters can read it. PlayerMind did not copy the value anywhere.`
                    : `Line ${s.line} contains a string that looks like a ${s.kind}. Anyone with edit access to the place or this repository can read it. PlayerMind did not copy the value anywhere.`,
                sources: [ref(a.path, s.line, s.line, ip)],
                confidence: s.kind === "hard-coded credential" ? "medium" : "high",
                status: "confirmed",
                fix: "Revoke and replace the credential now, then load it on the server only, e.g. with HttpService:GetSecret() (Secrets Store), and never send it to clients.",
                retest: "Run /playermind:verify and confirm this finding is resolved. Also check git history: a removed secret is still in old commits until it is revoked.",
            }));
        }
    }
    // --- data persistence ---
    const dsCalls = facts.flatMap(({ path, f }) => f.dataStoreCalls.map((c) => ({ ...c, path })));
    const usesSessionLib = facts.some(({ f }) => f.usesSessionLibrary) || analyses.some((a) => a.library && a.facts.dataStoreCalls.length > 0);
    const libraryFiles = new Set(analyses.filter((a) => a.library).map((a) => a.path));
    // functions the project hands to pcall somewhere (pcall(io.readV1), pcall(backupWriter, ...)), plus their aliases
    const pcalled = new Set(analyses.flatMap((a) => a.facts.pcallTargets ?? []));
    const aliasPairs = analyses.flatMap((a) => a.facts.nameAliases ?? []);
    for (let changed = true; changed;) {
        changed = false;
        for (const [a, b] of aliasPairs)
            if (pcalled.has(a) && !pcalled.has(b)) {
                pcalled.add(b);
                changed = true;
            }
    }
    for (const c of dsCalls) {
        // vendored libraries handle their own errors; self:GetAsync() calls the module's own method
        if (libraryFiles.has(c.path) || c.selfCall)
            continue;
        if (!c.protected && !(c.fn && pcalled.has(c.fn))) {
            // Inside a named function, a caller in another file may still wrap it in pcall,
            // which a per-file read can't always see: say so instead of claiming certainty.
            const inNamedFn = !!c.fn;
            out.push(finding({
                rule: "data/unprotected-datastore-call",
                title: inNamedFn ? `${c.method} in ${c.fn}() is not wrapped in pcall here` : `${c.method} is not wrapped in pcall`,
                category: "data-loss-risk",
                severity: c.method === "GetAsync" ? "high" : "medium",
                profiles: ["first-time", "progression", "collector"],
                scenario: "session-flow",
                evidence: `${c.method} on line ${c.line} is called outside pcall. ${c.memory ? "MemoryStore" : "DataStore"} requests can fail (throttling, outages), and an unhandled error stops this code path.${inNamedFn ? ` No pcall(${c.fn}) was found either, but a caller could still protect it in a way PlayerMind can't follow.` : ""}`,
                sources: [ref(c.path, c.line)],
                confidence: inNamedFn ? "medium" : "high",
                status: inNamedFn ? "inferred" : "confirmed",
                fix: `Wrap ${c.method} in pcall, retry with backoff, and if loading fails do not let the player overwrite their saved data with defaults.`,
                retest: "Run /playermind:verify; the rule clears when the call is protected.",
            }));
        }
    }
    // MemoryStore data is temporary by design, so the "progress lost" rules only look at DataStores
    const saves = dsCalls.filter((c) => !c.memory && (c.method === "SetAsync" || c.method === "UpdateAsync"));
    const loads = dsCalls.filter((c) => !c.memory && c.method === "GetAsync");
    // Only session-style saving (save when the player leaves) loses data on shutdown;
    // games that write immediately on every change don't need BindToClose.
    const leaveSaves = saves.filter((s) => facts.find((x) => x.path === s.path)?.f.playerRemoving);
    if (!usesSessionLib && leaveSaves.length > 0 && !facts.some(({ f }) => f.bindToClose)) {
        out.push(finding({
            rule: "data/no-bindtoclose",
            title: "Progress is saved, but not when the server shuts down",
            category: "data-loss-risk",
            severity: "medium",
            profiles: ["progression", "collector"],
            scenario: "session-flow",
            evidence: `Data is saved when players leave (${leaveSaves.length} save call(s) in files with a PlayerRemoving handler), but there's no game:BindToClose handler, so players still in a server when it shuts down can lose progress.`,
            sources: leaveSaves.slice(0, 3).map((s) => ref(s.path, s.line)),
            confidence: "medium",
            status: "inferred",
            fix: "Add game:BindToClose that saves every connected player's data before the server closes.",
            retest: "Run /playermind:verify. Live: start a local server in Studio, earn currency, stop the server, rejoin and confirm the balance persisted.",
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
            retest: "Static: rerun /playermind:friction. Live: run the onboarding journey as first-time in Studio and record whether the first reward is reached without outside help.",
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
            retest: "Static: rerun /playermind:analyze. Live: find the shop as first-time without reading code.",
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
    return out;
}
/**
 * Facts the experiment engine uses to settle the adversarial and session-flow
 * journeys from code alone. They describe what the code does, not what a
 * player saw, and runs that use them say so.
 */
export function codeContracts(pa) {
    const handlers = pa.analyses.filter((a) => a.scriptType !== "client").flatMap((a) => a.facts.remoteHandlers.map((h) => ({ ...h, path: a.path })));
    const followed = handlers.filter((h) => h.followed !== false);
    const checked = followed.filter((h) => h.allChecked);
    const ds = pa.analyses.filter((a) => !a.library).flatMap((a) => a.facts.dataStoreCalls.filter((c) => !c.memory).map((c) => ({ ...c, a })));
    const saves = ds.filter((c) => c.method === "SetAsync" || c.method === "UpdateAsync");
    return {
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
            savesOnLeave: saves.some((c) => c.a.facts.playerRemoving),
            bindToClose: pa.analyses.some((a) => a.facts.bindToClose),
            leaveHandler: pa.analyses.some((a) => !a.library && a.facts.playerRemoving),
        },
    };
}
