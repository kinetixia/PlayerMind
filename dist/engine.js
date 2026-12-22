// The PlayerMind engine: one façade used by the CLI and the MCP server.
import { setTimeout as wait } from "node:timers/promises";
import * as os from "node:os";
import { applyFeedback, readFeedback } from "./feedback.js";
import { byImpact } from "./report/verdict.js";
import { promises as fs } from "node:fs";
import { Workspace, assertSafeId } from "./workspace.js";
import { scanProject } from "./scan/scanner.js";
import { analyzeProject } from "./analyze/project.js";
import { runStaticChecks, codeContracts } from "./checks/static.js";
import { runTestCommand } from "./checks/tests.js";
import { isTrusted, testsHash, describeCommands } from "./checks/trust.js";
import { proposeJourneys } from "./journeys/index.js";
import { loadProfiles, profileHash } from "./profiles/index.js";
import { simulateEconomy, applyOverrides, FORMULAS, multiplierNote, THRESHOLDS } from "./economy/simulate.js";
import { buildLivePlan } from "./experiments/live.js";
import { economyIntel, economyIntelFindings } from "./economy/intel.js";
import { readHead } from "./compare/sources.js";
import { combine as withRehearsal, rehearsal } from "./rehearse.js";
import { readJson, writeJsonAtomic, readTextInside } from "./util/fsSafe.js";
import { sha256, stableStringify, timestampId, shortId } from "./util/hash.js";
import { ENGINE_VERSION } from "./version.js";
import { isSensitiveField, redact, redactDeep } from "./util/redact.js";
import { verificationOf } from "./report/verdict.js";
import { recordScan } from "./history/index.js";
import { matchFindings } from "./compare/findings.js";
import { studioSources, studioAvailable, withStudio, choose, linkOf } from "./studio/project.js";
import { StudioError } from "./studio/client.js";
import { SCREEN_PROBE, unreachableIn } from "./senses/unreachable.js";
import { savePlaytest, clearPlaytest, readTiming, parseBeat } from "./experiments/playtest.js";
export class EngineError extends Error {
}
export class Engine {
    ws;
    constructor(root) {
        this.ws = new Workspace(root);
    }
    async requireInit() {
        await this.ws.assertSafe();
        if (!(await this.ws.isInitialized()))
            throw new EngineError("PlayerMind is not initialised in this project. Run /playermind:start (or `playermind init`).");
        return this.ws.config();
    }
    // ---------- analysis ----------
    async analyze(opts = {}) {
        const config = await this.requireInit();
        const cachePath = this.ws.p("cache", "files.json");
        // The cache is only an optimisation: if it's unreadable, oversized or corrupt, rebuild it.
        const cached = opts.force ? null : await readJson(cachePath, 512_000_000).catch(() => null);
        const usable = cached && cached.engineVersion === ENGINE_VERSION && Array.isArray(cached.scan) && cached.scan.every((f) => typeof f?.path === "string" && typeof f.sha256 === "string") && cached.analyses &&
            typeof cached.analyses === "object" && !Array.isArray(cached.analyses) &&
            Object.values(cached.analyses).every((a) => typeof a?.path === "string" && Array.isArray(a.requires) &&
                Array.isArray(a.mechanics) && Array.isArray(a.economy) && a.facts && typeof a.facts === "object") ? cached : null;
        const previous = usable ? new Map(usable.scan.map((f) => [f.path, f])) : undefined;
        const head = await readHead(this.ws.root);
        const scan = await scanProject(this.ws.root, { readXml: config.readXml, gitAlgorithm: head?.algorithm, tracked: head?.blobs, exclude: config.exclude, maxFileBytes: config.maxFileBytes, ...(previous ? { previous } : {}) });
        const live = await studioSources(this.ws.root, config, scan.files.some((f) => f.kind === "luau"), () => this.loadIndex());
        if (live)
            return this.analyzeStudio(config, live);
        const cache = new Map(Object.entries(usable?.analyses ?? {}));
        const sources = scan.files.map((f) => {
            const s = { path: f.path, kind: f.kind, sha256: f.sha256, size: f.size };
            if (f.text !== undefined)
                s.text = f.text;
            return s;
        });
        const revision = head && head.rev + (scan.missingTracked || scan.files.some((f) => head.blobs.get(f.path) !== f.blobId) ? "+dirty" : "");
        const analysis = await analyzeProject(this.ws.root, sources, {
            cache,
            multiplierMode: config.multiplierMode, economyReview: config.economyReview,
            excluded: scan.excluded,
            dataFiles: scan.dataFiles,
            reused: scan.files.filter((f) => f.reused).length,
            bytesRead: scan.bytesRead,
            loadText: (p) => readTextInside(this.ws.root, p, config.maxFileBytes),
            ...(revision ? { revision } : {}),
        });
        analysis.index.inputHash = sha256(stableStringify({ config, dataFiles: scan.dataFiles }));
        // keep only cache entries still in use
        const inUse = new Set(analysis.analyses);
        const kept = new Set();
        for (const [k, v] of cache)
            if (inUse.has(v))
                kept.add(k);
        const unchanged = !!usable && scan.files.every((f) => f.reused ||
            ((f.kind === "rojo-project" || f.kind === "roblox-xml") && previous?.get(f.path)?.sha256 === f.sha256)) &&
            scan.files.length === usable.scan.length && kept.size === Object.keys(usable.analyses).length && cache.size === kept.size;
        if (!unchanged) {
            const nextCache = {
                engineVersion: ENGINE_VERSION,
                scan: scan.files.map(({ text: _t, ...rest }) => ({ ...rest, reused: false })),
                analyses: Object.fromEntries([...cache].filter(([k]) => kept.has(k))),
            };
            await writeJsonAtomic(cachePath, nextCache, false);
        }
        return this.conclude(config, analysis);
    }
    /** Analyse scripts held in memory. Their text and the analyser cache are never written to disk. */
    async analyzeStudio(config, live) {
        const analysis = await analyzeProject(this.ws.root, live.files, {
            studio: true, cache: live.cache, multiplierMode: config.multiplierMode, economyReview: config.economyReview,
            excluded: live.excluded, bytesRead: live.bytes, revision: `studio+${live.info.codeRevision.slice(0, 12)}`,
        });
        const inUse = new Set(analysis.analyses);
        for (const [k, v] of live.cache)
            if (!inUse.has(v))
                live.cache.delete(k);
        analysis.index.studio = live.info;
        analysis.index.inputHash = sha256(stableStringify({ config, studio: true }));
        analysis.index.unknowns.push(`Scripts were read from the open Studio place "${redact(live.info.name)}". Parts, UI and values created while playing are not part of this analysis.`);
        return this.conclude(config, analysis);
    }
    async conclude(config, analysis) {
        const findings = runStaticChecks(analysis, config.maxCallDepth ? { maxCallDepth: config.maxCallDepth } : {});
        analysis.index.contracts = codeContracts(analysis);
        const pretty = analysis.index.files.length < 500;
        await writeJsonAtomic(this.ws.p("index.json"), analysis.index, pretty);
        await writeJsonAtomic(this.ws.p("findings.json"), { generatedAt: new Date().toISOString(), validity: this.validityAll(analysis.index), findings }, pretty);
        const journeys = proposeJourneys(analysis.index, config);
        await writeJsonAtomic(this.ws.p("journeys.json"), journeys);
        // history is a convenience: a failure to store a snapshot never fails the analysis
        const recorded = await recordScan(this.ws, analysis.index, findings).catch(() => null);
        return { index: analysis.index, findings, journeys, analysis, recorded };
    }
    async loadIndex() {
        return readJson(this.ws.p("index.json"));
    }
    /** Fresh incremental analysis; cheap when nothing changed. */
    async current() {
        return this.analyze();
    }
    // ---------- validity ----------
    validityAll(index, extra = {}) {
        const files = {};
        for (const f of index.files)
            if (f.kind === "luau" || f.kind === "rojo-project" || f.kind === "roblox-xml" || f.kind === "test")
                files[f.path] = f.sha256;
        return { engineVersion: ENGINE_VERSION, files, profileHash: "", environment: "offline", fingerprints: { inputs: index.inputHash ?? "" }, ...extra };
    }
    validityEconomy(index, economy, profile, overrides) {
        const srcFiles = new Set();
        for (const s of [economy.rewardSource, economy.passiveSource, economy.startingAmountSource])
            if (s)
                srcFiles.add(s.file);
        for (const i of economy.items)
            srcFiles.add(i.source.file);
        const files = {};
        for (const f of index.files)
            if (srcFiles.has(f.path))
                files[f.path] = f.sha256;
        const v = { engineVersion: ENGINE_VERSION, files, profileHash: profileHash(profile), environment: "offline", fingerprints: { economy: economyFingerprint(economy) } };
        if (overrides && Object.keys(overrides).length)
            v.overrides = overrides;
        return v;
    }
    checkValidity(v, index, profiles, profileId) {
        const reasons = [];
        if (v.engineVersion !== ENGINE_VERSION)
            reasons.push(`engine changed (${v.engineVersion} -> ${ENGINE_VERSION})`);
        const current = new Map(index.files.map((f) => [f.path, f.sha256]));
        for (const [p, h] of Object.entries(v.files)) {
            const now = current.get(p);
            if (now === undefined)
                reasons.push(`${p} was removed`);
            else if (now !== h)
                reasons.push(`${p} changed`);
        }
        if (v.fingerprints?.inputs) {
            if (v.fingerprints.inputs !== index.inputHash)
                reasons.push("analysis settings or Rojo data files changed");
            for (const f of index.files) {
                if (f.kind !== "doc" && f.kind !== "config" && !Object.hasOwn(v.files, f.path))
                    reasons.push(`${f.path} was added`);
            }
        }
        if (index.unknowns.some((s) => s.startsWith("Partial analysis:")))
            reasons.push("analysis is incomplete");
        if (v.profileHash && profileId) {
            const p = profiles.find((x) => x.id === profileId);
            if (!p)
                reasons.push(`profile ${profileId} no longer exists`);
            else if (profileHash(p) !== v.profileHash)
                reasons.push(`profile ${profileId} was edited`);
        }
        if (v.fingerprints?.economy) {
            const now = index.economy ? economyFingerprint(index.economy) : "none";
            if (now !== v.fingerprints.economy)
                reasons.push("economy model changed");
        }
        return { valid: reasons.length === 0, reasons };
    }
    // ---------- experiments ----------
    async experiment(opts) {
        return this.runExperiment(opts);
    }
    /** A batch shares one scan. Previews never run commands, store runs or replace evidence. */
    async previewBatch(snapshot, profiles, pairs, signal) {
        if (pairs.length > 128)
            throw new EngineError("Limit a matrix to 128 journey and profile pairs.");
        const preview = { profiles, config: await this.requireInit(), validity: this.validityAll(snapshot.index) };
        const runs = [];
        for (const pair of pairs) {
            signal?.throwIfAborted();
            const { run } = await this.runExperiment({ journeyId: pair.journeyId, profileId: pair.profileId, fresh: true, signal }, snapshot, preview);
            runs.push(run);
        }
        return runs;
    }
    async runExperiment(opts, snapshot, preview) {
        const config = preview?.config ?? await this.requireInit();
        assertSafeId(opts.journeyId, "journey id");
        assertSafeId(opts.profileId, "profile id");
        const { index, findings, journeys } = snapshot ?? await this.current();
        const journey = journeys.find((j) => j.id === opts.journeyId);
        if (!journey)
            throw new EngineError(`unknown journey ${opts.journeyId}. Available: ${journeys.map((j) => j.id).join(", ") || "none"}`);
        const profiles = preview?.profiles ?? (await loadProfiles(this.ws)).profiles;
        const profile = profiles.find((p) => p.id === opts.profileId);
        if (!profile)
            throw new EngineError(`unknown profile ${opts.profileId}. Available: ${profiles.map((p) => p.id).join(", ")}`);
        const overrides = opts.overrides ?? {};
        const requested = opts.level ?? "auto";
        if (requested === "C") {
            if (Object.keys(overrides).length)
                throw new EngineError("Live runs cannot apply model overrides.");
            const device = opts.device ?? "desktop";
            const players = opts.players ?? (journey.scenario === "multiplayer" ? 2 : 1);
            const least = journey.scenario === "multiplayer" ? 2 : 1;
            if (!Number.isInteger(players) || players < least || players > 8)
                throw new EngineError(`Choose ${least} to 8 players for ${journey.id}.`);
            const found = await this.findStudio(index, opts.signal);
            const plan = buildLivePlan(journey, profile, index, { device, players, ...found });
            const run = this.newRun(index, journey, profile, "C-live", overrides);
            run.startingConditions = { device, players };
            if (found.link)
                run.environment.studio = found.link;
            run.status = "awaiting-observations";
            run.outcome = "not-run";
            run.environment.integration = "roblox-studio-mcp (driven by Claude)";
            run.validity = this.validityAll(index, { profileHash: profileHash(profile), environment: "studio-mcp" });
            run.actions = plan.steps.map((s) => `${s.n}. ${s.intent}`);
            run.expected = journey.steps.map((s) => s.expect).join("; ");
            run.limitations.push("Live results depend on what the Studio MCP tools could observe; screenshots and console output are partial views.", "One playtest by one automated agent is an anecdote, not a measurement of real players.");
            run.livePlan = plan;
            await this.saveRun(run);
            await savePlaytest(this.ws, { runId: run.id, journey: journey.id, profile: profile.id, device, players, ...(found.link ? { codeRevision: found.link.codeRevision } : {}) });
            return { run, reused: false, plan };
        }
        const economyOk = !!index.economy && (index.economy.rewardPerAction || index.economy.passiveIncomePerSecond ||
            index.economy.startingAmount >= (index.economy.items[0]?.cost ?? Infinity) || overrides.reward || overrides.passive || overrides.start) && ["onboarding", "first-reward", "first-upgrade", "progression"].includes(journey.scenario);
        if (Object.keys(overrides).length && (!economyOk || requested === "A"))
            throw new EngineError("Overrides require an economy calculation at level B.");
        const covering = config.tests.filter((t) => t.covers?.includes(journey.scenario));
        const notes = [];
        let execOk = false;
        let needsApproval = false;
        if (covering.length > 0 && opts.allowExec) {
            execOk = await isTrusted(this.ws.root, config.tests);
            if (!execOk) {
                needsApproval = true;
                notes.push(`Test commands were NOT run: they have not been approved on this machine. Show the creator these exact commands from .playermind/config.json:\n${describeCommands(config.tests)}\nIf they agree, approve them with playermind_trust_tests (or \`playermind trust-tests ${await testsHash(this.ws.root, config.tests)}\`) and run again.`);
            }
        }
        const canB = !!economyOk || execOk;
        let level = requested === "A" ? "A-static" : canB ? "B-deterministic" : "A-static";
        if (requested === "B" && !canB) {
            if (!(covering.length > 0 && opts.allowExec))
                notes.push(covering.length > 0 ? "Level B needs permission to run your test commands (allowExec); fell back to static inspection." : "No deterministic check is available for this journey (no economy constants and no configured tests); fell back to static inspection.");
            level = "A-static";
        }
        // reuse a still-valid identical run
        if (!opts.fresh && !needsApproval && !execOk) {
            const prior = await this.findReusable(journey.id, profile.id, level, overrides, index, profiles);
            if (prior)
                return { run: prior, reused: true };
        }
        const run = this.newRun(index, journey, profile, level, overrides, preview?.validity);
        run.limitations.push(...notes);
        run.expected = journey.steps.map((s) => s.expect).join("; ");
        const relevant = findings.filter((f) => f.scenario === journey.scenario || (journey.scenario === "adversarial" && f.category === "integrity"));
        for (const f of relevant) {
            run.observations.push({ at: new Date().toISOString(), level: "A-static", source: f.rule, summary: `${f.severity.toUpperCase()}: ${f.title}`, data: { findingId: f.id, sources: f.provenance.sources }, status: f.provenance.status });
        }
        const missingEvidence = journey.steps.filter((s) => s.evidence.length === 0).map((s) => `Step ${s.n} (${s.intent}) has no supporting code evidence`);
        for (const m of missingEvidence)
            run.observations.push({ at: new Date().toISOString(), level: "A-static", source: "journey-evidence", summary: m, status: "confirmed" });
        const blocking = relevant.filter((f) => (f.severity === "high" || f.severity === "critical") && f.provenance.status !== "hypothetical");
        run.metrics.findingsHigh = relevant.filter((f) => f.severity === "high" || f.severity === "critical").length;
        run.metrics.findingsMedium = relevant.filter((f) => f.severity === "medium").length;
        run.metrics.findingsLow = relevant.filter((f) => f.severity === "low" || f.severity === "info").length;
        run.metrics.stepsWithoutEvidence = missingEvidence.length;
        run.actions = journey.steps.map((s) => `${s.n}. ${s.intent}`);
        let outcome = blocking.length ? "fail" : "inconclusive";
        let confidence = blocking.length ? "medium" : "low";
        run.validity = { ...run.validity, profileHash: profileHash(profile) };
        if (level === "B-deterministic") {
            if (economyOk && index.economy) {
                const model = applyOverrides(index.economy, overrides);
                const r = simulateEconomy(model, profile);
                run.startingConditions = { balance: model.startingAmount, currency: model.currency ?? null, rewardPerAction: model.rewardPerAction ?? null, passivePerSecond: model.passiveIncomePerSecond ?? null, actionsPerMinute: profile.params.actionsPerMinute, overrides };
                Object.assign(run.metrics, {
                    incomePerSecond: r.incomePerSecond,
                    secondsToFirstReward: r.secondsToFirstReward,
                    firstItem: r.firstItem,
                    firstItemCost: r.firstItemCost,
                    actionsToFirstItem: r.actionsToFirstItem,
                    secondsToFirstItem: r.secondsToFirstItem,
                    discreteSecondsToFirstItem: r.discreteSecondsToFirstItem,
                    itemsAffordableInSession: r.itemsAffordableInSession,
                    maxGapRatio: r.maxGapRatio,
                    wallAt: r.wallAt,
                    unreachableAfter: r.unreachableAfter,
                });
                run.observations.push({ at: new Date().toISOString(), level: "B-deterministic", source: "economy-model", summary: describeEconomy(journey.scenario, r, profile), data: { schedule: r.schedule.slice(0, 12) }, status: "confirmed" });
                const ecoOutcome = economyOutcome(journey.scenario, r, profile);
                outcome = combine(outcome, ecoOutcome);
                confidence = index.economy.confidence === "high" ? "medium" : "low";
                run.limitations.push("Computed from constants in source plus this profile's assumed pace; not observed in a running game.", ...FORMULAS, multiplierNote(model.multiplierMode), ...index.economy.notes, ...r.ignored.map((x) => `Ignored value: ${x}`));
                const v = this.validityEconomy(index, index.economy, profile, overrides);
                // static observations above depend on all files too
                run.validity = { ...v, files: run.validity.files, fingerprints: { ...run.validity.fingerprints, ...v.fingerprints } };
            }
            if (covering.length > 0 && execOk) {
                const results = [];
                for (const t of covering) {
                    opts.signal?.throwIfAborted();
                    results.push(await runTestCommand(this.ws.root, t, opts.signal));
                }
                opts.signal?.throwIfAborted();
                for (const r of results) {
                    run.observations.push({ at: new Date().toISOString(), level: "B-deterministic", source: `test:${r.name}`, summary: `${r.passed ? "PASSED" : r.timedOut ? "TIMED OUT" : "FAILED"} (exit ${r.exitCode}, ${r.durationMs} ms)`, data: { outputTail: r.outputTail, exitCode: r.exitCode, timedOut: r.timedOut, passed: r.passed }, status: "confirmed" });
                }
                run.metrics.testsPassed = results.filter((r) => r.passed).length;
                run.metrics.testsFailed = results.filter((r) => !r.passed).length;
                const testOutcome = results.every((r) => r.passed) ? "pass" : "fail";
                outcome = combine(outcome, testOutcome);
                confidence = "high";
                run.environment.integration = "project test commands";
            }
        }
        else {
            const c = contractOutcome(journey.scenario, index, relevant);
            if (c && outcome !== "fail") {
                outcome = c.outcome;
                confidence = "low";
                run.observations.push({ at: new Date().toISOString(), level: "A-static", source: "code-contract", summary: c.summary, data: c.data, status: "confirmed" });
                run.limitations.push(c.limitation);
            }
            else {
                run.limitations.push("Static inspection cannot show that a journey works, only point at evidence and risks. Run at level B or C for a pass/fail.");
            }
        }
        if (journey.unknowns.length)
            run.limitations.push(...journey.unknowns.map((u) => `Unknown: ${u}`));
        if (index.unknowns.some((s) => s.startsWith("Partial analysis:"))) {
            run.limitations.push("Partial analysis. Resolve scan warnings and repeat the experiment before relying on it.");
            if (outcome === "pass")
                outcome = "inconclusive";
            confidence = "low";
        }
        if (outcome === "inconclusive")
            run.resolveBy = howToResolve(journey, profile, index, level);
        run.outcome = outcome;
        run.status = outcome === "inconclusive" ? "inconclusive" : "completed";
        run.confidence = confidence;
        run.finishedAt = new Date().toISOString();
        if (!preview) {
            await this.saveRun(run);
            await this.rememberRun(run);
        }
        return { run, reused: false };
    }
    /** Find the open place for a live run. A run can start without it, with the reason in the plan. */
    async findStudio(index, signal) {
        if (!studioAvailable())
            return {};
        try {
            return await withStudio(async (studio) => {
                const { choice, local, lists } = await choose(studio, this.ws.root, index);
                const { link } = linkOf(choice, index, local, lists.get(choice.studio.id) ?? await studio.list(choice.studio.id));
                return { studioId: choice.studio.id, link };
            }, signal);
        }
        catch (e) {
            if (!(e instanceof StudioError))
                throw e;
            return { problem: e.message };
        }
    }
    newRun(index, journey, profile, level, overrides, validity) {
        const run = {
            id: timestampId("run"),
            createdAt: new Date().toISOString(),
            project: { name: projectName(this.ws.root) },
            journeyId: journey.id,
            scenario: journey.scenario,
            profileId: profile.id,
            level,
            startingConditions: Object.keys(overrides).length ? { overrides } : {},
            actions: [],
            observations: [],
            metrics: {},
            outcome: "not-run",
            status: "completed",
            confidence: "low",
            limitations: [...profile.limitations.slice(0, 1)],
            environment: { platform: `${os.platform()}-${os.arch()}`, node: process.version, integration: "offline" },
            validity: validity ?? this.validityAll(index),
        };
        if (index.revision)
            run.project.revision = index.revision;
        return run;
    }
    async saveRun(run) {
        assertSafeId(run.id, "run id");
        await writeJsonAtomic(this.ws.p("runs", `${run.id}.json`), run);
    }
    validateRun(run, name) {
        const v = run?.validity;
        if (!run || name !== run.id + ".json" || typeof run.id !== "string" ||
            typeof run.journeyId !== "string" || typeof run.profileId !== "string" ||
            typeof run.createdAt !== "string" || !Number.isFinite(Date.parse(run.createdAt)) ||
            !["A-static", "B-deterministic", "C-live"].includes(run.level) ||
            !["completed", "failed", "inconclusive", "awaiting-observations"].includes(run.status) ||
            !["pass", "fail", "not-run", "inconclusive"].includes(run.outcome) ||
            !v?.files || typeof v.files !== "object" || Array.isArray(v.files) ||
            (v.engineVersion === ENGINE_VERSION && (!v.fingerprints?.inputs || !v.profileHash)) ||
            !Array.isArray(run.observations) || !run.metrics || !Array.isArray(run.limitations) ||
            !run.observations.every((o) => typeof o?.source === "string" && typeof o.summary === "string" &&
                (run.level !== "C-live" || o.level === "C-live"))) {
            throw new EngineError("Invalid run record in .playermind/runs/. Check saved records before relying on them.");
        }
        return run;
    }
    async loadRun(id) {
        await this.ws.assertSafe();
        assertSafeId(id, "run id");
        const run = await readJson(this.ws.p("runs", `${id}.json`));
        if (!run || run.id !== id)
            throw new EngineError(`run not found: ${id}`);
        return this.validateRun(run, id + ".json");
    }
    async listRuns() {
        await this.ws.assertSafe();
        const out = [];
        for (const name of await this.ws.listJson("runs")) {
            const r = await readJson(this.ws.p("runs", name));
            if (!r)
                throw new EngineError("Missing or unreadable run record. Check .playermind/runs/.");
            out.push(this.validateRun(r, name));
        }
        return out.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    }
    async findReusable(journeyId, profileId, level, overrides, index, profiles) {
        const runs = (await this.listRuns()).reverse();
        for (const r of runs) {
            if (r.journeyId !== journeyId || r.profileId !== profileId || r.level !== level)
                continue;
            if (r.status === "awaiting-observations" || r.status === "failed")
                continue;
            if (stableStringify(r.validity.overrides ?? {}) !== stableStringify(Object.keys(overrides).length ? overrides : {}))
                continue;
            if (r.level === "B-deterministic" && r.metrics.testsPassed !== undefined)
                continue; // never reuse executed tests silently
            if (this.checkValidity(r.validity, index, profiles, profileId).valid)
                return r;
        }
        return null;
    }
    // Multiple CLI and MCP clients may append evidence or close the same run.
    // Read only after taking the lock, so the latest state is always checked.
    async editLive(id, update) {
        assertSafeId(id, "run id");
        await this.ws.assertSafe();
        const lock = this.ws.p("runs", id + ".lock");
        for (let attempt = 0;; attempt++) {
            try {
                await fs.writeFile(lock, String(process.pid), { mode: 0o600, flag: "wx" });
                break;
            }
            catch (e) {
                if (e.code !== "EEXIST")
                    throw e;
                if (attempt >= 80)
                    throw new EngineError("Live run is locked. Check other PlayerMind processes and the run lock before retrying.");
                await wait(25);
            }
        }
        try {
            return await update(await this.loadRun(id));
        }
        finally {
            await fs.unlink(lock);
        }
    }
    /** Update what is known about the Studio place behind an unfinished run. */
    async linkStudio(runId, link) {
        return this.editLive(runId, async (run) => {
            if (run.level !== "C-live" || run.status !== "awaiting-observations")
                throw new EngineError(`run ${runId} is not awaiting observations`);
            const before = run.environment.studio;
            if (before && before.codeRevision !== link.codeRevision && run.observations.some((o) => o.status === "observed")) {
                const note = "The code in Studio changed while this run was being recorded.";
                if (!run.limitations.includes(note))
                    run.limitations.push(note);
            }
            run.environment.studio = link;
            await this.saveRun(run);
            return run;
        });
    }
    async recordObservation(runId, obs) {
        return this.editLive(runId, async (run) => {
            if (run.level !== "C-live")
                throw new EngineError("observations can only be added to live (level C) runs; offline runs record their own evidence");
            if (run.status !== "awaiting-observations")
                throw new EngineError(`run ${runId} is already finished`);
            if (!obs.source?.trim() || !obs.summary?.trim())
                throw new EngineError("source and summary are required");
            const o = {
                at: new Date().toISOString(),
                level: "C-live",
                source: redact(obs.source).slice(0, 120),
                summary: redact(obs.summary).slice(0, 2000),
                // The local analyzer is never a direct Studio observation. Use the actual
                // Studio capture or Client tool as source for a live measurement.
                status: obs.status === "inferred" || /(?:^|__)playermind_senses\b/i.test(obs.source.trim()) ? "inferred" : "observed",
            };
            if (obs.data) {
                const json = JSON.stringify(obs.data);
                if (json.length > 20_000)
                    throw new EngineError("observation data too large (keep it under 20 KB; summarise long tool output)");
                o.data = redactDeep(obs.data);
            }
            if (run.observations.length >= 256)
                throw new EngineError("Live run has 256 observations. Finish it before starting another run.");
            run.observations.push(o);
            await this.saveRun(run);
            return run;
        });
    }
    async finishRun(runId, outcome, notes, metrics) {
        return this.editLive(runId, async (run) => {
            if (run.level !== "C-live" || run.status !== "awaiting-observations")
                throw new EngineError(`run ${runId} is not awaiting observations`);
            if (!["pass", "fail", "inconclusive", "not-run"].includes(outcome))
                throw new EngineError("outcome must be pass|fail|inconclusive|not-run");
            await this.addTiming(run);
            const observed = run.observations.filter((o) => o.status === "observed");
            if (observed.length === 0 && outcome !== "not-run") {
                run.limitations.push("No live observations were recorded, so the outcome was set to inconclusive.");
                outcome = "inconclusive";
            }
            for (const [k, v] of Object.entries(metrics ?? {})) {
                if (["__proto__", "prototype", "constructor"].includes(k))
                    continue;
                const key = redact(k).slice(0, 64);
                if (isSensitiveField(k))
                    run.metrics[key] = "[REDACTED]";
                else if (typeof v === "string")
                    run.metrics[key] = redact(v).slice(0, 500);
                else if (Number.isFinite(v))
                    run.metrics[key] = v;
            }
            const doubts = outcome === "pass" ? passDoubts(run) : [];
            if (doubts.length) {
                run.limitations.push(...doubts);
                outcome = "inconclusive";
            }
            if (notes)
                run.limitations.push(`Notes: ${redact(notes).slice(0, 1000)}`);
            run.outcome = outcome;
            run.status = outcome === "not-run" ? "failed" : outcome === "inconclusive" ? "inconclusive" : "completed";
            run.confidence = observed.length >= 3 && outcome !== "inconclusive" ? "medium" : "low";
            run.finishedAt = new Date().toISOString();
            await this.saveRun(run);
            await this.rememberRun(run);
            await clearPlaytest(this.ws, run.id);
            return run;
        });
    }
    /** Attach frame timing that RoCore measured during this run. */
    async addTiming(run) {
        for (const t of await readTiming(this.ws.root, run.id)) {
            const source = `rocore ${t.side} timing`;
            if (run.observations.some((o) => o.source === source && o.data?.capture === t.capture) || run.observations.length >= 256)
                continue;
            const code = run.environment.studio?.codeRevision;
            const sameSetup = run.startingConditions.device === undefined || run.startingConditions.device === t.conditions.device || t.side === "server";
            const sameCode = !!code && t.codeRevision === code && sameSetup;
            const s = t.summary;
            run.observations.push({
                at: t.measuredAt, level: "C-live", source, status: sameCode ? "observed" : "inferred",
                summary: `${t.side === "client" ? `${s.rate} FPS` : `${s.rate} Hz`}, p95 ${s.p95} ms against a ${s.budget} ms budget, ${s.hitches} hitch(es) of 50 ms or more in ${s.seconds} s on ${t.conditions.device} with ${t.conditions.players} player(s).${t.rhythm ? ` A spike of about ${t.rhythm.extraMs} ms came back every ${Number((t.rhythm.periodMs / 1000).toFixed(2))} s.` : ""}${sameCode ? "" : " The code or device does not match this run."}`,
                data: { capture: t.capture, ...s, ...t.conditions, ...(t.rhythm ? { rhythm: t.rhythm } : {}) },
            });
            if (!sameCode)
                continue;
            run.metrics[`${t.side}P95Ms`] = s.p95;
            run.metrics[`${t.side}Rate`] = s.rate;
            run.metrics[`${t.side}Hitches`] = s.hitches;
            if (!s.within)
                run.metrics[`${t.side}OverBudgetMs`] = s.budget;
            if (!s.within)
                run.limitations.push(`Frame timing on the ${t.side} was above budget during this run. Use /rocore:optimize to find the cause.`);
        }
    }
    async syncTiming(runId) {
        return this.editLive(runId, async (run) => {
            if (run.level !== "C-live" || run.status !== "awaiting-observations")
                throw new EngineError(`run ${runId} is not awaiting observations`);
            await this.addTiming(run);
            await this.saveRun(run);
            return run;
        });
    }
    // ---------- memory ----------
    async rememberRun(run) {
        if (run.outcome === "not-run")
            return;
        const facts = (await readJson(this.ws.p("memory.json"))) ?? [];
        const m = run.metrics;
        const v = verificationOf(run);
        const parts = [`${run.journeyId} as ${run.profileId} at ${run.level}: ${v.status} (${v.basis})`];
        if (m.secondsToFirstItem !== undefined && m.secondsToFirstItem !== null)
            parts.push(`first item "${m.firstItem}" affordable after ~${m.secondsToFirstItem}s continuous${m.discreteSecondsToFirstItem == null ? "" : `, ~${m.discreteSecondsToFirstItem}s discrete`}`);
        if (m.actionsToFirstItem !== undefined && m.actionsToFirstItem !== null)
            parts.push(`${m.actionsToFirstItem} actions`);
        if (m.wallAt)
            parts.push(`progression wall at "${m.wallAt}"`);
        if (m.findingsHigh)
            parts.push(`${m.findingsHigh} high-severity finding(s)`);
        if (m.testsFailed)
            parts.push(`${m.testsFailed} test command(s) failed`);
        const fact = {
            id: `M-${shortId(run.journeyId, run.profileId, run.level, stableStringify(run.validity.overrides ?? {}))}`,
            statement: parts.join("; "),
            level: run.level,
            status: run.level === "C-live" && run.observations.some(o => o.status === "observed") ? "observed"
                : run.level === "B-deterministic" ? "confirmed" : "inferred",
            evidence: [run.id],
            createdAt: new Date().toISOString(),
            validity: run.validity,
        };
        const next = facts.filter((f) => f.id !== fact.id);
        next.push(fact);
        await writeJsonAtomic(this.ws.p("memory.json"), next.slice(-500));
    }
    async memory() {
        await this.requireInit();
        const { index } = await this.current();
        const { profiles } = await loadProfiles(this.ws);
        const facts = (await readJson(this.ws.p("memory.json"))) ?? [];
        const valid = [];
        const stale = [];
        for (const f of facts) {
            const runId = f.evidence[0];
            const run = runId ? await this.loadRun(runId).catch(() => null) : null;
            if (!run) {
                stale.push({ fact: f, reasons: ["source run is missing or unreadable"] });
                continue;
            }
            const check = this.checkValidity(f.validity, index, profiles, run?.profileId);
            if (check.valid)
                valid.push(f);
            else
                stale.push({ fact: f, reasons: check.reasons });
        }
        return { valid, stale };
    }
    // ---------- verify ----------
    async verify(opts = {}) {
        await this.requireInit();
        const before = await readJson(this.ws.p("findings.json"));
        const runs = await this.listRuns();
        const analysis = await this.analyze();
        const { findings, index } = analysis;
        const partial = index.unknowns.filter((s) => s.startsWith("Partial analysis:"));
        const { introduced, persisting, gone } = matchFindings(before?.findings ?? [], findings);
        const resolved = partial.length ? [] : gone;
        const unverified = partial.length ? gone : [];
        const { profiles } = await loadProfiles(this.ws);
        // latest run per (journey, profile, level, overrides)
        const latest = new Map();
        for (const r of runs)
            latest.set(`${r.journeyId}|${r.profileId}|${r.level}|${stableStringify(r.validity.overrides ?? {})}`, r);
        const skipped = [];
        const rerun = [];
        const staleLive = [];
        for (const r of latest.values()) {
            opts.signal?.throwIfAborted();
            if (r.status === "awaiting-observations")
                continue;
            const check = this.checkValidity(r.validity, index, profiles, r.profileId);
            if (check.valid)
                continue;
            if (r.level === "C-live") {
                staleLive.push({ run: r, reasons: check.reasons });
                continue;
            }
            try {
                const lvl = r.level === "B-deterministic" ? "B" : "A";
                // Offline replays share the same source snapshot. Approved commands
                // can change the project and require a fresh scan for each rerun.
                const res = await this.runExperiment({ journeyId: r.journeyId, profileId: r.profileId, level: lvl, overrides: r.validity.overrides ?? {}, allowExec: !!opts.allowExec, signal: opts.signal, fresh: true }, opts.allowExec ? undefined : analysis);
                rerun.push({ before: r, after: res.run });
            }
            catch (e) {
                opts.signal?.throwIfAborted();
                skipped.push({ id: r.id, reason: e instanceof EngineError ? e.message : "rerun failed" });
            }
        }
        return { resolved, persisting, introduced, rerun, staleLive, skipped, partial, unverified };
    }
    // ---------- friction ----------
    /** Problems from running the game's code. A place that can't be played never stops the review. */
    async played(index) {
        if ((await this.ws.config()).rehearsal === "off")
            return [];
        const r = await rehearsal(this.ws, index, { seconds: 15 }).catch(() => null);
        return r?.problems ?? [];
    }
    async frictionFindings(snapshot, loaded) {
        const { index, findings, journeys } = snapshot ?? await this.current();
        const { profiles } = loaded ?? await loadProfiles(this.ws);
        const out = withRehearsal(findings, await this.played(index));
        if (index.economy && (index.economy.rewardPerAction || index.economy.passiveIncomePerSecond))
            out.push(...economyFindings(index, profiles));
        if (index.economy)
            out.push(...economyIntelFindings(economyIntel(index.economy, profiles)));
        // failed live runs become findings with observed status
        const runs = await this.listRuns();
        // a run whose inputs changed no longer says anything about the current game
        const staleRuns = runs.filter((r) => r.status !== "awaiting-observations" && !this.checkValidity(r.validity, index, profiles, r.profileId).valid).map((r) => r.id);
        const stale = new Set(staleRuns);
        const latestLive = new Map();
        for (const r of runs) {
            if (r.level !== "C-live" || stale.has(r.id) || r.status === "awaiting-observations" || (r.outcome !== "pass" && r.outcome !== "fail") || !r.observations.some((o) => o.status === "observed"))
                continue;
            latestLive.set(JSON.stringify([r.journeyId, r.profileId, conditionsOf(r)]), r);
        }
        for (const r of latestLive.values()) {
            for (const side of ["client", "server"]) {
                const budget = r.metrics[`${side}OverBudgetMs`], p95 = r.metrics[`${side}P95Ms`];
                const data = r.observations.filter((o) => o.status === "observed" && o.source === `rocore ${side} timing`).at(-1)?.data;
                const beat = parseBeat(data?.rhythm);
                if (beat) {
                    const named = beat.file && index.files.some((f) => f.path === beat.file) ? beat : undefined;
                    const period = `${Number((beat.periodMs / 1000).toFixed(2))} s`;
                    out.push({
                        id: `F-${shortId("live-beat", side, r.id)}`,
                        rule: "live/regular-spike",
                        title: `The ${side === "client" ? "game" : "server"} stutters every ${period} during ${r.journeyId}${conditionsOf(r) ? ` (${conditionsOf(r)})` : ""}`,
                        category: "performance",
                        severity: Number(data?.p50) + beat.extraMs >= 50 ? "medium" : "low",
                        profiles: [r.profileId],
                        scenario: r.scenario,
                        evidence: `RoCore measured ${beat.hits} of ${beat.beats} beats, each about ${beat.extraMs} ms longer than a normal ${side === "client" ? "frame" : "step"}.${named ? ` The loop at ${named.file}:${named.line} waits ${named.every} s.` : ""}`,
                        provenance: { sources: named ? [{ file: named.file, lineStart: named.line, lineEnd: named.line }] : [], method: "live-run", confidence: "medium", status: "observed", limits: "The spikes were measured. The loop is matched by its interval only, so another one with the same wait can be the cause." },
                        level: "C-live",
                        suggestedFix: named ? "Change the wait of this loop in a test copy and measure again. If the stutter follows, spread its work over several frames." : "Run /rocore:optimize for this moment and look for a timer with this interval, also in plugins and bought models.",
                        retest: `/playermind:experiment ${r.journeyId} ${r.profileId} --level C`,
                    });
                }
                if (typeof budget !== "number" || typeof p95 !== "number")
                    continue;
                out.push({
                    id: `F-${shortId("live-timing", side, r.id)}`,
                    rule: "live/slow-frames",
                    title: `${side === "client" ? "Frames" : "Server steps"} run slow during ${r.journeyId}${conditionsOf(r) ? ` (${conditionsOf(r)})` : ""}`,
                    category: "performance",
                    severity: p95 > budget * 2 ? "high" : "medium",
                    profiles: [r.profileId],
                    scenario: r.scenario,
                    evidence: `RoCore measured a p95 of ${p95} ms against a ${budget} ms budget, with ${r.metrics[`${side}Hitches`] ?? 0} hitch(es), while this journey was played in Studio.`,
                    provenance: { sources: [], method: "live-run", confidence: "medium", status: "observed", limits: "Timing in Studio on the creator's computer. Device simulation changes the screen and input, not the hardware." },
                    level: "C-live",
                    suggestedFix: "Run /rocore:optimize for this moment of the game and change one cause at a time.",
                    retest: `/playermind:experiment ${r.journeyId} ${r.profileId} --level C`,
                });
            }
            // The last screen check counts. An earlier one can show a menu that was still open.
            const screen = r.observations.filter((o) => o.status === "observed" && o.source === SCREEN_PROBE).at(-1);
            for (const u of unreachableIn(screen?.data))
                out.push({
                    id: `F-${shortId("live-control", u.name, u.code, r.id)}`,
                    rule: "live/unreachable-control",
                    title: `${u.name} can't be pressed during ${r.journeyId}${conditionsOf(r) ? ` (${conditionsOf(r)})` : ""}`,
                    category: "undiscoverable-ui",
                    severity: "high",
                    profiles: [r.profileId],
                    scenario: r.scenario,
                    evidence: u.detail,
                    provenance: { sources: u.file ? [{ file: u.file, lineStart: u.line, lineEnd: u.line }] : [], method: "live-run", confidence: "medium", status: "observed", limits: "Measured at one moment. The file is the first script that names the control." },
                    level: "C-live",
                    suggestedFix: u.code === "blocked" ? "Hide or move the object that covers it, set its Active to false, or raise the control's DisplayOrder or ZIndex."
                        : u.code === "topbar" ? "Keep the control out of Roblox's top bar buttons. Use GuiService.TopbarInset or the CoreUISafeInsets setting." : "Move the control away from the bottom right corner on touch devices.",
                    retest: `/playermind:experiment ${r.journeyId} ${r.profileId} --level C`,
                });
            if (r.outcome !== "fail")
                continue;
            out.push({
                id: `F-${shortId("live", r.id)}`,
                rule: "live/journey-failed",
                title: `Live playtest failed: ${r.journeyId} as ${r.profileId}${conditionsOf(r) ? ` (${conditionsOf(r)})` : ""}`,
                category: "dead-end",
                severity: "high",
                profiles: [r.profileId],
                scenario: r.scenario,
                evidence: r.observations.filter((o) => o.status === "observed").slice(-3).map((o) => `${o.source}: ${o.summary}`).join(" | "),
                provenance: { sources: [], method: "live-run", confidence: r.confidence, status: "observed" },
                level: "C-live",
                suggestedFix: "See the run's observations for the failing step.",
                retest: `/playermind:experiment ${r.journeyId} ${r.profileId} --level C`,
            });
        }
        out.sort(byImpact);
        const { findings: judged, dismissed } = await applyFeedback(this.ws.root, out, await readFeedback(this.ws));
        return { findings: judged, dismissed, index, journeys, runs, profiles, staleRuns };
    }
}
/** Device and player count of a live run when they differ from a solo desktop test. */
export function conditionsOf(r) {
    if (r.level !== "C-live")
        return "";
    const { device, players } = r.startingConditions;
    return [typeof device === "string" && device !== "desktop" ? device : "", typeof players === "number" && players > 1 ? `${players} players` : ""].filter(Boolean).join(", ");
}
/** Reasons why a live run cannot count as a pass, whatever the caller concluded. */
function passDoubts(run) {
    const out = [];
    const seen = run.observations.filter((o) => o.status === "observed").map((o) => o.data ?? {});
    const { device, players } = run.startingConditions;
    const link = run.environment.studio;
    if (link?.different.length)
        out.push(`The analysed scripts differ from the code in Studio (${link.different.length}: ${link.different.slice(0, 3).join(", ")}). Sync the place, then run playermind_studio with action observe again.`);
    if (typeof players === "number" && players > 1 && !seen.some((d) => typeof d.players === "number" && d.players >= players))
        out.push(`No observation shows ${players} players in the session, so this can't pass as a multiplayer test.`);
    if (typeof device === "string" && device !== "desktop" && !seen.some((d) => d.device === device))
        out.push(`No observation shows a ${device} client, so this can't pass as a ${device} test.`);
    return out;
}
export function economyFingerprint(e) {
    return sha256(stableStringify(e)).slice(0, 16);
}
function projectName(root) {
    const parts = root.split(/[\\/]/).filter(Boolean);
    return parts[parts.length - 1] ?? "project";
}
function combine(a, b) {
    if (a === "fail" || b === "fail")
        return "fail";
    if (a === "pass" && b === "pass")
        return "pass";
    if (b === "pass" && a === "inconclusive")
        return "pass";
    return "inconclusive";
}
/** Concrete next steps that would turn an inconclusive run into a pass or fail. */
function howToResolve(journey, profile, index, level) {
    const out = [];
    const live = `Run it live in Studio: /playermind:experiment ${journey.id} ${profile.id} --level C (needs Roblox Studio with its MCP server).`;
    const c = index.contracts;
    if (["first-reward", "first-upgrade", "progression"].includes(journey.scenario)) {
        if (!index.economy?.rewardPerAction && !index.economy?.passiveIncomePerSecond)
            out.push("PlayerMind found no reward or income constant. Put rewards and prices in a config ModuleScript table (e.g. Reward = 10, Price = 50), or check what it does find with playermind_query --kind currency.");
        else if (!index.economy?.items.length)
            out.push("No prices were found, so time-to-afford can't be computed. Keep prices in a config table with Price/Cost keys.");
    }
    if (journey.scenario === "adversarial" && c) {
        if (c.coverage?.reasons.length)
            out.push("UNKNOWN · " + c.coverage.reasons.slice(0, 3).join(", "));
        if (c.receipts?.some(rc => rc.durability === "NOT_VERIFIED"))
            out.push("NOT_VERIFIED. Replay one receipt across test servers and confirm exactly one grant.");
        if (c.remotes.unfollowed.length)
            out.push(`These handlers forward to code PlayerMind can't follow, so check their validation by hand: ${c.remotes.unfollowed.slice(0, 5).join(", ")}.`);
        if (c.remotes.unchecked.length)
            out.push(`These handlers use client arguments without a visible type/range check: ${c.remotes.unchecked.slice(0, 5).join(", ")}. Check them, or validate the arguments in the handler.`);
        if (c.remotes.handlers === 0)
            out.push("No server remote handlers were found (a networking framework may hide them).");
    }
    if (journey.scenario === "session-flow" && c) {
        const p = c.persistence;
        if (p.dataStores || p.sessionLibrary)
            out.push(`Shutdown save is NOT_VERIFIED (${p.shutdown ?? "unknown"}). Shut down with a connected test player, then rejoin and verify the saved data.`);
        if (!p.dataStores && !p.sessionLibrary)
            out.push("No DataStore or session library was found, so saving can't be checked from code.");
        else if (!p.sessionLibrary) {
            if (!p.loads)
                out.push("No data load (GetAsync) was found.");
            if (!p.savesOnLeave)
                out.push("No save in a PlayerRemoving handler was found.");
            if (!p.bindToClose)
                out.push("No game:BindToClose handler was found.");
        }
        else if (!p.leaveHandler)
            out.push("A session library is used, but no PlayerRemoving handler releases the profile.");
    }
    if (level !== "C-live")
        out.push(live);
    return out;
}
/**
 * Two journeys are about properties the server code decides on its own: whether
 * remotes check what clients send, and whether data is saved and loaded safely.
 * Only the scoped remote argument check can pass from code alone.
 * A visible write never establishes that progress survived a shutdown.
 */
