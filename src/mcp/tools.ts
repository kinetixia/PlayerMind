// MCP tool definitions. Schemas are strict (additionalProperties: false) and
// validated before any handler runs.

import {
  opInit, opAnalyze, opHistory, opQuery, opJourneys, opProfiles, opExperiment, opObserve, opFinish, opCompare, opFriction, opVerify, opTrustTests, opMemory, opStatus, opDoctor, OpResult, isMetric,
} from "../ops.js";
import { opMatrix } from "../matrix.js";
import { METRICS } from "../compare/index.js";
import { opSecurity, opEconomy, opMap, opImpact, opSwarm, opAgents, opForecast } from "../ops-intel.js";
import { bundledRoot, fromMarketplace, marketplaceHelp, updater, type Updates } from "../updates/manager.js";
import { ENGINE_VERSION } from "../version.js";
import { opAutopilot } from "../autopilot/index.js";
import { opFeedback } from "../feedback.js";
import { focuses } from "../autopilot/plan.js";
import { opGate } from "../gate.js";
import { opStudio, STUDIO_ACTIONS } from "../studio/ops.js";
import { opPlay, AGENT_IDS, PLAY_ACTIONS, type PlayOptions } from "../play/ops.js";
import { PRESETS } from "../play/goal.js";
import { DEVICES, type Device } from "../experiments/playtest.js";
import { opRehearse, opRules, type RulesOptions } from "../rehearse.js";
import { opSenses } from "../senses/index.js";
import { opMetrics } from "../metrics.js";
import type { LevelRequest } from "../engine.js";
import type { Outcome } from "../types.js";

let launcher: Updates | undefined;
export function setUpdateManager(manager?: Updates) { launcher = manager; }

export interface JsonSchema {
  type: "object" | "string" | "number" | "boolean" | "array" | "integer";
  properties?: Record<string, JsonSchema>;
  required?: string[];
  additionalProperties?: boolean | JsonSchema;
  enum?: (string | number)[];
  items?: JsonSchema;
  description?: string;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
}

export interface ToolDef {
  name: string;
  title: string;
  description: string;
  inputSchema: JsonSchema;
  annotations: { readOnlyHint: boolean; destructiveHint: boolean; idempotentHint: boolean; openWorldHint: boolean };
  run: (root: string, args: Record<string, unknown>, signal?: AbortSignal) => Promise<OpResult>;
}

const obj = (properties: Record<string, JsonSchema> = {}, required: string[] = []): JsonSchema => ({ type: "object", properties, ...(required.length ? { required } : {}), additionalProperties: false });
const s = (description: string, extra: Partial<JsonSchema> = {}): JsonSchema => ({ type: "string", description, maxLength: 2000, ...extra });
const b = (description: string): JsonSchema => ({ type: "boolean", description });
const numMap = (description: string): JsonSchema => ({ type: "object", description, additionalProperties: { type: "number", minimum: 0 } });

// Writes stay inside .playermind/; none of these tools edits the user's game files.
const local = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

