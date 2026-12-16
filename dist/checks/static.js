// Static (level A) rules. Each rule states exactly what it saw and how sure
// it is. Rules about player experience are hypotheses by construction.
import { shortId } from "../util/hash.js";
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
        provenance: { sources: m.sources, method: `static-rule:${m.rule}`, confidence: m.confidence, status: m.status },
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
    // --- integrity (adversarial profile) ---
    for (const { path, f } of facts) {
        for (const h of f.remoteHandlers) {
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
            const ip = index.files.find((f) => f.path === a.path)?.instancePath;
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
    const usesSessionLib = facts.some(({ f }) => f.usesSessionLibrary);
    for (const c of dsCalls) {
        if (!c.protected) {
            out.push(finding({
                rule: "data/unprotected-datastore-call",
                title: `${c.method} is not wrapped in pcall`,
                category: "data-loss-risk",
                severity: c.method === "GetAsync" ? "high" : "medium",
                profiles: ["first-time", "progression", "collector"],
                scenario: "session-flow",
                evidence: `${c.method} on line ${c.line} is called outside pcall. DataStore requests can fail (throttling, outages), and an unhandled error stops this code path.`,
                sources: [ref(c.path, c.line)],
                confidence: "high",
                status: "confirmed",
                fix: `Wrap ${c.method} in pcall, retry with backoff, and if loading fails do not let the player overwrite their saved data with defaults.`,
                retest: "Run /playermind:verify; the rule clears when the call is protected.",
            }));
        }
    }
    const saves = dsCalls.filter((c) => c.method === "SetAsync" || c.method === "UpdateAsync");
    const loads = dsCalls.filter((c) => c.method === "GetAsync");
    if (!usesSessionLib && saves.length > 0 && !facts.some(({ f }) => f.bindToClose)) {
        out.push(finding({
            rule: "data/no-bindtoclose",
            title: "Progress is saved, but not when the server shuts down",
            category: "data-loss-risk",
            severity: "medium",
            profiles: ["progression", "collector"],
            scenario: "session-flow",
            evidence: `Found ${saves.length} save call(s) but no game:BindToClose handler in the scanned files.`,
            sources: saves.slice(0, 3).map((s) => ref(s.path, s.line)),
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
    for (const r of index.requires) {
        if (r.status !== "unresolved")
            continue;
        out.push(finding({
            rule: "reference/unresolved-require",
            title: `require target does not exist: ${r.resolvedTo}`,
            category: "broken-reference",
            severity: "high",
            profiles: ["first-time", "casual", "progression"],
            scenario: "onboarding",
            evidence: `${r.expression} resolves to ${r.resolvedTo}, which is inside a Rojo-managed folder but no file maps to it. The script will error when it runs.`,
            sources: [ref(r.from, r.line)],
            confidence: "high",
            status: "confirmed",
            fix: "Fix the path or create the missing ModuleScript.",
            retest: "Run /playermind:verify; the require must resolve.",
        }));
    }
    const handled = new Set(facts.flatMap(({ f }) => f.remotesHandledOnServer));
    const reportedRemote = new Set();
    for (const { path, f } of facts) {
        for (const fired of f.remotesFiredFromClient) {
            if (handled.has(fired.name) || reportedRemote.has(fired.name))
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
