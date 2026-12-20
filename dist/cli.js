#!/usr/bin/env node
// PlayerMind command line. Every command works offline.
import { stripControl } from "./util/redact.js";
import * as path from "node:path";
import { promises as fs } from "node:fs";
import { opInit, opHistory, opAnalyze, opQuery, opJourneys, opProfiles, opExperiment, opObserve, opFinish, opCompare, opFriction, opVerify, opTrustTests, opMemory, opStatus, opDoctor, parseOverrides, isMetric, } from "./ops.js";
import { opSecurity, opEconomy, opMap, opImpact, opSwarm, opAgents, opForecast } from "./ops-intel.js";
import { opMetrics } from "./metrics.js";
import { ENGINE_VERSION } from "./version.js";
const HELP = `PlayerMind ${ENGINE_VERSION}: experiment lab for Roblox games (offline, local-first)

Usage: playermind <command> [options]   (run inside your Roblox project, or pass --root <dir>)

  init                          create .playermind/ and index the project
  analyze [--force]             detect mechanics, game type, economy, findings
  query [--kind K] [--text T] [--file F]   look up specific mechanics (small output)
  journeys                      list evidence-grounded journeys
  profiles [--add file.json]    list profiles or add/override one
  experiment <journey> <profile> [--level auto|A|B|C] [--set key=value]... [--allow-exec] [--fresh]
  observe <run> --source S --summary TEXT [--data JSON]   record a live observation
  finish <run> <pass|fail|inconclusive|not-run> [--notes TEXT]
  compare --metric M --expect increase|decrease|change|no-change
          [--baseline REV|WORKTREE|dir:PATH] [--variant REV|WORKTREE|dir:PATH]
          [--set key=value]... [--profiles a,b] [--hypothesis TEXT]
  friction [--no-html]          write the friction map (.md + .html) to .playermind/reports
  verify [--allow-exec]         recheck findings and rerun stale experiments
  trust-tests [HASH]            show the configured test commands; approve them with their HASH
  security                      security report: confirmed in code / possible / reproduced live
  economy                       payback, useless upgrades, buying strategies, loops, drop odds, free-to-play
  forecast [--profile ID] [--trials N] [--seed N] [--spread PERCENT] [--set key=value]...
  metrics FILE.csv              aggregate retention, sessions and journey funnel from .playermind/imports
  map [--file F] [--remote R]   system map: remotes and what they reach, module hubs, saved data
  impact [--base REV] [--head REV|WORKTREE]   what an update changes (files, systems, findings, economy)
  swarm                         six player agents read the same evidence with different goals
  agents [--decisions N]        six rule-based player agents play through the economy model (model only)
  history [--from ID] [--to ID] [--clear]   earlier scans and what changed between them
  memory                        still-valid facts from earlier experiments
  status                        project, index and experiment status
  doctor                        diagnose setup
Global: --root DIR  --json`;
const BOOL = new Set(["force", "allow-exec", "fresh", "json", "no-html", "help", "clear"]);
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
        switch (cmd) {
            case "init":
                res = await opInit(root);
                break;
            case "analyze":
                res = await opAnalyze(root, { force: !!args.flags.force });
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
                res = await opQuery(root, q);
                break;
            }
            case "journeys":
                res = await opJourneys(root);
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
                res = await opExperiment(root, { journeyId, profileId, level, overrides: parseOverrides(args.multi.set ?? []), allowExec: !!args.flags["allow-exec"], fresh: !!args.flags.fresh });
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
            case "trust-tests":
                res = await opTrustTests(root, rest[0]);
                break;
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
            case "metrics": {
                if (rest.length !== 1)
                    throw new Error("usage: metrics FILE.csv");
                res = await opMetrics(root, rest[0]);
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
    return 0;
}
const invokedDirectly = (() => {
    try {
        const self = new URL(import.meta.url).pathname;
        const arg = process.argv[1] ? path.resolve(process.argv[1]) : "";
        return arg !== "" && (decodeURIComponent(self).endsWith(arg.replace(/\\/g, "/")) || path.basename(arg) === "cli.js");
    }
    catch {
        return false;
    }
})();
if (invokedDirectly) {
    main(process.argv.slice(2)).then((code) => {
        process.exitCode = code;
    });
}
