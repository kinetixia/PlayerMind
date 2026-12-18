// Test profiles are configurations for experiments, not claims about real
// groups of people. Numbers in `params` are assumptions, chosen to be easy
// to read and change, and every report repeats that.
import * as path from "node:path";
import { assertSafeId, ConfigError } from "../workspace.js";
import { writeJsonAtomic, readJson } from "../util/fsSafe.js";
import { sha256, stableStringify } from "../util/hash.js";
const COMMON_LIMITS = [
    "A test configuration, not a model of real people. It does not predict how real players behave.",
    "Parameters are editable assumptions, not measured values.",
];
export const BUILTIN_PROFILES = [
    {
        id: "first-time",
        name: "First-time player",
        summary: "Has never seen this game and does not know its controls or loop.",
        goals: ["Work out what to do first", "Get a first reward", "Understand what the reward is for"],
        experience: "none",
        priorities: ["onboarding clarity", "time to first reward", "discoverable UI"],
        allowedActions: ["move", "jump", "touch visible objects", "press visible buttons", "read on-screen text"],
        stoppingConditions: ["No reward and no clear next step within patience window", "Reached first upgrade"],
        signals: ["seconds to first reward", "steps without feedback", "unexplained UI", "dead ends"],
        assumptions: ["Reads short on-screen text", "Does not read external guides", "Will explore for about a minute before leaving"],
        limitations: COMMON_LIMITS,
        params: { actionsPerMinute: 20, patienceSeconds: 60, sessionMinutes: 8 },
        builtin: true,
    },
    {
        id: "casual",
        name: "Casual player",
        summary: "Plays short sessions and leaves when things feel slow or confusing.",
        goals: ["Feel progress inside a short session", "Avoid grinding"],
        experience: "some",
        priorities: ["reward frequency", "low friction", "clear feedback"],
        allowedActions: ["move", "jump", "touch", "press buttons", "buy the cheapest useful item"],
        stoppingConditions: ["Session length reached", "Two minutes with nothing new to do"],
        signals: ["rewards per minute", "time between purchases", "repeated identical actions"],
        assumptions: ["Session of about 10 minutes", "Moderate action rate"],
        limitations: COMMON_LIMITS,
        params: { actionsPerMinute: 25, patienceSeconds: 120, sessionMinutes: 10 },
        builtin: true,
    },
    {
        id: "progression",
        name: "Progression-focused player",
        summary: "Wants clear goals and a steady sense of getting stronger.",
        goals: ["Always know the next goal", "See upgrades pay off"],
        experience: "experienced",
        priorities: ["next-goal visibility", "price curve smoothness", "upgrade value"],
        allowedActions: ["optimise farming", "buy upgrades in order", "rebirth if available"],
        stoppingConditions: ["Next goal unclear", "Next purchase takes far longer than the previous one"],
        signals: ["cost jump ratios", "time to next purchase", "missing next tier"],
        assumptions: ["High action rate", "Buys the cheapest next upgrade as soon as affordable"],
        limitations: COMMON_LIMITS,
        params: { actionsPerMinute: 45, patienceSeconds: 300, sessionMinutes: 30 },
        builtin: true,
    },
    {
        id: "collector",
        name: "Collector",
        summary: "Motivated by pets, items, cosmetics and completing sets.",
        goals: ["Acquire new items", "Keep items across sessions", "Complete collections"],
        experience: "some",
        priorities: ["inventory reliability", "persistence", "rarity transparency"],
        allowedActions: ["hatch/buy items", "equip/unequip", "leave and rejoin"],
        stoppingConditions: ["Item lost", "No new item obtainable in session"],
        signals: ["items acquired", "items retained after rejoin", "duplicate handling"],
        assumptions: ["Will rejoin to check items persist"],
        limitations: COMMON_LIMITS,
        params: { actionsPerMinute: 30, patienceSeconds: 180, sessionMinutes: 20 },
        builtin: true,
    },
    {
        id: "social",
        name: "Social player",
        summary: "Looks for interaction and cooperative activities with others.",
        goals: ["Do something with other players", "See other players' progress"],
        experience: "some",
        priorities: ["multiplayer interactions", "shared spaces", "visible status"],
        allowedActions: ["join a server with others", "trade or team up if available", "chat"],
        stoppingConditions: ["No multiplayer interaction available"],
        signals: ["multiplayer features found", "leaderboard visibility", "team/round participation"],
        assumptions: ["At least one other player is present (live tests need 2+ clients)"],
        limitations: COMMON_LIMITS,
        params: { actionsPerMinute: 20, patienceSeconds: 180, sessionMinutes: 15 },
        builtin: true,
    },
    {
        id: "competitive",
        name: "Competitive player",
        summary: "Seeks mastery, challenge and fair competition.",
        goals: ["Win rounds or climb leaderboards", "Trust that rules are fair"],
        experience: "experienced",
        priorities: ["fairness", "exploit resistance", "skill expression"],
        allowedActions: ["optimise routes", "test edge cases of rules"],
        stoppingConditions: ["Discovers an unfair advantage", "No skill-based goal"],
        signals: ["exploit surface", "round flow", "leaderboard integrity"],
        assumptions: ["Will notice and abuse unfair shortcuts"],
        limitations: COMMON_LIMITS,
        params: { actionsPerMinute: 60, patienceSeconds: 240, sessionMinutes: 25 },
        builtin: true,
    },
    {
        id: "accessibility",
        name: "Accessibility-focused test profile",
        summary: "Checks readability, interaction complexity and avoidable barriers.",
        goals: ["Play without precise timing", "Read all important information", "Use touch, gamepad or keyboard"],
        experience: "some",
        priorities: ["text size and contrast", "input alternatives", "non-audio feedback", "timing tolerance"],
        allowedActions: ["slow input", "single input device", "no audio"],
        stoppingConditions: ["Information only available through audio or colour", "Action requires precise timing"],
        signals: ["feedback channels", "UI entry points", "input methods referenced"],
        assumptions: ["Static analysis can only flag code-level signals; visual checks need Studio screenshots"],
        limitations: [...COMMON_LIMITS, "This profile checks barriers in the game, it does not simulate any disability."],
        params: { actionsPerMinute: 12, patienceSeconds: 120, sessionMinutes: 10 },
        builtin: true,
    },
    {
        id: "free-to-play",
        name: "Free-to-play player",
        summary: "Plays steadily but never spends Robux; checks how far progression goes without paying.",
        goals: ["Reach the main upgrades without paying", "Feel that paid items are optional"],
        experience: "some",
        priorities: ["progression without game passes", "grind length", "paid shortcuts that become requirements"],
        allowedActions: ["everything a casual player does", "never buys game passes or developer products"],
        stoppingConditions: ["Progress needs a purchase", "The next goal is many sessions away"],
        signals: ["time to each upgrade without passes", "gap to players with a multiplier pass", "odds of rare drops"],
        assumptions: ["Buys nothing with Robux", "Moderate pace, medium sessions"],
        limitations: COMMON_LIMITS,
        params: { actionsPerMinute: 30, patienceSeconds: 180, sessionMinutes: 20 },
        builtin: true,
    },
    {
        id: "advanced",
        name: "Advanced player",
        summary: "Knows the game well, plays long sessions and looks at late-game depth.",
        goals: ["Reach the last tier", "Optimise long-term progression", "Find out whether the game keeps going"],
        experience: "experienced",
        priorities: ["late-game walls", "content that runs out", "long-term goals", "rare drops"],
        allowedActions: ["optimise buying order", "farm efficiently", "rebirth when it pays"],
        stoppingConditions: ["Nothing left to work towards", "A wall many hours long"],
        signals: ["time to the last item", "biggest gap between purchases", "expected time for the rarest drop"],
        assumptions: ["High, steady pace", "Long sessions", "Buys in the best order, not the shop's"],
        limitations: COMMON_LIMITS,
        params: { actionsPerMinute: 60, patienceSeconds: 900, sessionMinutes: 60 },
        builtin: true,
    },
    {
        id: "adversarial",
        name: "Adversarial player",
        summary: "Probes insecure remotes, exploitable rewards and unintended shortcuts.",
        goals: ["Get currency without playing", "Skip progression", "Break other players' experience"],
        experience: "experienced",
        priorities: ["remote validation", "server authority", "rate limits"],
        allowedActions: ["fire any RemoteEvent with any arguments", "spam remotes", "teleport own character"],
        stoppingConditions: ["Server-authoritative state changed by forged input"],
        signals: ["unvalidated remote writes", "missing cooldowns", "client-trusted values"],
        assumptions: ["Has full control of their own client, as real exploiters do"],
        limitations: [...COMMON_LIMITS, "Only checks game integrity; it is not a penetration test of Roblox itself."],
        params: { actionsPerMinute: 600, patienceSeconds: 600, sessionMinutes: 10 },
        builtin: true,
    },
];
const ARRAY_FIELDS = ["goals", "priorities", "allowedActions", "stoppingConditions", "signals", "assumptions", "limitations"];
export function validateProfile(raw, source) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw))
        throw new ConfigError(`${source}: profile must be an object`);
    const r = raw;
    const id = assertSafeId(String(r.id ?? ""), "profile id");
    if (typeof r.name !== "string" || !r.name.trim())
        throw new ConfigError(`${source}: name is required`);
    const base = BUILTIN_PROFILES.find((p) => p.id === id);
    const p = base ? structuredClone(base) : {
        id, name: r.name, summary: "", goals: [], experience: "some", priorities: [], allowedActions: [], stoppingConditions: [], signals: [], assumptions: [], limitations: [...COMMON_LIMITS],
        params: { actionsPerMinute: 20, patienceSeconds: 120, sessionMinutes: 10 }, builtin: false,
    };
    p.name = r.name;
    p.builtin = false;
    if (r.summary !== undefined) {
        if (typeof r.summary !== "string")
            throw new ConfigError(`${source}: summary must be a string`);
        p.summary = r.summary;
    }
    if (r.experience !== undefined) {
        if (r.experience !== "none" && r.experience !== "some" && r.experience !== "experienced")
            throw new ConfigError(`${source}: experience must be none|some|experienced`);
        p.experience = r.experience;
    }
    for (const f of ARRAY_FIELDS) {
        const v = r[f];
        if (v === undefined)
            continue;
        if (!Array.isArray(v) || !v.every((x) => typeof x === "string"))
            throw new ConfigError(`${source}: ${f} must be an array of strings`);
        p[f] = v;
    }
    if (r.params !== undefined) {
        if (!r.params || typeof r.params !== "object")
            throw new ConfigError(`${source}: params must be an object`);
        const pr = r.params;
        for (const k of ["actionsPerMinute", "patienceSeconds", "sessionMinutes"]) {
            if (pr[k] === undefined)
                continue;
            const n = pr[k];
            if (typeof n !== "number" || !(n > 0) || n > 100_000)
                throw new ConfigError(`${source}: params.${k} must be a positive number`);
            p.params[k] = n;
        }
    }
    if (!p.limitations.some((l) => l.includes("not a model of real people")))
        p.limitations.unshift(COMMON_LIMITS[0]);
    return p;
}
export async function loadProfiles(ws) {
    const map = new Map(BUILTIN_PROFILES.map((p) => [p.id, structuredClone(p)]));
    const errors = [];
    for (const name of await ws.listJson("profiles")) {
        const file = ws.p("profiles", name);
        try {
            // readJson refuses links (a hostile project could point a profile at a private file) and never
            // echoes file content in its errors (JSON.parse messages quote the start of the input)
            const raw = await readJson(file, 1_000_000);
            if (raw === null)
                continue;
            const p = validateProfile(raw, `profiles/${name}`);
            map.set(p.id, p);
        }
        catch (e) {
            errors.push(e.message);
        }
    }
    return { profiles: [...map.values()], errors };
}
export async function saveProfile(ws, raw) {
    const p = validateProfile(raw, "input");
    await writeJsonAtomic(path.join(ws.p("profiles"), `${p.id}.json`), { ...p, builtin: undefined });
    return p;
}
export function profileHash(p) {
    return sha256(stableStringify({ ...p, name: undefined, summary: undefined })).slice(0, 16);
}