export const TOOLS: ToolDef[] = [
  {
    name: "playermind_init",
    title: "Initialise playermind",
    description: "Initialise the local workspace and scan Luau and Rojo.",
    inputSchema: obj(),
    annotations: local,
    run: (root) => opInit(root, true),
  },
  {
    name: "playermind_analyze",
    title: "Analyse project",
    description: "Review mechanics, economy, risks and unknowns. No code execution.",
    inputSchema: obj({ force: b("Rebuild index"), full: b("Expanded report") }),
    annotations: local,
    run: (root, a) => opAnalyze(root, { force: a.force === true, brief: a.full !== true }),
  },
  {
    name: "playermind_update_status",
    title: "Runtime and automatic updates",
    description: "Read local update status. Does not check online.",
    inputSchema: obj(), annotations: readOnly,
    run: async (root) => {
      const manager = launcher ?? await updater(root).catch(() => null);
      if (!manager) return { text: `Running ${ENGINE_VERSION}. Use updates status from the original installation to inspect the update channel.` };
      const { root: _path, ...status } = await manager.status();
      return { text: `Running ${ENGINE_VERSION}. Next launch ${status.version}. Automatic checks ${status.enabled ? "on" : "off"}. Offline mode ${status.offline ? "on" : "off"}. Latest known ${status.latest ?? "unknown"}. Last check ${status.checked ?? "never"}. ${status.failed ? "Last check failed." : ""} ${status.warnings.join(" ")}${fromMarketplace(bundledRoot) ? " " + marketplaceHelp : ""}`, data: status };
    },
  },
  {
    name: "playermind_query",
    title: "Look up mechanics",
    description: "Filter mechanics with file and line evidence.",
    inputSchema: obj({ kind: s("Mechanic kind"), text: s("Name or detail"), file: s("Relative path"),
      limit: { type: "integer", minimum: 1, maximum: 100 }, offset: { type: "integer", minimum: 0 }, full: b("Include IDs and methods") }),
    annotations: local,
    run: (root, a) => opQuery(root, { brief: a.full !== true, offset: a.offset as number | undefined, limit: a.limit as number | undefined, ...(a.kind ? { kind: String(a.kind) } : {}), ...(a.text ? { text: String(a.text) } : {}), ...(a.file ? { file: String(a.file) } : {}) }),
  },
  {
    name: "playermind_journeys",
    title: "List journeys",
    description: "Show recommended journeys, profiles, available levels and gaps.",
    inputSchema: obj({ full: b("Include steps and rationale") }),
    annotations: local,
    run: (root, a) => opJourneys(root, a.full !== true),
  },
  {
    name: "playermind_profiles",
    title: "List or save profiles",
    description: "List test profiles or save a custom profile.",
    inputSchema: obj({ add: { type: "object", description: "Profile to create or override (same id overrides a built-in)" } }),
    annotations: { ...local, idempotentHint: false },
    run: (root, a) => opProfiles(root, a.add),
  },
  {
    name: "playermind_experiment",
    title: "Run experiment",
    description: "Run offline or plan Studio (C). Ask before allow_exec. Record Studio observations separately.",
    inputSchema: obj(
      {
        journey_id: s("Journey id from playermind_journeys, e.g. J-first-upgrade", { maxLength: 128 }),
        profile_id: s("Profile id, e.g. first-time", { maxLength: 128 }),
        level: { type: "string", enum: ["auto", "A", "B", "C"], description: "auto = best offline level; C = live Studio protocol" },
        overrides: numMap("Economy parameter overrides for a what-if run: reward, start, passive, or an item path like Upgrades[1].Price"),
        allow_exec: b("Allow running the test commands from .playermind/config.json (creator approval required)"),
        fresh: b("Bypass reuse"), full: b("Show full offline details"),
        device: s("Live runs: simulated device, default desktop", { enum: [...DEVICES] }),
        players: { type: "integer", minimum: 1, maximum: 8, description: "Live runs: players in the session" },
      },
      ["journey_id", "profile_id"],
    ),
    annotations: { ...local, idempotentHint: false },
    run: (root, a, signal) =>
      opExperiment(root, {
        signal,
        journeyId: String(a.journey_id),
        profileId: String(a.profile_id),
        level: (a.level as LevelRequest) ?? "auto",
        overrides: (a.overrides as Record<string, number>) ?? {},
        allowExec: a.allow_exec === true,
        fresh: a.fresh === true, brief: a.full !== true,
        device: a.device as Device | undefined, players: a.players as number | undefined,
      }),
  },
  {
    name: "playermind_studio",
    title: "Open Studio project",
    description: "Find the open Roblox Studio place (detect), analyze its scripts from memory without exporting (analyze), return to the folder (folder) or record live facts for a run (observe). Read only.",
    inputSchema: obj({ action: s("Default detect", { enum: [...STUDIO_ACTIONS] }), studio: s("Place name, place ID or studio ID when several are open", { maxLength: 200 }), run_id: s("Live run for observe", { maxLength: 128 }) }),
    annotations: { ...local, idempotentHint: false },
    run: (root, a, signal) => opStudio(root, { action: a.action as string | undefined, studio: a.studio as string | undefined, runId: a.run_id as string | undefined, signal }),
  },
  {
    name: "playermind_play",
    title: "Gameplay agents in Studio",
    description: "Rule-based agents play a Studio playtest: list scenarios from code, run one, show its report, compare code versions. run only previews until the creator approves and confirm is sent. Input goes to the playtest only, scripts are never edited.",
    inputSchema: obj({
      action: s("Default scenarios", { enum: [...PLAY_ACTIONS] }),
      scenario: s("Scenario id to run", { maxLength: 40 }),
      goal: { type: "object", description: "Own goal instead of a scenario. See the play skill", properties: {
        preset: { type: "string", enum: [...PRESETS] }, title: s("Short title", { maxLength: 160 }), stat: s("leaderstat for earn or buy", { maxLength: 80 }), amount: { type: "number", minimum: 0 }, item: s("Tool or offer name", { maxLength: 80 }),
        targets: { type: "array", items: { type: "string", maxLength: 300 } }, remotes: { type: "array", items: { type: "string", maxLength: 300 } }, conditions: { type: "array", items: { type: "object" } }, onJoin: b("Joining is the action") }, additionalProperties: false },
      agent: s("Default from the scenario", { enum: [...AGENT_IDS] }),
      session: s("Session to report or run again", { maxLength: 128 }),
      studio: s("Place name or ID when several are open", { maxLength: 200 }),
      seed: s("Same seed, same choices", { maxLength: 40 }),
      repeat: { type: "integer", minimum: 1, maximum: 5 },
      max_actions: { type: "integer", minimum: 1, maximum: 200 },
      max_minutes: { type: "integer", minimum: 1, maximum: 30 },
      allow_published: b("Exploit Tester in a published place. Only on the creator's explicit request"),
      confirm: s("Code from the preview, only after the creator approved it", { maxLength: 40 }),
      before: s("compare: earlier code hash", { maxLength: 64 }), after: s("compare: later code hash", { maxLength: 64 }),
    }),
    annotations: { ...local, idempotentHint: false },
    run: (root, a, signal) => opPlay(root, { ...(a as Pick<PlayOptions, "action" | "scenario" | "goal" | "agent" | "session" | "studio" | "seed" | "repeat" | "confirm" | "before" | "after">),
      maxActions: a.max_actions as number | undefined, maxMinutes: a.max_minutes as number | undefined, allowPublished: a.allow_published === true, signal }),
  },
  {
    name: "playermind_rehearse",
    title: "Run the game without Studio",
    description: "Run the game's real Luau code in a simulated Roblox. A player joins, tries everything, dies, returns, meets a data store failure and cheats. Shows script errors, working exploits, lost saves and wrong prices with file and line. show actions lists what every button does, show changes what your edits altered. No Studio needed.",
    inputSchema: obj({ show: { type: "string", enum: ["problems", "actions", "changes"], description: "Default: problems" }, place: s("A .rbxl, .rbxlx or .project.json in the project. Default: found by itself"), fresh: b("Run again although nothing changed"), full: b("Every problem, also uncertain ones") }),
    annotations: local,
    run: (root, a, signal) => opRehearse(root, { fresh: a.fresh === true, full: a.full === true, ...(a.show ? { show: a.show as "problems" | "actions" | "changes" } : {}), ...(a.place ? { place: String(a.place) } : {}), ...(signal ? { signal } : {}) }),
  },
  {
    name: "playermind_rules",
    title: "The game's own rules",
    description: "Keep what the creator says the game must do, such as a price, and check it after every edit. add writes a rule, keep holds an action as it is now, list shows kept and broken ones.",
    inputSchema: obj({
      action: { type: "string", enum: ["list", "add", "keep", "remove"], description: "Default: list" },
      id: s("remove: the rule", { maxLength: 80 }), name: s("The rule in the creator's words", { maxLength: 200 }), target: s("Name or text of the button, prompt or request", { maxLength: 300 }),
      stat: s("Value it changes, e.g. Coins", { maxLength: 100 }), by: { type: "number", description: "Change of stat per use, e.g. -100" }, to: s("Value of stat afterwards, e.g. 0, true or Sword", { maxLength: 100 }),
      seconds: { type: "number", description: "How long it lasts" }, times: { type: "number", description: "Uses in a row until it stops" }, paid: b("Refused without enough money"),
    }),
    annotations: { ...local, idempotentHint: false },
    run: (root, a, signal) => {
      const { action, id, target, to, ...rest } = a;
      const value = to === undefined ? {} : { to: /^(?:true|false)$/.test(String(to)) ? to === "true" : String(to).trim() !== "" && Number.isFinite(Number(to)) ? Number(to) : to };
      return opRules(root, { ...(action ? { action: action as NonNullable<RulesOptions["action"]> } : {}), ...(id ? { id: String(id) } : {}), rule: { ...rest, ...value, ...(target !== undefined ? { action: target } : {}) }, ...(signal ? { signal } : {}) });
    },
  },
  {
    name: "playermind_record_observation",
    title: "Record live observation",
    description: "Record Studio evidence. Mark interpretations inferred.",
    inputSchema: obj(
      {
        run_id: s("Run id", { maxLength: 128 }),
        source: s("Tool or step that produced it, e.g. execute_luau probe, screen_capture, get_console_output", { maxLength: 120 }),
        summary: s("What was seen"),
        data: { type: "object", description: "Small structured payload (under 20 KB), e.g. parsed leaderstats" },
        status: { type: "string", enum: ["observed", "inferred"], description: "inferred = your interpretation, not directly shown by the tool" },
      },
      ["run_id", "source", "summary"],
    ),
    annotations: { ...local, idempotentHint: false },
    run: (root, a) =>
      opObserve(root, String(a.run_id), {
        source: String(a.source),
        summary: String(a.summary),
        ...(a.data ? { data: a.data as Record<string, unknown> } : {}),
        ...(a.status ? { status: a.status as "observed" | "inferred" } : {}),
      }),
  },
  {
    name: "playermind_finish_run",
    title: "Finish live run",
    description: "Finish a Studio run. A result needs direct observations.",
    inputSchema: obj(
      {
        run_id: s("Run id", { maxLength: 128 }),
        outcome: { type: "string", enum: ["pass", "fail", "inconclusive", "not-run"] },
        notes: s("Short notes: what blocked or surprised you"),
        metrics: numMap("Measured numbers, e.g. secondsToFirstReward"),
      },
      ["run_id", "outcome"],
    ),
    annotations: { ...local, idempotentHint: false },
    run: (root, a) => opFinish(root, String(a.run_id), a.outcome as Outcome, a.notes ? String(a.notes) : undefined, a.metrics as Record<string, number> | undefined),
  },
  {
    name: "playermind_compare",
    title: "Compare baseline and variant",
    description: "Compare two revisions, folders or economy variants.",
    inputSchema: obj(
      {
        metric: { type: "string", enum: [...METRICS] },
        expect: { type: "string", enum: ["increase", "decrease", "change", "no-change"] },
        baseline: s("Git revision, WORKTREE or dir:<path>. Default HEAD (or WORKTREE when only overrides are given)", { maxLength: 200 }),
        variant: s("Git revision, WORKTREE or dir:<path>. Default WORKTREE", { maxLength: 200 }),
        set: numMap("Economy overrides applied to the variant"),
        profiles: { type: "array", items: { type: "string", maxLength: 128 }, description: "Profile ids (default first-time, casual, progression)" },
        hypothesis: s("The hypothesis in words"),
      },
      ["metric", "expect"],
    ),
    annotations: { ...local, idempotentHint: false },
    run: (root, a) => {
      const metric = String(a.metric);
      if (!isMetric(metric)) throw new Error(`unknown metric ${metric}`);
      return opCompare(root, {
        metric,
        expect: a.expect as "increase",
        ...(a.baseline ? { baseline: String(a.baseline) } : {}),
        ...(a.variant ? { variant: String(a.variant) } : {}),
        ...(a.set ? { set: a.set as Record<string, number> } : {}),
        ...(Array.isArray(a.profiles) ? { profiles: a.profiles as string[] } : {}),
        ...(a.hypothesis ? { hypothesisText: String(a.hypothesis) } : {}),
      });
    },
  },
  {
    name: "playermind_friction",
    title: "Write friction map",
    description: "Save friction reports and the default release decision locally.",
    inputSchema: obj({ html: b("Also write the HTML report (default true)") }),
    annotations: { ...local, idempotentHint: false },
    run: (root, a) => opFriction(root, { html: a.html !== false }),
  },
  {
    name: "playermind_trust_tests",
    title: "Review, approve or revoke test commands",
    description: "Review or revoke test approvals. Only send a hash after showing exact commands and obtaining explicit approval.",
    inputSchema: obj({ revoke: b("Remove approval for this project"), hash: s("Approval hash returned by a previous call without hash", { maxLength: 64 }) }),
    annotations: { ...local, idempotentHint: true },
    run: (root, a) => opTrustTests(root, typeof a.hash === "string" ? a.hash : undefined, a.revoke === true),
  },
  {
    name: "playermind_autopilot",
    title: "playermind Autopilot",
    description: "Check a Roblox task before and after edits. After interface edits it looks at the running game by itself as one player, with a screenshot and a comparison to the last look. Then ranks next actions. Focus live for Studio tools, all for every tool.",
    inputSchema: obj({
      focus: s("Extra checks", { enum: [...focuses] }),
      mode: s("Detail budget", { enum: ["opus", "sonnet"] }),
      look: s("Look at the game: auto after interface edits and for ui or shop (default), always, never", { enum: ["auto", "always", "never"] }),
      profile: s("Player to look as, default casual", { maxLength: 128 }),
      expect: s("Control this player should notice", { maxLength: 60 }),
      press: { type: "array", items: { type: "string", maxLength: 120 }, description: "Button names to press in order to reach the screen, at most 4. Default: guessed from the edit" },
      allow_playtest: b("The creator said yes to short solo playtests in this published place"),
    }),
    annotations: { ...local, idempotentHint: false },
    run: (root, a, signal) => opAutopilot(root, { focus: a.focus as string | undefined, mode: a.mode as string | undefined, signal, setup: true, look: (a.look as "auto" | undefined) ?? "auto",
      profile: a.profile as string | undefined, expect: a.expect as string | undefined, press: a.press as string[] | undefined, allowPlaytest: a.allow_playtest === true }),
  },
  {
    name: "playermind_feedback",
    title: "Learn from the creator",
    description: "Record what the creator says about a finding: right, or wrong for this game. Wrong ones stay hidden while the cited code is unchanged. Without id it lists what was learned.",
    inputSchema: obj({ id: s("Finding id, F-… or V-…", { maxLength: 64 }), verdict: s("Only the creator's own judgment", { enum: ["right", "wrong", "clear"] }), note: s("Their reason, short", { maxLength: 300 }) }),
    annotations: { ...local, idempotentHint: false },
    run: (root, a) => opFeedback(root, a as { id?: string; verdict?: string; note?: string }),
  },
  {
    name: "playermind_matrix",
    title: "Journey matrix",
    description: "Preview journey/profile pairs offline alongside current test and Studio evidence. Runs no commands.",
    inputSchema: obj({ profiles: { type: "array", items: { type: "string", maxLength: 128 } },
      journeys: { type: "array", items: { type: "string", maxLength: 128 } }, report: b("Save offline HTML") }),
    annotations: { ...local, idempotentHint: false },
    run: (root, a, signal) => opMatrix(root, { profiles: a.profiles as string[] | undefined,
      journeys: a.journeys as string[] | undefined, report: a.report === true, signal }),
  },
  {
    name: "playermind_gate",
    title: "Local release readiness",
    description: "Check release conditions without executing tests or publishing.",
    inputSchema: obj({ severity: s("Minimum blocking severity, default high", { enum: ["critical", "high", "medium", "low"] }),
      require_critical: b("Require current Studio passes for security and persistence journeys"), require_tests: b("Require a current pass for each configured command"), require_live: b("Studio pass per journey"), require_all_profiles: b("Studio pass for each recommended pair") }),
    annotations: local,
    run: (root, a) => opGate(root, { severity: a.severity as string | undefined, requireTests: a.require_tests === true, requireCritical: a.require_critical === true, requireLive: a.require_live === true, requireAllProfiles: a.require_all_profiles === true }),
  },
  {
    name: "playermind_verify",
    title: "Verify after a change",
    description: "Recheck findings and replay stale offline runs. Ask before allow_exec.",
    inputSchema: obj({ allow_exec: b("Allow running configured test commands") }),
    annotations: { ...local, idempotentHint: false },
    run: (root, a, signal) => opVerify(root, { signal, allowExec: a.allow_exec === true }),
  },
  {
    name: "playermind_memory",
    title: "Experiment memory",
    description: "Show current and stale experiment facts.",
    inputSchema: obj(),
    annotations: readOnly,
    run: (root) => opMemory(root),
  },
  {
    name: "playermind_status",
    title: "Status",
    description: "Summarise the project, results and pending runs.",
    inputSchema: obj(),
    annotations: readOnly,
    run: (root) => opStatus(root),
  },
  {
    name: "playermind_doctor",
    title: "Doctor",
    description: "Check setup, profiles and workspace safety.",
    inputSchema: obj(),
    annotations: readOnly,
    run: (root) => opDoctor(root),
  },
  {
    name: "playermind_security",
    title: "Security report",
    description: "Review game integrity findings and their evidence.",
    inputSchema: obj(),
    annotations: local,
    run: (root) => opSecurity(root),
  },
  {
    name: "playermind_economy",
    title: "Economy intelligence",
    description: "Model progression, payback, products and drop odds.",
    inputSchema: obj(),
    annotations: local,
    run: (root) => opEconomy(root),
  },
  {
    name: "playermind_forecast",
    title: "Session forecast",
    description: "Model session milestones with seeded, paired samples.",
    inputSchema: obj({
      profile: s("Profile id, default first-time"),
      trials: { type: "integer", minimum: 1, maximum: 10000, description: "Simulated sessions, default 1000" },
      seed: { type: "integer", minimum: 0, maximum: 4294967295, description: "Reproducible sample seed, default 42" },
      spread: { type: "integer", minimum: 0, maximum: 100, description: "Uniform pace variation in percent, default 20" },
      overrides: numMap("Optional variant prices, start, reward or passive income"),
    }),
    annotations: local,
    run: (root, a) => opForecast(root, {
      profile: a.profile as string | undefined, trials: a.trials as number | undefined, seed: a.seed as number | undefined,
      spread: a.spread as number | undefined, set: a.overrides as Record<string, number> | undefined,
    }),
  },
  {
    name: "playermind_senses",
    title: "Player senses",
    description: "See and hear a running playtest (look), or inspect PNG, JPEG, PCM WAV and Client JSON from .playermind/imports.",
    inputSchema: obj({
      look: b("Read the open Studio playtest: screen, buttons that can't be pressed, contrast, sound"),
      studio: s("Place name, place ID or studio_id for look", { maxLength: 200 }),
      expect: s("Control name a player should notice first, with look or client", { maxLength: 60 }),
      client: s("Client JSON filename of the same moment as an image file", { maxLength: 106 }),
      against: s("Music WAV that plays under the cue in file", { maxLength: 106 }),
      volume: { type: "number", minimum: 0, maximum: 10, description: "Roblox Volume of file" },
      against_volume: { type: "number", minimum: 0, maximum: 10, description: "Roblox Volume of against" },
      loop: b("Check the loop seam of a WAV"),
      probe: b("Return read-only Client Luau"),
      snapshot: { type: "object", description: "Probe result" },
      after: { type: "object", description: "Second probe result" },
      file: s("Input filename", { maxLength: 106 }),
      compare: s("Second filename", { maxLength: 106 }),
      mode: s("Detail budget", { enum: ["opus", "sonnet"] }),
      region: s("Image crop x,y,width,height", { maxLength: 19 }),
      include_image: b("Return approved image previews to Claude"),
      report: b("Save offline HTML"),
    }),
    annotations: { ...local, idempotentHint: false },
    run: (root, a, signal) => opSenses(root, { ...a, signal }),
  },
  {
    name: "playermind_metrics",
    title: "Cohort metrics",
    description: "Compare aggregate CSVs in .playermind/imports. Optional HTML.",
    inputSchema: obj({ file: s("Plain CSV filename in .playermind/imports", { maxLength: 105 }),
      compare: s("Second aggregate export to compare against the first", { maxLength: 105 }), report: b("Write a local HTML report of aggregate results") }, ["file"]),
    annotations: { ...local, idempotentHint: false },
    run: (root, a) => opMetrics(root, String(a.file), { compare: a.compare as string | undefined, report: a.report === true }),
  },
  {
    name: "playermind_map",
    title: "System map",
    description: "Map game systems, events and dependencies.",
    inputSchema: obj({ file: s("Project-relative file path to inspect"), remote: s("Only remotes whose name contains this") }),
    annotations: local,
    run: (root, a) => opMap(root, { ...(typeof a.file === "string" ? { file: a.file } : {}), ...(typeof a.remote === "string" ? { remote: a.remote } : {}) }),
  },
  {
    name: "playermind_impact",
    title: "Update impact",
    description: "Find affected systems and retests between revisions.",
    inputSchema: obj({ base: s("Baseline: a git revision (default HEAD)"), head: s("Version to judge: WORKTREE (default) or a git revision") }),
    annotations: local,
    run: (root, a) => opImpact(root, { ...(typeof a.base === "string" ? { base: a.base } : {}), ...(typeof a.head === "string" ? { head: a.head } : {}) }),
  },
  {
    name: "playermind_swarm",
    title: "Player swarm",
    description: "Review findings from six player perspectives.",
    inputSchema: obj(),
    annotations: local,
    run: (root) => opSwarm(root),
  },
  {
    name: "playermind_agents",
    title: "Player agents (model)",
    description: "Simulate six rule-based agents with decision logs.",
    inputSchema: obj({ decisions: { type: "integer", minimum: 0, description: "How many decisions to show per agent (default 6; all are in the data)" } }),
    annotations: local,
    run: (root, a) => opAgents(root, typeof a.decisions === "number" ? { decisions: Math.min(40, Math.floor(a.decisions)) } : {}),
  },
  {
    name: "playermind_history",
    title: "Scan history",
    description: "List, compare or clear local scan snapshots.",
    inputSchema: obj({ from: s("Scan id or position", { maxLength: 64 }), to: s("Scan id or position", { maxLength: 64 }), clear: b("Delete every stored scan") }),
    annotations: { ...local, idempotentHint: false, destructiveHint: true },
    run: (root, a) => opHistory(root, { ...(typeof a.from === "string" ? { from: a.from } : {}), ...(typeof a.to === "string" ? { to: a.to } : {}), clear: a.clear === true }),
  },
];

