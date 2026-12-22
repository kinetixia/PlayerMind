import { redact, stripControl } from "../util/redact.js";
import { checkedBy } from "../report/verdict.js";
const preferred = {
    shop: "shop", economy: "first-upgrade", saves: "session-flow", ui: "onboarding", audio: "first-reward",
    inventory: "inventory", multiplayer: "multiplayer", gameplay: "progression", remotes: "adversarial",
};
const protocols = {
    onboarding: ["Join with a fresh profile and try to reach the first objective unaided.", "Record the first visible cue, input and any blocked step."],
    "first-reward": ["Trigger the earning action once and compare the balance and feedback.", "Check one server credit and synchronized visual and sound cues."],
    "first-upgrade": ["Earn the first purchase from a fresh balance at the selected pace.", "Record the first affordable action, displayed price, charge and item effect."],
    progression: ["Time the step immediately before and after the longest modeled gap.", "Compare rewards, prerequisites and time to the next upgrade."],
    inventory: ["Acquire, equip and remove an item, then rejoin.", "Check count, equipped state and persistence without duplicate items."],
    shop: ["Try an unaffordable purchase and then an affordable one with test currency.", "Check rejection feedback, exactly one charge and the advertised reward."],
    "session-flow": ["Record progress, close the test server with the player connected, then rejoin.", "Compare the saved fields after a slow or failed write in an isolated test store."],
    multiplayer: ["Join a round with a second client already playing.", "Compare round state on both clients and one reward per eligible player."],
    adversarial: ["Review the server validation path and exercise its documented input contract in an isolated test.", "Check ownership, permitted state transitions and authoritative balances."],
};
const clean = (s) => stripControl(redact(s)).replace(/\s+/g, " ").slice(0, 170);
const location = (f) => {
    const ref = f.provenance.sources[0];
    return ref ? clean(ref.file) + ":" + ref.lineStart : undefined;
};
const pairKey = (p) => JSON.stringify([p.journey, p.profile]);
function choosePair(input, scenario, preferredProfiles = []) {
    const journey = input.journeys.find(j => j.scenario === scenario);
    if (!journey)
        return;
    const profile = preferredProfiles.find(id => journey.profiles.includes(id)) ?? journey.profiles[0];
    if (profile)
        return { journey: journey.id, profile };
}
function inspect(f, input) {
    const receipt = f.rule.startsWith("monetization/receipt-");
    const save = f.rule.startsWith("data/");
    const target = choosePair(input, f.scenario, f.profiles);
    const tool = receipt || f.category === "integrity" ? "security" : "friction";
    const observation = input.index.contracts?.receipts?.find(r => r.file === f.provenance.sources[0]?.file && r.line === f.provenance.sources[0]?.lineStart);
    if (receipt)
        return { action: "inspect", tool, target, at: location(f),
            reason: `Receipt evidence · ${observation?.observation ?? "unresolved"}. A regular shop test cannot establish durable grants.`,
            next: observation?.observation === "memory-table" ? "Trace the receipt record across a server restart. Check the transaction that persists the reward and ID." :
                observation?.observation === "unresolved" ? "Locate the actual receipt handler and storage adapter before recommending a code change." :
                    "Check the purchase decision, retry path and atomic reward record together.",
            verify: "Replay a synthetic receipt after a failed save across two isolated test sessions. Confirm exactly one grant. Never spend real Robux." };
    if (save && f.rule === "data/shutdown-save-unverified") {
        const state = input.index.contracts?.persistence.shutdown;
        return { action: "inspect", tool, target, at: location(f), reason: `Shutdown path · ${state ?? "unknown"}. Completion is unverified.`,
            next: state === "detached" ? "Trace how shutdown waits for outstanding saves before the callback returns." : "Follow the shutdown callback to a durable write and its failure handler.",
            verify: protocols["session-flow"].join(" ") };
    }
    return { action: "inspect", tool, target, at: location(f), reason: clean(f.title), next: clean(f.suggestedFix), verify: clean(f.retest) };
}
/** Separate evidence tiers first. Within a tier, prioritize affected pairs
 * with a risk, uncovered profiles and a concrete discriminating experiment. */
