#!/usr/bin/env node
// Project commands work offline. The stable channel is an optional user setting.
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { opMatrix } from "./matrix.js";
import { launch, updateCommand } from "./updates/manager.js";
import { stripControl } from "./util/redact.js";
import * as path from "node:path";
import { promises as fs } from "node:fs";
import { opInit, opHistory, opAnalyze, opQuery, opJourneys, opProfiles, opExperiment, opObserve, opFinish, opCompare, opFriction, opVerify, opTrustTests, opMemory, opStatus, opDoctor, parseOverrides, isMetric, } from "./ops.js";
import { opSecurity, opEconomy, opMap, opImpact, opSwarm, opAgents, opForecast } from "./ops-intel.js";
import { opFeedback } from "./feedback.js";
import { opAutopilot } from "./autopilot/index.js";
import { opGate } from "./gate.js";
import { opStudio, STUDIO_ACTIONS } from "./studio/ops.js";
import { opPlay, PLAY_ACTIONS } from "./play/ops.js";
import { opRehearse, opRules } from "./rehearse.js";
import { session } from "./studio/project.js";
import { DEVICES } from "./experiments/playtest.js";
import { opSenses } from "./senses/index.js";
import { opMetrics } from "./metrics.js";
import { ENGINE_VERSION } from "./version.js";
const HELP = `playermind ${ENGINE_VERSION}: experiment lab for Roblox games (offline, local-first)

Usage: playermind <command> [options]   (run inside your Roblox project, or pass --root <dir>)

  updates [status|enable|disable|check|apply|rollback|path]  manage this installation
  autopilot [--focus AREA] [--mode opus|sonnet]   check changes, choose retests and flag regressions
          [--look] [--profile ID] [--expect CONTROL] [--press A,B] [--allow-playtest]   also look at the running game as one player
  feedback [ID right|wrong|clear] [--note TEXT]   judge a finding, or list what was learned
  matrix [--profiles IDs] [--journeys IDs] [--report]   preview offline journey/profile pairs (comma-separated IDs)
  init                          create .playermind/ and index the project
  analyze [--force] [--brief]             detect mechanics, game type, economy, findings
  query [--kind K] [--text T] [--file F] [--limit N] [--offset N] [--brief]   look up specific mechanics (small output)
  journeys                      list evidence-grounded journeys
  profiles [--add file.json]    list profiles or add/override one
  experiment <journey> <profile> [--level auto|A|B|C] [--set key=value]... [--allow-exec] [--fresh]
          [--device desktop|phone|tablet|gamepad] [--players 1..8]   setup of a level C run
  studio [detect|analyze|observe RUN] [--studio NAME|ID]   find the open place, analyse it from memory, record live facts
  rules [list | keep ACTION | remove ID]   the creator's own rules and whether the last run kept them (exit 3 on a broken one)
  rehearse [actions | changes] [--place FILE] [--full] [--fresh]   run the game's real code without Studio: errors, exploits, lost saves (exit 3 on a certain high problem)
  play [scenarios|run|report|list|compare|clear]   agents that play a Studio playtest
          run SCENARIO | --goal FILE.json | --session ID  [--agent A] [--seed S] [--repeat 1..5] [--max-actions N] [--max-minutes N]
          [--studio NAME|ID] [--allow-published] [--confirm CODE]   without --confirm it only shows what would happen
          report [ID] · compare [--before CODE] [--after CODE]
  observe <run> --source S --summary TEXT [--data JSON]   record a live observation
  finish <run> <pass|fail|inconclusive|not-run> [--notes TEXT]
  compare --metric M --expect increase|decrease|change|no-change
          [--baseline REV|WORKTREE|dir:PATH] [--variant REV|WORKTREE|dir:PATH]
          [--set key=value]... [--profiles a,b] [--hypothesis TEXT]
  friction [--no-html]          write the friction map (.md + .html) to .playermind/reports
  gate [--severity high] [--require-tests] [--require-critical] [--require-live|--require-all-profiles]   local readiness check (exit 3 on HOLD)
  verify [--allow-exec]         recheck findings and rerun stale experiments
  trust-tests [HASH|--revoke]            show the configured test commands; approve them with their HASH
  security                      security report: confirmed in code / possible / reproduced live
  economy                       payback, useless upgrades, buying strategies, loops, drop odds, free-to-play
  forecast [--profile ID] [--trials N] [--seed N] [--spread PERCENT] [--set key=value]...
  senses look [--studio NAME|ID] [--expect CONTROL] [--report]   see and hear the open Studio playtest
  senses probe | FILE [--compare FILE] [--mode opus|sonnet] [--region x,y,w,h] [--report]   inspect client JSON, PNG, JPEG or WAV
  senses IMAGE --client HUD.json [--expect CONTROL]   measure controls in the pixels
  senses CUE.wav [--against MUSIC.wav] [--volume N] [--against-volume N] [--loop]   check a cue under music and a loop seam
  metrics FILE.csv [--compare OTHER.csv] [--report]   compare aggregates and save an offline HTML report
  map [--file F] [--remote R]   system map: remotes and what they reach, module hubs, saved data
  impact [--base REV] [--head REV|WORKTREE]   what an update changes (files, systems, findings, economy)
  swarm                         six player agents read the same evidence with different goals
  agents [--decisions N]        six rule-based player agents play through the economy model (model only)
  history [--from ID] [--to ID] [--clear]   earlier scans and what changed between them
  memory                        still-valid facts from earlier experiments
  status                        project, index and experiment status
  doctor                        diagnose setup
Global: --root DIR  --json  --source folder|studio (where scripts are read from)`;
const BOOL = new Set(["brief", "full", "report", "revoke", "require-tests", "require-critical", "require-live", "require-all-profiles", "force", "allow-exec", "fresh", "json", "no-html", "help", "clear", "allow-published", "loop", "look", "allow-playtest"]);
export function parseArgs(argv) {
    const a = { _: [], flags: Object.create(null), multi: Object.create(null) };
    for (let i = 0; i < argv.length; i++) {
        const t = argv[i];
        if (t.startsWith("--")) {
            const eq = t.indexOf("=");
            const key = eq > 0 ? t.slice(2, eq) : t.slice(2);
            if (BOOL.has(key)) {
                const literal = eq > 0 ? t.slice(eq + 1) : "true";
                if (literal !== "true" && literal !== "false")
                    throw new Error(`--${key} expects true or false`);
                a.flags[key] = literal === "true";
                continue;
            }
            const val = eq > 0 ? t.slice(eq + 1) : argv[++i];
            if (val === undefined || (eq < 0 && val.startsWith("--")))
                throw new Error(`--${key} needs a value`);
            a.flags[key] = val;
            (a.multi[key] ??= []).push(val);
        }
        else
            a._.push(t);
    }
    return a;
}
function str(a, k) {
    const v = a.flags[k];
    return typeof v === "string" ? v : undefined;
}
export async function main(argv) {
    let args;
    try {
        args = parseArgs(argv);
    }
    catch (e) {
        process.stderr.write(`${stripControl(e.message)}\n`);
        return 2;
    }
    const [cmd, ...rest] = args._;
    if (!cmd || args.flags.help || cmd === "help") {
        process.stdout.write(HELP + "\n");
        return 0;
    }
    const root = path.resolve(str(args, "root") ?? process.cwd());
    let res;
    try {
        const source = str(args, "source");
        if (source !== undefined && cmd !== "observe") {
            if (source !== "folder" && source !== "studio")
                throw new Error("--source must be folder or studio");
            session(root).source = source;
            delete args.flags.source;
        }
        switch (cmd) {
            case "studio": {
                const [action = "detect", runId] = rest;
                if (!STUDIO_ACTIONS.some((a) => a === action) || action === "folder" || rest.length > 2 || (runId !== undefined) !== (action === "observe") || Object.keys(args.flags).some((k) => !["root", "json", "studio"].includes(k))) {
                    throw new Error("Use studio [detect|analyze|observe RUN] [--studio NAME|ID] [--json].");
                }
                res = await opStudio(root, { action, studio: str(args, "studio"), runId });
                break;
            }
            case "rehearse": {
                const [show] = rest;
                if (rest.length > 1 || show !== undefined && show !== "actions" && show !== "changes" || Object.keys(args.flags).some((k) => !["root", "json", "place", "full", "fresh"].includes(k)))
                    throw new Error("Use rehearse [actions | changes] [--place FILE] [--full] [--fresh] [--json].");
                const place = str(args, "place");
                res = await opRehearse(root, { ...(show ? { show } : {}), full: !!args.flags.full, fresh: !!args.flags.fresh, ...(place ? { place } : {}) });
                break;
            }
            case "rules": {
                const [action = "list", what] = rest;
                if (!["list", "keep", "remove"].includes(action) || (action === "list" ? rest.length > 1 : rest.length !== 2) || Object.keys(args.flags).some((k) => !["root", "json"].includes(k)))
                    throw new Error("Use rules [list | keep ACTION | remove ID] [--json].");
                res = await opRules(root, { action: action, ...(action === "remove" ? { id: what } : {}), ...(action === "keep" ? { rule: { action: what } } : {}) });
                break;
            }
            case "play": {
                const [action = "scenarios", id] = rest;
                const allowed = action === "run" ? ["goal", "session", "agent", "seed", "repeat", "max-actions", "max-minutes", "studio", "allow-published", "confirm"] : action === "compare" ? ["before", "after"] : [];
                if (!PLAY_ACTIONS.some((a) => a === action) || rest.length > (action === "run" || action === "report" ? 2 : 1) || Object.keys(args.flags).some((k) => !["root", "json", ...allowed].includes(k)))
                    throw new Error("Use play [scenarios|run|report|list|compare|clear]. See --help.");
                const count = (name) => {
                    const v = str(args, name);
                    if (v !== undefined && !/^\d{1,3}$/.test(v))
                        throw new Error(`--${name} expects a whole number`);
                    return v === undefined ? undefined : Number(v);
                };
                const goal = str(args, "goal");
                // Ctrl+C ends the session properly, so that the playtest stops too.
                const stop = new AbortController();
                const interrupt = () => stop.abort();
                process.once("SIGINT", interrupt);
                try {
                    res = await opPlay(root, { action, ...(action === "run" ? { scenario: id } : {}), session: action === "report" ? id : str(args, "session"), ...(goal ? { goal: JSON.parse(await fs.readFile(path.resolve(goal), "utf8")) } : {}),
                        agent: str(args, "agent"), seed: str(args, "seed"), studio: str(args, "studio"), confirm: str(args, "confirm"), before: str(args, "before"), after: str(args, "after"),
                        repeat: count("repeat"), maxActions: count("max-actions"), maxMinutes: count("max-minutes"), allowPublished: !!args.flags["allow-published"], signal: stop.signal });
                }
                finally {
                    process.off("SIGINT", interrupt);
                }
                break;
            }
            case "updates": {
                if (rest.length > 1 || Object.keys(args.flags).some((k) => !["root", "json"].includes(k)))
                    throw new Error("Use updates <action> [--json].");
                res = await updateCommand(root, rest[0] ?? "status");
                break;
            }
            case "init":
                res = await opInit(root, !!args.flags.brief);
                break;
            case "analyze":
                res = await opAnalyze(root, { force: !!args.flags.force, brief: !!args.flags.brief });
                break;
            case "query": {
                const q = {};
                const k = str(args, "kind"), t = str(args, "text"), f = str(args, "file");
                if (k)
                    q.kind = k;
                if (t)
                    q.text = t;
                if (f)
                    q.file = f;
                const value = (name) => {
                    const s = str(args, name);
                    if (s !== undefined && !/^\d+$/.test(s))
                        throw new Error(`--${name} expects a whole number`);
                    return s === undefined ? undefined : Number(s);
                };
                res = await opQuery(root, { ...q, limit: value("limit"), offset: value("offset"), brief: !!args.flags.brief });
                break;
            }
            case "journeys":
                res = await opJourneys(root, !!args.flags.brief);
                break;
            case "profiles": {
                const add = str(args, "add");
                res = await opProfiles(root, add ? JSON.parse(await fs.readFile(path.resolve(add), "utf8")) : undefined);
                break;
            }
            case "experiment": {
                const [journeyId, profileId] = rest;
                if (!journeyId || !profileId)
                    throw new Error("usage: experiment <journey> <profile>");
                const level = (str(args, "level") ?? "auto");
                if (!["auto", "A", "B", "C"].includes(level))
                    throw new Error("--level must be auto, A, B or C");
                const device = str(args, "device"), players = str(args, "players");
                if (device !== undefined && !DEVICES.some((d) => d === device))
                    throw new Error(`--device must be ${DEVICES.join(", ")}`);
                if (players !== undefined && !/^[1-8]$/.test(players))
                    throw new Error("--players must be 1 to 8");
                if ((device || players) && level !== "C")
                    throw new Error("--device and --players set up a live run. Add --level C.");
                res = await opExperiment(root, { device: device, players: players === undefined ? undefined : Number(players), journeyId, profileId, level, overrides: parseOverrides(args.multi.set ?? []), allowExec: !!args.flags["allow-exec"], fresh: !!args.flags.fresh });
                break;
            }
            case "observe": {
                const [runId] = rest;
                const source = str(args, "source"), summary = str(args, "summary");
                if (!runId || !source || !summary)
                    throw new Error("usage: observe <run> --source S --summary TEXT [--data JSON]");
                const data = str(args, "data");
                res = await opObserve(root, runId, { source, summary, ...(data ? { data: JSON.parse(data) } : {}) });
                break;
            }
            case "finish": {
                const [runId, outcome] = rest;
                if (!runId || !outcome)
                    throw new Error("usage: finish <run> <pass|fail|inconclusive|not-run>");
                res = await opFinish(root, runId, outcome, str(args, "notes"));
                break;
            }
            case "compare": {
                const metric = str(args, "metric") ?? "secondsToFirstItem";
                const expect = str(args, "expect") ?? "change";
                if (!isMetric(metric))
                    throw new Error(`unknown --metric ${metric}`);
                if (!["increase", "decrease", "change", "no-change"].includes(expect))
                    throw new Error("--expect must be increase|decrease|change|no-change");
                const set = parseOverrides(args.multi.set ?? []);
                res = await opCompare(root, {
                    metric,
                    expect: expect,
                    ...(str(args, "baseline") ? { baseline: str(args, "baseline") } : {}),
                    ...(str(args, "variant") ? { variant: str(args, "variant") } : {}),
                    ...(Object.keys(set).length ? { set } : {}),
                    ...(str(args, "profiles") ? { profiles: str(args, "profiles").split(",").map((s) => s.trim()).filter(Boolean) } : {}),
                    ...(str(args, "hypothesis") ? { hypothesisText: str(args, "hypothesis") } : {}),
                });
                break;
            }
            case "friction":
                res = await opFriction(root, { html: !args.flags["no-html"] });
                break;
            case "trust-tests": {
                if (rest.length > 1 || Object.keys(args.flags).some((k) => !["root", "json", "revoke"].includes(k)))
                    throw new Error("Use trust-tests [HASH|--revoke].");
                res = await opTrustTests(root, rest[0], args.flags.revoke === true);
                break;
            }
            case "autopilot": {
                if (rest.length || Object.keys(args.flags).some(k => !["root", "json", "focus", "mode", "look", "profile", "expect", "press", "allow-playtest"].includes(k))) {
                    throw new Error("Use autopilot [--focus AREA] [--mode opus|sonnet] [--look] [--profile ID] [--expect CONTROL] [--press A,B] [--allow-playtest] [--json].");
                }
                res = await opAutopilot(root, { focus: str(args, "focus"), mode: str(args, "mode"), look: args.flags.look ? "always" : "never", profile: str(args, "profile"), expect: str(args, "expect"),
                    press: str(args, "press")?.split(",").map((x) => x.trim()).filter(Boolean), allowPlaytest: !!args.flags["allow-playtest"] });
                break;
            }
            case "feedback": {
                if (![0, 2].includes(rest.length) || Object.keys(args.flags).some((k) => !["root", "json", "note"].includes(k)))
                    throw new Error("Use feedback [ID right|wrong|clear] [--note TEXT].");
                res = await opFeedback(root, { id: rest[0], verdict: rest[1], note: str(args, "note") });
                break;
            }
            case "matrix": {
                if (rest.length || Object.keys(args.flags).some((k) => !["root", "json", "profiles", "journeys", "report"].includes(k))) {
                    throw new Error("Use matrix [--profiles IDs] [--journeys IDs] [--report].");
                }
                const ids = (key) => str(args, key)?.split(",").map((id) => id.trim());
                res = await opMatrix(root, { profiles: ids("profiles"), journeys: ids("journeys"), report: !!args.flags.report });
                break;
            }
            case "gate": {
                if (rest.length || Object.keys(args.flags).some((k) => !["root", "json", "require-tests", "require-critical", "require-live", "require-all-profiles", "severity"].includes(k))) {
                    throw new Error("Use gate [--severity critical|high|medium|low] [--require-tests] [--require-critical] [--require-live].");
                }
                res = await opGate(root, { severity: str(args, "severity"), requireTests: !!args.flags["require-tests"], requireCritical: !!args.flags["require-critical"], requireLive: !!args.flags["require-live"], requireAllProfiles: !!args.flags["require-all-profiles"] });
                break;
            }
            case "verify":
                res = await opVerify(root, { allowExec: !!args.flags["allow-exec"] });
                break;
            case "security":
                res = await opSecurity(root);
                break;
            case "economy":
                res = await opEconomy(root);
                break;
            case "forecast": {
                const numeric = (key) => {
                    const value = str(args, key);
                    if (value === undefined)
                        return undefined;
                    if (!value.trim())
                        throw new Error(`--${key} needs a number`);
                    return Number(value);
                };
                res = await opForecast(root, {
                    profile: str(args, "profile"), trials: numeric("trials"), spread: numeric("spread"), seed: numeric("seed"),
                    set: parseOverrides(args.multi.set ?? []),
                });
                break;
            }
            case "senses": {
                if (rest.length !== 1 || Object.keys(args.flags).some((k) => !["root", "json", "compare", "mode", "region", "report", "studio", "expect", "client", "against", "volume", "against-volume", "loop"].includes(k))) {
                    throw new Error("Use senses look, senses probe or senses FILE. See --help.");
                }
                const volume = (key) => str(args, key) === undefined ? undefined : Number(str(args, key));
                res = await opSenses(root, { ...(rest[0] === "probe" ? { probe: true } : rest[0] === "look" ? { look: true } : { file: rest[0] }),
                    studio: str(args, "studio"), expect: str(args, "expect"), client: str(args, "client"), against: str(args, "against"),
                    volume: volume("volume"), against_volume: volume("against-volume"), loop: args.flags.loop === true,
                    compare: str(args, "compare"), mode: str(args, "mode"), region: str(args, "region"), report: args.flags.report === true });
                break;
            }
            case "metrics": {
                if (rest.length !== 1 || Object.keys(args.flags).some((k) => !["root", "json", "compare", "report"].includes(k)))
                    throw new Error("usage: metrics FILE.csv [--compare OTHER.csv] [--report]");
                res = await opMetrics(root, rest[0], { compare: str(args, "compare"), report: args.flags.report === true });
                break;
            }
            case "map": {
                const f = str(args, "file"), r = str(args, "remote");
                res = await opMap(root, { ...(f ? { file: f } : {}), ...(r ? { remote: r } : {}) });
                break;
            }
            case "impact": {
                const b = str(args, "base"), h = str(args, "head");
                res = await opImpact(root, { ...(b ? { base: b } : {}), ...(h ? { head: h } : {}) });
                break;
            }
            case "swarm":
                res = await opSwarm(root);
                break;
            case "agents": {
                const n = str(args, "decisions");
                res = await opAgents(root, n !== undefined && /^\d+$/.test(n) ? { decisions: Math.min(40, Number(n)) } : {});
                break;
            }
            case "history": {
                const f = str(args, "from"), t = str(args, "to");
                res = await opHistory(root, { ...(f ? { from: f } : {}), ...(t ? { to: t } : {}), clear: !!args.flags.clear });
                break;
            }
            case "memory":
                res = await opMemory(root);
                break;
            case "status":
                res = await opStatus(root);
                break;
            case "doctor":
                res = await opDoctor(root);
                break;
            default:
                process.stderr.write(`unknown command: ${stripControl(cmd)}\n\n${HELP}\n`);
                return 2;
        }
    }
    catch (e) {
        process.stderr.write(`playermind: ${stripControl(e.message)}\n`);
        return 1;
    }
    process.stdout.write((args.flags.json ? JSON.stringify(res.data ?? null, null, 2) : stripControl(res.text)) + "\n");
    if (cmd === "rules")
        return res.data.rules.some((r) => r.status === "broken") ? 3 : 0;
    if (cmd === "rehearse")
        return res.data.problems.some((p) => p.certainty === "sure" && (p.severity === "critical" || p.severity === "high")) ? 3 : 0;
    return cmd === "gate" && res.data.decision === "HOLD" ? 3 : 0;
}
async function start(argv) {
    let args;
    try {
        args = parseArgs(argv);
    }
    catch {
        return main(argv);
    }
    if (args._[0] === "updates" || args.flags.help || args._[0] === "help" || !args._.length)
        return main(argv);
    const root = path.resolve(str(args, "root") ?? process.cwd());
    const { runtime } = await launch(root, "cli", false);
    return (runtime?.main ?? main)(argv);
}
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
    start(process.argv.slice(2)).then((code) => { process.exitCode = code; });
}