export function validate(schema: JsonSchema, value: unknown, at = "arguments"): string[] {
  const errs: string[] = [];
  switch (schema.type) {
    case "object": {
      if (value === null || typeof value !== "object" || Array.isArray(value)) return [`${at} must be an object`];
      const v = value as Record<string, unknown>;
      for (const r of schema.required ?? []) if (!Object.prototype.hasOwnProperty.call(v, r) || v[r] === undefined) errs.push(`${at}.${r} is required`);
      for (const [k, val] of Object.entries(v)) {
        const ps = schema.properties && Object.prototype.hasOwnProperty.call(schema.properties, k) ? schema.properties[k] : undefined;
        if (ps) errs.push(...validate(ps, val, `${at}.${k}`));
        else if (schema.additionalProperties === false) errs.push(`${at}.${k} is not allowed`);
        else if (schema.additionalProperties && typeof schema.additionalProperties === "object") errs.push(...validate(schema.additionalProperties, val, `${at}.${k}`));
      }
      break;
    }
    case "string":
      if (typeof value !== "string") errs.push(`${at} must be a string`);
      else {
        if (schema.maxLength && value.length > schema.maxLength) errs.push(`${at} is too long`);
        if (schema.enum && !schema.enum.includes(value)) errs.push(`${at} must be one of ${schema.enum.join(", ")}`);
      }
      break;
    case "number":
    case "integer":
      if (typeof value !== "number" || !Number.isFinite(value)) errs.push(`${at} must be a number`);
      else if (schema.type === "integer" && !Number.isSafeInteger(value)) errs.push(`${at} must be an integer`);
      else if (schema.maximum !== undefined && value > schema.maximum) errs.push(`${at} must be <= ${schema.maximum}`);
      else if (schema.minimum !== undefined && value < schema.minimum) errs.push(`${at} must be >= ${schema.minimum}`);
      break;
    case "boolean":
      if (typeof value !== "boolean") errs.push(`${at} must be a boolean`);
      break;
    case "array":
      if (!Array.isArray(value)) errs.push(`${at} must be an array`);
      else if (schema.items) value.forEach((x, i) => errs.push(...validate(schema.items!, x, `${at}[${i}]`)));
      break;
  }
  return errs;
}