function contractOutcome(scenario, index, relevant) {
    const c = index.contracts;
    if (!c)
        return null;
    const openIssues = relevant.filter((f) => f.severity !== "info" && f.severity !== "low" && f.provenance.status !== "hypothetical");
    if (scenario === "adversarial") {
        const r = c.remotes;
        if (c.coverage?.reasons.length || c.receipts?.some(rc => rc.durability === "NOT_VERIFIED") || r.handlers === 0 || r.followed < r.handlers || openIssues.length)
            return null;
        if (r.allChecked === r.followed) {
            return {
                outcome: "pass",
                summary: `The scanner recognized argument checks in ${r.handlers} followed server handler(s). This result covers those static checks only.`,
                limitation: "Permission checks, ownership, runtime state and unrecognized middleware still need independent testing.",
                data: { ...r },
            };
        }
        return null;
    }
    if (scenario === "session-flow") {
        const p = c.persistence;
        if (!p.dataStores && !p.sessionLibrary)
            return null;
        return {
            outcome: "inconclusive",
            summary: `Static persistence evidence includes ${p.loads} load(s) and ${p.saves} save(s). Shutdown evidence is ${p.shutdown ?? "unknown"}. Completion is NOT_VERIFIED.`,
            limitation: "A registered callback or session library does not establish that the right fields survive shutdown. Confirm by leaving, shutting down and rejoining a test server.",
            data: { ...p },
        };
    }
    return null;
}
function economyOutcome(scenario, r, p) {
    switch (scenario) {
        case "first-reward":
            return r.secondsToFirstReward === null ? "inconclusive" : r.secondsToFirstReward <= p.params.patienceSeconds ? "pass" : "fail";
        case "first-upgrade":
            return r.secondsToFirstItem === null ? "inconclusive" : r.secondsToFirstItem <= p.params.patienceSeconds * THRESHOLDS.firstUpgradePatienceFactor ? "pass" : "fail";
        case "progression":
            return r.maxGapRatio === null ? "inconclusive" : r.wallAt ? "fail" : "pass";
        case "onboarding":
            // economy can only show the first reward is reachable in time; guidance needs a live test
            return r.secondsToFirstReward !== null && r.secondsToFirstReward > p.params.patienceSeconds ? "fail" : "inconclusive";
        default:
            return "inconclusive";
    }
}
function describeEconomy(scenario, r, p) {
    const pace = `${p.params.actionsPerMinute} actions/min assumed`;
    if (scenario === "first-upgrade")
        return `At ${r.incomePerSecond ?? 0}/s (${pace}), "${r.firstItem}" (${r.firstItemCost}) is affordable after ${r.secondsToFirstItem}s continuous${r.discreteSecondsToFirstItem === null ? "" : `, ${r.discreteSecondsToFirstItem}s discrete`}${r.actionsToFirstItem !== null ? ` / ${r.actionsToFirstItem} actions` : ""}; patience limit x${THRESHOLDS.firstUpgradePatienceFactor} = ${p.params.patienceSeconds * THRESHOLDS.firstUpgradePatienceFactor}s.`;
    if (scenario === "progression")
        return `Max gap ratio between consecutive purchases: ${r.maxGapRatio}${r.wallAt ? `; wall at "${r.wallAt}"` : ""}; ${r.itemsAffordableInSession} item(s) affordable in a ${p.params.sessionMinutes}-minute session${r.unreachableAfter ? `; "${r.unreachableAfter}" and later items are out of reach in one session` : ""}.`;
    return `First reward after ~${r.secondsToFirstReward}s (${pace}); patience limit ${p.params.patienceSeconds}s.`;
}
function economyFindings(index, profiles) {
    const e = index.economy;
    const out = [];
    const sources = [e.items[0]?.source, e.rewardSource].filter((x) => !!x);
    const slow = [];
    const details = [];
    let wall = null;
    for (const id of ["first-time", "casual", "progression"]) {
        const p = profiles.find((x) => x.id === id);
        if (!p)
            continue;
        const r = simulateEconomy(e, p);
        if (r.secondsToFirstItem !== null && r.secondsToFirstItem > p.params.patienceSeconds * THRESHOLDS.firstUpgradePatienceFactor) {
            slow.push(id);
            details.push(`${id}: ${r.secondsToFirstItem}s vs limit ${p.params.patienceSeconds * THRESHOLDS.firstUpgradePatienceFactor}s`);
        }
        if (id === "progression" && r.wallAt)
            wall = { at: r.wallAt, ratio: r.maxGapRatio };
    }
    const conf = e.confidence === "high" ? "medium" : "low";
    if (slow.length) {
        out.push({
            id: `F-${shortId("economy/slow-first-upgrade", slow.join(","), String(e.items[0]?.cost))}`,
            rule: "economy/slow-first-upgrade",
            title: `First upgrade "${e.items[0]?.name}" takes too long for ${slow.join(", ")}`,
            category: "slow-first-reward",
            severity: slow.includes("first-time") ? "high" : "medium",
            profiles: slow,
            scenario: "first-upgrade",
            evidence: `Economy model (cost ${e.items[0]?.cost}, start ${e.startingAmount}, reward ${e.rewardPerAction ?? 0}/action, passive ${e.passiveIncomePerSecond ?? 0}/s): ${details.join("; ")}.`,
            provenance: { sources, method: "economy-model", confidence: conf, status: "inferred" },
            level: "B-deterministic",
            suggestedFix: `Lower the first price, raise the early reward, or give a starting balance. Try it safely: /playermind:experiment compare --set "${e.items[0]?.path}=<new price>".`,
            retest: "/playermind:experiment J-first-upgrade first-time",
        });
    }
    if (wall) {
        out.push({
            id: `F-${shortId("economy/progression-wall", wall.at)}`,
            rule: "economy/progression-wall",
            title: `Progression wall before "${wall.at}"`,
            category: "inconsistent-progression",
            severity: "medium",
            profiles: ["progression", "casual"],
            scenario: "progression",
            evidence: `In the purchase model, the wait before "${wall.at}" is ${wall.ratio}x the previous wait (threshold ${THRESHOLDS.wallGapRatio}x).`,
            provenance: { sources: e.items.filter((i) => i.name === wall.at).map((i) => i.source).slice(0, 1), method: "economy-model", confidence: "low", status: "inferred" },
            level: "B-deterministic",
            suggestedFix: "Smooth the price curve, add an intermediate item, or make sure the previous upgrade increases income enough to bridge the gap (check the multiplier rule and item effects).",
            retest: "/playermind:experiment J-progression progression",
        });
    }
    return out;
}
export async function fileExists(p) {
    try {
        await fs.access(p);
        return true;
    }
    catch {
        return false;
    }
}
