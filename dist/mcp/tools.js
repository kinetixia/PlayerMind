// MCP tool definitions. Schemas are strict (additionalProperties: false) and
// validated before any handler runs.
import { opInit, opAnalyze, opHistory, opQuery, opJourneys, opProfiles, opExperiment, opObserve, opFinish, opCompare, opFriction, opVerify, opTrustTests, opMemory, opStatus, opDoctor, isMetric, } from "../ops.js";
import { METRICS } from "../compare/index.js";
import { opSecurity, opEconomy, opMap, opImpact, opSwarm, opAgents, opForecast } from "../ops-intel.js";
import { updater } from "../updates/manager.js";
import { ENGINE_VERSION } from "../version.js";
import { opGate } from "../gate.js";
import { opMetrics } from "../metrics.js";
let launcher;
export function setUpdateManager(manager) { launcher = manager; }
const obj = (properties = {}, required = []) => ({ type: "object", properties, required, additionalProperties: false });
const s = (description, extra = {}) => ({ type: "string", description, maxLength: 2000, ...extra });
const b = (description) => ({ type: "boolean", description });
const numMap = (description) => ({ type: "object", description, additionalProperties: { type: "number", minimum: 0 } });
// Writes stay inside .playermind/; none of these tools edits the user's game files.
const local = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
export const TOOLS = [
    {
        name: "playermind_init",
        title: "Initialise PlayerMind",
        description: "Create .playermind/ in the project (git-ignored, local only) and build the first index. Does not modify any existing file.",
        inputSchema: obj(),
        annotations: local,
        run: (root) => opInit(root),
    },
    {
        name: "playermind_analyze",
        title: "Analyse project",
        description: "Incrementally index the Roblox project (Luau, Rojo) and return a compact summary: game type, mechanics with file:line provenance, economy model, broken requires, journeys, top findings. Reads files only; never runs project code.",
        inputSchema: obj({ force: b("Ignore the cache and re-read every file") }),
        annotations: local,
        run: (root, a) => opAnalyze(root, { force: a.force === true }),
    },
    {
        name: "playermind_update_status",
        title: "Runtime and automatic updates",
        description: "Local update status for this installation, including running version, next launch, offline mode and last known release. Does not contact a server.",
        inputSchema: obj(), annotations: readOnly,
        run: async (root) => {
            const manager = launcher ?? await updater(root).catch(() => null);
            if (!manager)
                return { text: `Running ${ENGINE_VERSION}. Use updates status from the original installation to inspect the update channel.` };
            const { root: _path, ...status } = await manager.status();
            return { text: `Running ${ENGINE_VERSION}. Next launch ${status.version}. Automatic checks ${status.enabled ? "on" : "off"}. Offline mode ${status.offline ? "on" : "off"}. Latest known ${status.latest ?? "unknown"}. Last check ${status.checked ?? "never"}. ${status.failed ? "Last check failed." : ""} ${status.warnings.join(" ")}`, data: status };
        },
    },
    {
        name: "playermind_query",
        title: "Look up mechanics",
        description: "Return only the mechanics matching a kind, text or file, with provenance. Use instead of re-reading source files.",
        inputSchema: obj({ kind: s("Mechanic kind, e.g. currency, shop, remote, persistence, checkpoint"), text: s("Substring of the mechanic name"), file: s("Project-relative file path") }),
        annotations: local,
        run: (root, a) => opQuery(root, { ...(a.kind ? { kind: String(a.kind) } : {}), ...(a.text ? { text: String(a.text) } : {}), ...(a.file ? { file: String(a.file) } : {}) }),
    },
    {
        name: "playermind_journeys",
        title: "List journeys",
        description: "List player journeys grounded in the project's code, with the execution levels available for each.",
        inputSchema: obj(),
        annotations: local,
        run: (root) => opJourneys(root),
    },
    {
        name: "playermind_profiles",
        title: "List or save profiles",
        description: "List test profiles, or save a custom profile (JSON object with id, name and optional goals, params, etc.). Profiles are test configurations, not real people.",
        inputSchema: obj({ add: { type: "object", description: "Profile to create or override (same id overrides a built-in)" } }),
        annotations: { ...local, idempotentHint: false },
        run: (root, a) => opProfiles(root, a.add),
    },
    {
        name: "playermind_experiment",
        title: "Run experiment",
        description: "Run a journey for a profile at the highest available offline level (A static, B deterministic), or start a live level C run that you then execute through the Roblox Studio MCP tools and record with playermind_record_observation. Reuses a previous result when its inputs are unchanged unless fresh=true. allow_exec runs the creator's configured test commands: ask the creator first.",
        inputSchema: obj({
            journey_id: s("Journey id from playermind_journeys, e.g. J-first-upgrade", { maxLength: 128 }),
            profile_id: s("Profile id, e.g. first-time", { maxLength: 128 }),
            level: { type: "string", enum: ["auto", "A", "B", "C"], description: "auto = best offline level; C = live Studio protocol" },
            overrides: numMap("Economy parameter overrides for a what-if run: reward, start, passive, or an item path like Upgrades[1].Price"),
            allow_exec: b("Allow running the test commands from .playermind/config.json (creator approval required)"),
            fresh: b("Do not reuse an earlier identical result"),
        }, ["journey_id", "profile_id"]),
        annotations: { ...local, idempotentHint: false },
        run: (root, a, signal) => opExperiment(root, {
            signal,
            journeyId: String(a.journey_id),
            profileId: String(a.profile_id),
            level: a.level ?? "auto",
            overrides: a.overrides ?? {},
            allowExec: a.allow_exec === true,
            fresh: a.fresh === true,
        }),
    },
    {
        name: "playermind_record_observation",
        title: "Record live observation",
        description: "Attach one observation to a live (level C) run: what a Studio MCP tool actually returned. Quote briefly; never record expectations or guesses as observed.",
        inputSchema: obj({
            run_id: s("Run id", { maxLength: 128 }),
            source: s("Tool or step that produced it, e.g. execute_luau probe, screen_capture, get_console_output", { maxLength: 120 }),
            summary: s("What was seen"),
            data: { type: "object", description: "Small structured payload (under 20 KB), e.g. parsed leaderstats" },
            status: { type: "string", enum: ["observed", "inferred"], description: "inferred = your interpretation, not directly shown by the tool" },
        }, ["run_id", "source", "summary"]),
        annotations: { ...local, idempotentHint: false },
        run: (root, a) => opObserve(root, String(a.run_id), {
            source: String(a.source),
            summary: String(a.summary),
            ...(a.data ? { data: a.data } : {}),
            ...(a.status ? { status: a.status } : {}),
        }),
    },
    {
        name: "playermind_finish_run",
        title: "Finish live run",
        description: "Close a live run with its outcome. Without recorded observations the outcome becomes inconclusive.",
        inputSchema: obj({
            run_id: s("Run id", { maxLength: 128 }),
            outcome: { type: "string", enum: ["pass", "fail", "inconclusive", "not-run"] },
            notes: s("Short notes: what blocked or surprised you"),
            metrics: numMap("Measured numbers, e.g. secondsToFirstReward"),
        }, ["run_id", "outcome"]),
        annotations: { ...local, idempotentHint: false },
        run: (root, a) => opFinish(root, String(a.run_id), a.outcome, a.notes ? String(a.notes) : undefined, a.metrics),
    },
    {
        name: "playermind_compare",
        title: "Compare baseline and variant",
        description: "Compare a baseline and a variant (git revisions, WORKTREE, dir:<path>, and/or economy overrides) on the same offline journeys and judge a hypothesis. Never checks out or edits files.",
        inputSchema: obj({
            metric: { type: "string", enum: [...METRICS] },
            expect: { type: "string", enum: ["increase", "decrease", "change", "no-change"] },
            baseline: s("Git revision, WORKTREE or dir:<path>. Default HEAD (or WORKTREE when only overrides are given)", { maxLength: 200 }),
            variant: s("Git revision, WORKTREE or dir:<path>. Default WORKTREE", { maxLength: 200 }),
            set: numMap("Economy overrides applied to the variant"),
            profiles: { type: "array", items: { type: "string", maxLength: 128 }, description: "Profile ids (default first-time, casual, progression)" },
            hypothesis: s("The hypothesis in words"),
        }, ["metric", "expect"]),
        annotations: { ...local, idempotentHint: false },
        run: (root, a) => {
            const metric = String(a.metric);
            if (!isMetric(metric))
                throw new Error(`unknown metric ${metric}`);
            return opCompare(root, {
                metric,
                expect: a.expect,
                ...(a.baseline ? { baseline: String(a.baseline) } : {}),
                ...(a.variant ? { variant: String(a.variant) } : {}),
                ...(a.set ? { set: a.set } : {}),
                ...(Array.isArray(a.profiles) ? { profiles: a.profiles } : {}),
                ...(a.hypothesis ? { hypothesisText: String(a.hypothesis) } : {}),
            });
        },
    },
    {
        name: "playermind_friction",
        title: "Write friction map",
        description: "Write the player friction map (Markdown + self-contained HTML) to .playermind/reports and return the top findings.",
        inputSchema: obj({ html: b("Also write the HTML report (default true)") }),
        annotations: { ...local, idempotentHint: false },
        run: (root, a) => opFriction(root, { html: a.html !== false }),
    },
    {
        name: "playermind_trust_tests",
        title: "Review, approve or revoke test commands",
        description: "Without hash: list the test commands from .playermind/config.json, whether they are approved on this machine, and their approval hash. With revoke=true: remove the stored approval. With hash: approve exactly those commands. Only pass hash after showing the creator the exact commands and getting an explicit yes; never approve on your own.",
        inputSchema: obj({ revoke: b("Remove approval for this project"), hash: s("Approval hash returned by a previous call without hash", { maxLength: 64 }) }),
        annotations: { ...local, idempotentHint: true },
        run: (root, a) => opTrustTests(root, typeof a.hash === "string" ? a.hash : undefined, a.revoke === true),
    },
    {
        name: "playermind_gate",
        title: "Local release readiness",
        description: "Evaluate the release against a severity threshold, current test failures and optional test and Studio coverage requirements. No test execution or publishing.",
        inputSchema: obj({ severity: s("Minimum blocking severity, default high", { enum: ["critical", "high", "medium", "low"] }),
            require_tests: b("Require a current pass for each configured command"), require_live: b("Require a current live pass for every proposed journey") }),
        annotations: local,
        run: (root, a) => opGate(root, { severity: a.severity, requireTests: a.require_tests === true, requireLive: a.require_live === true }),
    },
    {
        name: "playermind_verify",
        title: "Verify after a change",
        description: "Re-index, report resolved/new findings and rerun stale offline experiments. allow_exec reruns configured test commands (ask the creator first).",
        inputSchema: obj({ allow_exec: b("Allow running configured test commands") }),
        annotations: { ...local, idempotentHint: false },
        run: (root, a, signal) => opVerify(root, { signal, allowExec: a.allow_exec === true }),
    },
    {
        name: "playermind_memory",
        title: "Experiment memory",
        description: "Facts from earlier experiments that are still valid for the current code, plus which ones went stale and why. Check this before re-running work.",
        inputSchema: obj(),
        annotations: readOnly,
        run: (root) => opMemory(root),
    },
    {
        name: "playermind_status",
        title: "Status",
        description: "Project, index, findings and experiment status, including stale results and live runs awaiting observations.",
        inputSchema: obj(),
        annotations: readOnly,
        run: (root) => opStatus(root),
    },
    {
        name: "playermind_doctor",
        title: "Doctor",
        description: "Diagnose PlayerMind setup (Node, workspace, config, profiles, git, Rojo, secret exclusion).",
        inputSchema: obj(),
        annotations: readOnly,
        run: (root) => opDoctor(root),
    },
    {
        name: "playermind_security",
        title: "Security report",
        description: "Security findings split into reproduced in a live playtest, confirmed in code, and possible (pattern matches). Each has file:line, the path the client value takes across modules, what an attacker needs, the impact, a confidence and a fix. Static unless a live run says otherwise.",
        inputSchema: obj(),
        annotations: local,
        run: (root) => opSecurity(root),
    },
    {
        name: "playermind_economy",
        title: "Economy intelligence",
        description: "Calculated from the game's config (level B): time to progress per profile, payback per upgrade, useless or dominated upgrades, shop order vs best buying order, sell-back loops, drop odds and their cost, Robux items and free-to-play vs paid. Lists its assumptions.",
        inputSchema: obj(),
        annotations: local,
        run: (root) => opEconomy(root),
    },
    {
        name: "playermind_forecast",
        title: "Session forecast",
        description: "Seeded Monte Carlo simulation of purchase timing and drops from a profile. Compare overrides with the same samples. Calculated assumptions only.",
        inputSchema: obj({
            profile: s("Profile id, default first-time"),
            trials: { type: "integer", minimum: 1, maximum: 10000, description: "Simulated sessions, default 1000" },
            seed: { type: "integer", minimum: 0, maximum: 4294967295, description: "Reproducible sample seed, default 42" },
            spread: { type: "integer", minimum: 0, maximum: 100, description: "Uniform pace variation in percent, default 20" },
            overrides: numMap("Optional variant prices, start, reward or passive income"),
        }),
        annotations: local,
        run: (root, a) => opForecast(root, {
            profile: a.profile, trials: a.trials, seed: a.seed,
            spread: a.spread, set: a.overrides,
        }),
    },
    {
        name: "playermind_metrics",
        title: "Cohort metrics",
        description: "Read a named aggregate CSV from .playermind/imports. Return weighted retention, session length and journey funnel drop-off. Use only a creator-designated aggregate export.",
        inputSchema: obj({ file: s("Plain CSV filename in .playermind/imports", { maxLength: 105 }),
            compare: s("Second aggregate export to compare against the first", { maxLength: 105 }), report: b("Write a local HTML report of aggregate results") }, ["file"]),
        annotations: { ...local, idempotentHint: false },
        run: (root, a) => opMetrics(root, String(a.file), { compare: a.compare, report: a.report === true }),
    },
    {
        name: "playermind_map",
        title: "System map",
        description: "Architecture overview: every remote with where the client fires it, where the server handles it, whether arguments are checked and what state it reaches; the most depended-on modules; saved-data and Robux code. With file=..., one file's requires, dependents and what a change there can reach.",
        inputSchema: obj({ file: s("Project-relative file path to inspect"), remote: s("Only remotes whose name contains this") }),
        annotations: local,
        run: (root, a) => opMap(root, { ...(typeof a.file === "string" ? { file: a.file } : {}), ...(typeof a.remote === "string" ? { remote: a.remote } : {}) }),
    },
    {
        name: "playermind_impact",
        title: "Update impact",
        description: "Compare two versions (default: last commit vs your current files): changed files, the systems they reach through requires and shared remotes, security and other findings resolved or introduced, broken requires, and economy changes. Reads git objects only; never checks out or edits files.",
        inputSchema: obj({ base: s("Baseline: a git revision (default HEAD)"), head: s("Version to judge: WORKTREE (default) or a git revision") }),
        annotations: local,
        run: (root, a) => opImpact(root, { ...(typeof a.base === "string" ? { base: a.base } : {}), ...(typeof a.head === "string" ? { head: a.head } : {}) }),
    },
    {
        name: "playermind_swarm",
        title: "Player swarm",
        description: "Six player agents (new, casual, competitive, exploit hunter, free-to-play, advanced) read the same evidence with their own goals and strategies. Every conclusion is tagged code, calculated or hypothesis, and anything that needs a running game is listed as a live test. Doesn't simulate real people.",
        inputSchema: obj(),
        annotations: local,
        run: (root) => opSwarm(root),
    },
    {
        name: "playermind_agents",
        title: "Player agents (model)",
        description: "Six player agents (beginner, casual, competitive, explorer, grinder, exploit tester), each with an explicit decision rule and a measurable goal, play through the economy model read from the code and log every decision. Reports quit points, softlocks, monotony, content that runs out, dead currency and possible abuse. Model only: nothing is run in Roblox.",
        inputSchema: obj({ decisions: { type: "integer", minimum: 0, description: "How many decisions to show per agent (default 6; all are in the data)" } }),
        annotations: local,
        run: (root, a) => opAgents(root, typeof a.decisions === "number" ? { decisions: Math.min(40, Math.floor(a.decisions)) } : {}),
    },
    {
        name: "playermind_history",
        title: "Scan history",
        description: "Earlier analyses of this project: list them and show what changed between two (new findings, findings that came back after a fix, findings gone, files added/removed/changed). from/to take a scan id or a position (1 = oldest, -1 = latest). clear=true deletes the whole history (ask the creator first).",
        inputSchema: obj({ from: s("Scan id or position", { maxLength: 64 }), to: s("Scan id or position", { maxLength: 64 }), clear: b("Delete every stored scan") }),
        annotations: { ...local, idempotentHint: false, destructiveHint: true },
        run: (root, a) => opHistory(root, { ...(typeof a.from === "string" ? { from: a.from } : {}), ...(typeof a.to === "string" ? { to: a.to } : {}), clear: a.clear === true }),
    },
];
export function validate(schema, value, at = "arguments") {
    const errs = [];
    switch (schema.type) {
        case "object": {
            if (value === null || typeof value !== "object" || Array.isArray(value))
                return [`${at} must be an object`];
            const v = value;
            for (const r of schema.required ?? [])
                if (!Object.prototype.hasOwnProperty.call(v, r) || v[r] === undefined)
                    errs.push(`${at}.${r} is required`);
            for (const [k, val] of Object.entries(v)) {
                const ps = schema.properties && Object.prototype.hasOwnProperty.call(schema.properties, k) ? schema.properties[k] : undefined;
                if (ps)
                    errs.push(...validate(ps, val, `${at}.${k}`));
                else if (schema.additionalProperties === false)
                    errs.push(`${at}.${k} is not allowed`);
                else if (schema.additionalProperties && typeof schema.additionalProperties === "object")
                    errs.push(...validate(schema.additionalProperties, val, `${at}.${k}`));
            }
            break;
        }
        case "string":
            if (typeof value !== "string")
                errs.push(`${at} must be a string`);
            else {
                if (schema.maxLength && value.length > schema.maxLength)
                    errs.push(`${at} is too long`);
                if (schema.enum && !schema.enum.includes(value))
                    errs.push(`${at} must be one of ${schema.enum.join(", ")}`);
            }
            break;
        case "number":
        case "integer":
            if (typeof value !== "number" || !Number.isFinite(value))
                errs.push(`${at} must be a number`);
            else if (schema.type === "integer" && !Number.isSafeInteger(value))
                errs.push(`${at} must be an integer`);
            else if (schema.maximum !== undefined && value > schema.maximum)
                errs.push(`${at} must be <= ${schema.maximum}`);
            else if (schema.minimum !== undefined && value < schema.minimum)
                errs.push(`${at} must be >= ${schema.minimum}`);
            break;
        case "boolean":
            if (typeof value !== "boolean")
                errs.push(`${at} must be a boolean`);
            break;
        case "array":
            if (!Array.isArray(value))
                errs.push(`${at} must be an array`);
            else if (schema.items)
                value.forEach((x, i) => errs.push(...validate(schema.items, x, `${at}[${i}]`)));
            break;
    }
    return errs;
}