export function decide(input) {
    const { gate, focus, active } = input;
    if (input.partial)
        return { action: "restore-coverage", tool: "doctor", reason: "The current scan or profile set is incomplete.",
            next: "Resolve scan and profile errors before choosing a repair.", verify: "Repeat the same focus and check coverage against the retained baseline." };
    const failed = gate.failures.find(f => f.status === "FAIL") ?? gate.failures[0];
    if (failed) {
        const blocked = failed.status === "BLOCKED";
        const target = input.journeys.some(j => j.id === failed.journey && j.profiles.includes(failed.profile)) ?
            { journey: failed.journey, profile: failed.profile } : undefined;
        const live = failed.level === "C-live";
        return { action: blocked ? "unblock" : "review-failure", tool: blocked ? "doctor" : "memory", target,
            reason: `A current ${live ? `Studio run${failed.conditions ? ` (${failed.conditions})` : ""}` : "project test"} ${blocked ? "was blocked" : "failed"}. This takes precedence over offline estimates.`,
            next: blocked ? "Restore the missing test capability before changing game logic." : "Read the recorded failure and isolate the first step that diverged.",
            verify: live ? "Repeat that exact journey and profile under the same conditions." : "Recheck the same trusted test when authorized. A Studio estimate cannot clear a test failure." };
    }
    // What a player ran into outranks what the code suggests.
    const stuck = input.findings.find(f => f.rule === "live/unreachable-control");
    if (stuck)
        return { action: "inspect", tool: "senses", target: choosePair(input, stuck.scenario, stuck.profiles), at: location(stuck),
            reason: clean(stuck.title) + ". " + clean(stuck.evidence), next: clean(stuck.suggestedFix),
            verify: "Look at the same screen again in Studio and press the control as a player would." };
    // Code that ran and failed outranks code that only looks wrong.
    const ran = input.findings.find(f => checkedBy(f) === "simulated run" && f.provenance.status === "confirmed" && (f.severity === "critical" || f.severity === "high"));
    if (ran)
        return { action: "inspect", tool: "rehearse", target: choosePair(input, ran.scenario, ran.profiles), at: location(ran),
            reason: clean(ran.title) + ". It happened when the code ran without Studio.", next: clean(ran.suggestedFix),
            verify: "Call playermind_rehearse after the fix. The point has to be gone and no new one may appear." };
    const staticIssues = input.findings.filter(f => f.level === "A-static" && f.provenance.status !== "hypothetical");
    const blocker = staticIssues.find(f => f.severity === "critical" || f.severity === "high");
    if (blocker)
        return inspect(blocker, input);
    const urgent = staticIssues.find(f => f.rule.startsWith("monetization/receipt-") && f.severity !== "info" ||
        ["data/no-bindtoclose", "data/no-save-on-leave", "data/shutdown-save-unverified"].includes(f.rule));
    if (urgent)
        return inspect(urgent, input);
    if (input.retired)
        return { action: "restore-coverage", tool: "journeys", reason: "Previously checked journey/profile pairs disappeared.",
            next: "Check whether the mechanic was intentionally removed or its mapping changed.", verify: "Reconcile the removed pairs before accepting a fix." };
    const receipts = staticIssues.find(f => f.rule.startsWith("monetization/receipt-"));
    if (receipts && (focus === "shop" || active.includes("shop") || input.rows.length === 0))
        return inspect(receipts, input);
    const write = input.index.contracts?.writes?.find(w => w.unknown);
    if (write)
        return { action: "inspect", tool: "security", at: clean(write.file) + ":" + write.line,
            reason: "NOT_VERIFIED · the server decision for " + clean(write.target) + " is unresolved.",
            next: "Trace the server-owned price, reward or ownership rule before trusting the supplied argument.",
            verify: "Verify the intended server decision in a private test place." };
    const unknown = input.index.contracts?.coverage?.reasons[0];
    if (unknown)
        return { action: "inspect", tool: "security", reason: "UNKNOWN · " + clean(unknown),
            next: "Resolve the callback or dependency at the indicated source before recommending changes.",
            verify: "Repeat the analysis and verify the actual handler in an isolated Studio test." };
    const mismatch = input.timing.find(t => t.investigate);
    if (mismatch && ["auto", "live", "economy", "shop", "all"].includes(focus)) {
        return { action: "compare", tool: "economy", target: { journey: "J-first-upgrade", profile: mismatch.profile },
            reason: `The current Studio record is ${mismatch.observedSeconds}s. The full-action model gives ${mismatch.modelSeconds}s.`,
            next: "Compare the actual starting balance, action cadence, unlocks and time spent reaching the shop before changing price.",
            verify: "Repeat with the same profile and time the first affordable action separately from the checkout." };
    }
    const blockers = new Set(gate.blockers.map(b => b.id));
    const modelBlocker = input.findings.find(f => f.level === "B-deterministic" && blockers.has(f.id));
    const detailedPace = modelBlocker?.rule === "economy/slow-first-upgrade" &&
        input.pace.some(p => p.seconds > p.limit && modelBlocker.profiles.includes(p.profile));
    if (modelBlocker && !detailedPace)
        return { action: "inspect", tool: "economy", at: location(modelBlocker), reason: clean(modelBlocker.title),
            next: "Confirm model inputs against the game configuration before adjusting prices or rewards.",
            verify: "Repeat the model with the confirmed inputs and compare to an observed session." };
    const observed = new Set(gate.executed.filter(r => r.level === "C-live" && r.status === "PASS").map(pairKey));
    const preview = new Map(input.rows.map(r => [pairKey(r), r.estimate]));
    const candidates = [];
    for (const j of input.journeys)
        for (const profile of j.profiles) {
            const target = { journey: j.id, profile };
            const key = pairKey(target);
            const estimate = preview.get(key);
            const explicit = preferred[focus] === j.scenario;
            const affected = active.some(a => preferred[a] === j.scenario);
            const pace = j.scenario === "first-upgrade" ? input.pace.find(p => p.profile === profile) : undefined;
            if (!estimate && !affected && !pace && focus !== "live" && !gate.stale)
                continue;
            if (observed.has(key) && !(detailedPace && pace && pace.seconds > pace.limit))
                continue;
            const [next, verify] = protocols[j.scenario];
            const senses = (j.scenario === "first-reward" && active.includes("audio")) ||
                (j.scenario === "onboarding" && active.includes("ui")) || (j.scenario === "shop" && active.includes("shop"));
            const exposure = input.findings.find(f => f.scenario === j.scenario && f.level !== "C-live" && f.profiles.includes(profile));
            let score = (explicit ? 90 : 0) + (affected ? 24 : 0) + (estimate === "risk" ? 45 : 0) + (senses ? 8 : 0) +
                (exposure ? (exposure.provenance.status === "hypothetical" ? 2 : 14) : 0) +
                (j.scenario === "session-flow" && input.index.contracts?.persistence.dataStores ? 12 : 0);
            let step = { action: "playtest", tool: senses ? "senses" : "experiment", target, next, verify,
                at: exposure ? location(exposure) : undefined,
                reason: explicit ? "Requested focus with no current Studio pass for this profile." :
                    estimate === "risk" ? "The offline estimate flags this profile. A current live check is missing." :
                        affected ? "This journey matches the affected mechanic and lacks a current Studio pass." :
                            "This profile lacks current Studio evidence for the selected review." };
            if (pace && (pace.seconds > pace.limit || pace.prior !== undefined)) {
                if (detailedPace && pace.seconds > pace.limit)
                    score += 150;
                score += pace.crossed ? 100 : pace.seconds > pace.limit ? 42 : 18;
                const diff = pace.prior === undefined ? "" : `${pace.prior} → `;
                const known = pace.affordableBalance !== null;
                step = { action: "compare", tool: "economy", target, at: clean(pace.source.file) + ":" + pace.source.line,
                    reason: `Modeled full actions · ${diff}${pace.seconds}s vs ${pace.limit}s patience window.${pace.crossed ? " Newly over the limit." : ""}`,
                    next: known ? `Compare the price with the modeled balance of ${pace.affordableBalance} at the limit (shortfall ${pace.shortfall}). Check prerequisites before tuning.` :
                        "Verify the extracted reward, currency, starting balance and price before changing balance.",
                    verify: "At this profile pace, record actual action count, time and first affordable purchase in a fresh test session." };
            }
            candidates.push({ ...target, score, step });
        }
    candidates.sort((a, b) => b.score - a.score);
    const top = candidates[0];
    if (!top)
        return { action: "observe", tool: "gate", reason: "No new check was selected from the current evidence and focus.",
            next: "Keep the current behavior. Reassess after an edit or new observation.", verify: "Check release requirements separately. This review does not certify the game." };
    return { ...top.step, alternatives: candidates.filter(c => c.journey !== top.journey).slice(0, 2).map(c => ({
            journey: c.journey, profile: c.profile, reason: c.step.reason,
        })) };
}
export function describe(d, compact) {
    const target = d.target ? ` · ${d.target.journey}/${d.target.profile}` : "";
    return [`Next · ${d.action}${target} · ${d.tool}${d.at ? " · " + d.at : ""}`, d.reason, d.next, ...(compact ? [] : ["Check · " + d.verify])].join("\n");
}
