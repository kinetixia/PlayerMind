// Regression tests for the 0.6.0 audit. Each block names the defect it reproduces;
// every one of these failed (or could not be expressed) on 0.5.0.

import { test } from "node:test";
import assert from "node:assert/strict";
import { promises as fs, existsSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import * as os from "node:os";
import * as path from "node:path";
import { readFileNoFollow } from "../src/util/fsSafe.js";
import { runTestCommand, testCwd } from "../src/checks/tests.js";
import { describeCommands } from "../src/checks/trust.js";
import { sourcesFromGit } from "../src/compare/sources.js";
import { analyzeProject } from "../src/analyze/project.js";
import { Engine } from "../src/engine.js";
import { validateConfig, ConfigError } from "../src/workspace.js";
import { certaintyOf, verificationOf } from "../src/report/verdict.js";
import { listSnapshots, diffStored, clearHistory } from "../src/history/index.js";
import { runAgents } from "../src/agents/index.js";
import { loadProfiles, BUILTIN_PROFILES } from "../src/profiles/index.js";
import type { EconomyModel, ExperimentRun, Finding } from "../src/types.js";
import { REPO, write } from "./helpers.js";

const posix = process.platform !== "win32";
const tmp = (p: string) => fs.mkdtemp(path.join(os.tmpdir(), `pm-060-${p}-`));

const ROJO = JSON.stringify({ name: "g", tree: { $className: "DataModel", ServerScriptService: { $path: "src/server" }, ReplicatedStorage: { $path: "src/shared" } } });

async function project(files: Record<string, string>, config?: object): Promise<Engine> {
  const root = await tmp("proj");
  await write(root, "default.project.json", ROJO);
  for (const [rel, text] of Object.entries(files)) await write(root, rel, text);
  const e = new Engine(root);
  await e.ws.init();
  if (config) await fs.writeFile(e.ws.p("config.json"), JSON.stringify({ version: 1, ...config }));
  return e;
}

// ---- 1. reading files without following links, on every platform ----

test("readFileNoFollow: refuses a symlink, and a file swapped for one between check and open even without O_NOFOLLOW (Windows path)", async (t) => {
  if (!posix) return t.skip("creating symlinks needs admin rights on Windows");
  const root = await tmp("nofollow");
  const outside = await tmp("outside");
  await fs.writeFile(path.join(outside, "secret.txt"), "TOP SECRET");
  await fs.writeFile(path.join(root, "a.luau"), "local x = 1");
  assert.equal((await readFileNoFollow(path.join(root, "a.luau"), 1000)).toString(), "local x = 1");
  await fs.symlink(path.join(outside, "secret.txt"), path.join(root, "link.luau"));
  await assert.rejects(readFileNoFollow(path.join(root, "link.luau"), 1000), { code: "ELOOP" });
  // the race: a regular file at check time, a link to a private file at open time
  const swap = async () => {
    await fs.rm(path.join(root, "a.luau"));
    await fs.symlink(path.join(outside, "secret.txt"), path.join(root, "a.luau"));
  };
  await assert.rejects(readFileNoFollow(path.join(root, "a.luau"), 1000, { noOpenFlag: true, afterCheck: swap }), { code: "ECHANGED" });
});

test("readFileNoFollow: a file that grows past the limit after the check is refused, not read whole", async () => {
  const root = await tmp("grow");
  const f = path.join(root, "big.luau");
  await fs.writeFile(f, "x".repeat(100));
  await assert.rejects(readFileNoFollow(f, 500, { afterCheck: () => fs.appendFile(f, "y".repeat(5000)) }), { code: "EFBIG" });
  assert.equal((await readFileNoFollow(f, 10_000)).length, 5100);
});

// ---- 2. ignore rules can't be bypassed through git history ----

test(".playermindignore also applies when a git revision is read (compare / impact)", async (t) => {
  if (spawnSync("git", ["--version"]).status !== 0) return t.skip("git not installed");
  const root = await tmp("gitignore");
  const git = (...a: string[]) => spawnSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "-c", "core.hooksPath=/dev/null", ...a], { cwd: root });
  git("init", "-q");
  await write(root, "src/server/Main.server.luau", "local a = 1\n");
  await write(root, "src/server/Private/Hidden.server.luau", "local b = 2\n");
  await write(root, ".playermindignore", "src/server/Private/\n");
  git("add", "-A");
  assert.equal(git("commit", "-q", "-m", "c").status, 0);
  const snap = await sourcesFromGit(root, "HEAD", [], 1_000_000);
  assert.deepEqual(snap.files.map((f) => f.path).filter((p) => p.endsWith(".luau")), ["src/server/Main.server.luau"]);
});

// ---- 3. running the creator's test commands ----

test("test commands can't run in a folder that is a link out of the project", async (t) => {
  if (!posix) return t.skip("symlinks need admin rights on Windows");
  const root = await tmp("cwd");
  const outside = await tmp("cwd-out");
  await fs.mkdir(path.join(root, "tests"));
  await fs.symlink(outside, path.join(root, "linked"));
  assert.equal(testCwd(root, "tests"), await fs.realpath(path.join(root, "tests")));
  assert.throws(() => testCwd(root, "linked"), /outside the project/);
  assert.throws(() => testCwd(root, "../x"), /traversal/);
  const r = await runTestCommand(root, { name: "t", command: [process.execPath, "-e", "0"], cwd: "linked" });
  assert.equal(r.passed, false);
  assert.equal(r.exitCode, null);
  assert.match(r.outputTail, /not started/);
});

test("a cancelled request stops its test command", async () => {
  const root = await tmp("abort");
  const ac = new AbortController();
  const started = Date.now();
  const p = runTestCommand(root, { name: "slow", command: [process.execPath, "-e", "setTimeout(() => {}, 60000)"], timeoutSec: 120 }, ac.signal);
  setTimeout(() => ac.abort(), 300);
  const r = await p;
  assert.ok(Date.now() - started < 20_000, "should stop long before the timeout");
  assert.equal(r.passed, false);
  assert.match(r.outputTail, /cancelled/);
});

test("test commands don't outlive playermind when it is terminated (they used to keep running forever)", async (t) => {
  if (!posix) return t.skip("POSIX signals");
  const dir = await tmp("orphan");
  const beat = path.join(dir, "beat.txt");
  const testsJs = path.join(REPO, ".test-build", "src", "checks", "tests.js");
  assert.ok(existsSync(testsJs), testsJs);
  // the "test command": writes a heartbeat every 100 ms for a minute
  const child = `let n=0;setInterval(()=>require("fs").writeFileSync(${JSON.stringify(beat)},String(++n)),100);setTimeout(()=>{},60000)`;
  const parent = `import(${JSON.stringify("file://" + testsJs)}).then((m) => m.runTestCommand(${JSON.stringify(dir)}, { name: "t", command: [process.execPath, "-e", ${JSON.stringify(child)}], timeoutSec: 600 }))`;
  const pm = spawn(process.execPath, ["-e", parent], { stdio: "ignore" });
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  for (let i = 0; i < 50 && !existsSync(beat); i++) await wait(100);
  assert.ok(existsSync(beat), "test command never started");
  pm.kill("SIGTERM");
  await new Promise((r) => pm.once("exit", r));
  await wait(400);
  const a = await fs.readFile(beat, "utf8");
  await wait(600);
  const b = await fs.readFile(beat, "utf8");
  assert.equal(a, b, "the test command is still running after playermind was terminated");
});

test("approval text says where, how long and with what rights a command runs", () => {
  const text = describeCommands([{ name: "unit", command: ["lune", "run", "tests"], cwd: "tests", timeoutSec: 60 }]);
  assert.match(text, /\["lune","run","tests"\] in "tests", stopped after 60 s/);
  assert.match(text, /without a shell/);
  assert.match(text, /NOT a sandbox/);
});

// ---- 4. call chains cut at the depth limit are reported, and the limit is configurable ----

/** a remote handler that hands `amount` down a chain of n functions before writing it */
function chainFiles(n: number): Record<string, string> {
  let mod = "local M = {}\n";
  for (let i = 1; i < n; i++) mod += `function M.f${i}(player, amount)\n  M.f${i + 1}(player, amount)\nend\n`;
  mod += `function M.f${n}(player, amount)\n  player.leaderstats.Coins.Value += amount\nend\nreturn M\n`;
  return {
    "src/shared/Chain.luau": mod,
    "src/server/Give.server.luau": 'local RS = game:GetService("ReplicatedStorage")\nlocal Chain = require(RS.Chain)\nRS:WaitForChild("Give").OnServerEvent:Connect(function(player, amount)\n  Chain.f1(player, amount)\nend)\n',
  };
}

test("a chain longer than the depth limit is reported as partial analysis instead of silently passing", async () => {
  const short = await project(chainFiles(4));
  const s = await short.analyze();
  assert.ok(s.findings.some((f) => f.rule === "integrity/unvalidated-remote-write"), "4 hops are within the default limit");
  assert.ok(!s.index.unknowns.some((u) => /followed for \d+ calls/.test(u)));

  const long = await project(chainFiles(10));
  const l = await long.analyze();
  assert.ok(!l.findings.some((f) => f.rule === "integrity/unvalidated-remote-write"));
  const note = l.index.unknowns.find((u) => /followed for 6 calls/.test(u));
  assert.ok(note, JSON.stringify(l.index.unknowns));
  assert.match(note!, /maxCallDepth/);

  const deep = await project(chainFiles(10), { maxCallDepth: 12 });
  const d = await deep.analyze();
  const hit = d.findings.find((f) => f.rule === "integrity/unvalidated-remote-write");
  assert.ok(hit, "found once the limit is raised");
  assert.ok(hit!.chain!.length >= 11);
  assert.ok(!d.index.unknowns.some((u) => /followed for \d+ calls/.test(u)));
});

test("mutually recursive functions end the search without a limit note", async () => {
  const e = await project({
    "src/shared/Loop.luau": "local M = {}\nfunction M.a(player, amount)\n  M.b(player, amount)\nend\nfunction M.b(player, amount)\n  M.a(player, amount)\nend\nreturn M\n",
    "src/server/Go.server.luau": 'local RS = game:GetService("ReplicatedStorage")\nlocal Loop = require(RS.Loop)\nRS:WaitForChild("Go").OnServerEvent:Connect(function(player, amount)\n  Loop.a(player, amount)\nend)\n',
  });
  const r = await e.analyze();
  assert.ok(!r.findings.some((f) => f.rule === "integrity/unvalidated-remote-write"));
  assert.ok(!r.index.unknowns.some((u) => /followed for \d+ calls/.test(u)));
});

test("maxCallDepth is validated", () => {
  assert.equal(validateConfig({ maxCallDepth: 10 }).maxCallDepth, 10);
  for (const bad of [0, 33, 2.5, "8"]) assert.throws(() => validateConfig({ maxCallDepth: bad }), ConfigError);
});

// ---- 5. one bad file doesn't stop the scan ----

test("a script that can't be read during analysis is reported and the rest is still analysed", async () => {
  const files = [
    { path: "src/server/A.server.luau", kind: "luau" as const, sha256: "a".repeat(64), size: 10 },
    { path: "src/server/B.server.luau", kind: "luau" as const, sha256: "b".repeat(64), size: 10, text: 'game.Players.PlayerAdded:Connect(function(p) end)\n' },
  ];
  const pa = await analyzeProject("/nonexistent", files, { loadText: async () => { throw Object.assign(new Error("gone"), { code: "ENOENT" }); } });
  assert.equal(pa.analyses.length, 1);
  assert.equal(pa.index.stats.analysisFailed, 1);
  assert.ok(pa.index.unknowns.some((u) => /1 script\(s\) could not be analysed.*A\.server\.luau.*ENOENT/.test(u)), JSON.stringify(pa.index.unknowns));
});

test("modern Luau syntax is read without losing the finding around it", async () => {
  const e = await project({
    "src/server/Typed.server.luau": [
      "--!strict",
      "type Amount = number",
      "export type Reward<T> = { value: T, kind: \"coins\" | \"gems\" }",
      "local Remote = game:GetService(\"ReplicatedStorage\"):WaitForChild(\"Buy\")",
      "local label = `Bought {if true then 1 else 2} item{`s`}`",
      "local long = [==[ a ]] still a string ]==]",
      "@native",
      "local function clamp(x: number, lo: number, hi: number): number return math.clamp(x, lo, hi) end",
      "Remote.OnServerEvent:Connect(function(player: Player, amount: Amount)",
      "  local cost: number = (amount :: number) // 1",
      "  player.leaderstats.Coins.Value += amount",
      "end)",
    ].join("\n"),
  });
  const r = await e.analyze();
  assert.ok(r.findings.some((f) => f.rule === "integrity/unvalidated-remote-write"), JSON.stringify(r.findings.map((f) => f.rule)));
});

// ---- 6. honest labels ----

const fakeFinding = (status: Finding["provenance"]["status"], confidence: Finding["provenance"]["confidence"]): Finding =>
  ({ id: "x", rule: "r", title: "t", category: "integrity", severity: "high", profiles: [], scenario: "adversarial", evidence: "", provenance: { sources: [], method: "m", confidence, status }, level: "A-static", suggestedFix: "", retest: "" }) as Finding;

test("certainty: hypotheses are NOT_VERIFIED, low-confidence pattern matches are POTENTIAL", () => {
  assert.equal(certaintyOf(fakeFinding("hypothetical", "high")), "NOT_VERIFIED");
  assert.equal(certaintyOf(fakeFinding("inferred", "low")), "POTENTIAL");
  assert.equal(certaintyOf(fakeFinding("inferred", "medium")), "LIKELY");
  assert.equal(certaintyOf(fakeFinding("confirmed", "medium")), "LIKELY");
  assert.equal(certaintyOf(fakeFinding("confirmed", "high")), "CONFIRMED");
  assert.equal(certaintyOf(fakeFinding("observed", "low")), "CONFIRMED");
});

test("test status: PASS and FAIL only when something ran", () => {
  const run = (over: Partial<ExperimentRun>): ExperimentRun => ({ level: "A-static", outcome: "pass", status: "completed", observations: [], ...over }) as ExperimentRun;
  assert.equal(verificationOf(run({})).status, "NOT_VERIFIED", "a code contract is not a test");
  assert.equal(verificationOf(run({ level: "B-deterministic", outcome: "fail" })).status, "NOT_VERIFIED", "a calculation is not a test");
  const obs = (data: Record<string, unknown>) => ({ at: "", level: "B-deterministic" as const, source: "test:unit", summary: "", status: "confirmed" as const, data });
  assert.equal(verificationOf(run({ level: "B-deterministic", observations: [obs({ passed: true, exitCode: 0, timedOut: false })] })).status, "PASS");
  assert.equal(verificationOf(run({ level: "B-deterministic", observations: [obs({ passed: false, exitCode: 1, timedOut: false })] })).status, "FAIL");
  assert.equal(verificationOf(run({ level: "B-deterministic", observations: [obs({ passed: false, exitCode: null, timedOut: false })] })).status, "BLOCKED");
  assert.equal(verificationOf(run({ level: "C-live", status: "awaiting-observations", outcome: "not-run" })).status, "NOT_VERIFIED");
  assert.equal(verificationOf(run({ level: "C-live", status: "failed", outcome: "not-run" })).status, "BLOCKED");
  assert.equal(verificationOf(run({ level: "C-live", outcome: "pass" })).status, "NOT_VERIFIED");
  assert.equal(verificationOf(run({ level: "C-live", outcome: "pass", observations: [{ ...obs({}), status: "observed" }] })).status, "PASS");
});

// ---- 7. history ----

test("history: identical scans are stored once; new, gone and returning findings are told apart", async () => {
  const ok = 'local R = game:GetService("ReplicatedStorage"):WaitForChild("Buy")\nR.OnServerEvent:Connect(function(player, amount)\n  if typeof(amount) ~= "number" or amount ~= amount or amount < 1 or amount > 10 then return end\n  player.leaderstats.Coins.Value += amount\nend)\n';
  const bad = 'local R = game:GetService("ReplicatedStorage"):WaitForChild("Buy")\nR.OnServerEvent:Connect(function(player, amount)\n  player.leaderstats.Coins.Value += amount\nend)\n';
  const e = await project({ "src/server/Shop.server.luau": bad });
  await e.analyze();
  await e.analyze();
  assert.equal((await listSnapshots(e.ws)).length, 1, "an unchanged project adds no snapshot");
  await write(e.ws.root, "src/server/Shop.server.luau", ok);
  await e.analyze();
  let d = (await diffStored(e.ws))!;
  assert.ok(d.fixed.some((f) => f.rule === "integrity/unvalidated-remote-write"));
  assert.deepEqual(d.files.changed, ["src/server/Shop.server.luau"]);
  await write(e.ws.root, "src/server/Shop.server.luau", bad);
  await e.analyze();
  d = (await diffStored(e.ws))!;
  const back = d.returned.find((f) => f.rule === "integrity/unvalidated-remote-write");
  assert.ok(back, "a finding that was fixed and is back is a regression");
  assert.equal(back!.certainty, "LIKELY");
  // the snapshot holds no source text
  const raw = await fs.readFile(path.join(e.ws.p("history"), (await fs.readdir(e.ws.p("history")))[0]!), "utf8");
  assert.ok(!raw.includes("leaderstats.Coins.Value +="));
  assert.equal(await clearHistory(e.ws), 3);
  assert.equal((await listSnapshots(e.ws)).length, 0);
});

test("history: a linked history folder is refused like the rest of .playermind", async (t) => {
  if (!posix) return t.skip("symlinks need admin rights on Windows");
  const e = await project({ "src/server/A.server.luau": "local a = 1\n" });
  const outside = await tmp("hist-out");
  await fs.symlink(outside, e.ws.p("history"));
  await assert.rejects(e.analyze(), /must be a real folder/);
});

// ---- 8. player agents ----

const src = { file: "src/shared/Config.luau", lineStart: 1, lineEnd: 1 };
const item = (name: string, cost: number, effect?: { kind: "multiplier" | "income"; value: number }, cat = "Upgrades") => ({ path: `${cat}.${name}.Price`, name, cost, source: src, ...(effect ? { effect: { ...effect, key: "x" } } : {}) });

test("agents: every decision is logged with a reason, and results are deterministic", async () => {
  const profiles = BUILTIN_PROFILES;
  assert.ok(profiles.length >= 6);
  const model: EconomyModel = { currency: "Coins", startingAmount: 0, rewardPerAction: 1, items: [item("Click", 50, { kind: "multiplier", value: 2 }), item("Dropper", 200, { kind: "income", value: 2 }), item("Castle", 1_000_000, undefined, "Zones")], confidence: "high", notes: [] };
  const a = runAgents(model, profiles);
  const b = runAgents(model, profiles);
  assert.deepEqual(a, b);
  assert.equal(a.modelOnly, true);
  assert.match(a.disclaimer, /not gameplay/);
  for (const r of a.agents) for (const d of r.decisions) assert.ok(d.reason.length > 0, `${r.agent}: ${d.detail}`);
  const beginner = a.agents.find((x) => x.agent === "beginner")!;
  assert.equal(beginner.end, "quit", "at 20 actions/min the 200-coin dropper is 5 min away, past 3 x 60 s of patience");
  assert.ok(beginner.problems.some((p) => p.kind === "quit-point" && /Dropper \(200\) would take 5 min/.test(p.text)));
  assert.equal(beginner.result, "not-met");
});

test("agents: no way to earn is a softlock; the exploit tester finds a sell loop and a free power-up", async () => {
  const profiles = BUILTIN_PROFILES;
  // nothing earns at all: that's a gap in what could be read, not a softlock
  const none0 = runAgents({ startingAmount: 0, items: [item("Sword", 10)], confidence: "high", notes: [] }, profiles);
  const c0 = none0.agents.find((x) => x.agent === "competitive")!;
  assert.equal(c0.result, "not-applicable");
  assert.equal(c0.problems.length, 0);
  // a real softlock: the starting money buys a hat that earns nothing, and the dropper is out of reach for good
  const trap = runAgents({ startingAmount: 100, items: [item("Hat", 60), item("Dropper", 80, { kind: "income", value: 5 })], confidence: "high", notes: [] }, profiles);
  assert.ok(trap.agents.find((x) => x.agent === "beginner")!.problems.some((p) => p.kind === "softlock" && /Hat/.test(p.text)));
  assert.equal(trap.agents.find((x) => x.agent === "competitive")!.end, "owns-everything", "the optimiser buys the dropper first and never gets stuck");
  // an uncertain model: problems are withheld, not shown
  const shaky = runAgents({ startingAmount: 100, items: [item("Hat", 60), item("Dropper", 80, { kind: "income", value: 5 })], confidence: "medium", notes: [] }, profiles);
  assert.ok(shaky.withheld && shaky.withheld.leads.some((l) => l.kind === "softlock"));
  assert.ok(shaky.agents.every((a) => a.problems.length === 0));
  const obby = runAgents({ startingAmount: 100, items: [item("Hat", 60), item("Dropper", 80, { kind: "income", value: 5 })], confidence: "high", notes: [] }, profiles, { gameType: "obby" });
  assert.match(obby.withheld!.reason, /obby/);
  const loop = runAgents({ startingAmount: 0, rewardPerAction: 1, items: [item("Pet", 100), item("Boost", 0, { kind: "multiplier", value: 3 })], confidence: "high", notes: [], extras: { paid: [], odds: [], sells: [{ path: "Pets.Pet.Sell", name: "Pet", sell: 150, cost: 100, source: src }] } }, profiles);
  const ex = loop.agents.find((x) => x.agent === "exploit-tester")!;
  assert.equal(ex.result, "not-met");
  assert.ok(ex.problems.some((p) => /sells for 150 but costs 100/.test(p.text)));
  assert.ok(ex.problems.some((p) => /Boost costs 0/.test(p.text)));
  const none = runAgents(null, profiles);
  assert.equal(none.agents.length, 0);
  assert.match(none.missing!, /No prices or rewards/);
});

// ---- 9. found during the audit: a profile file could leak the start of any readable file ----

test("a custom profile that links to a private file is refused without quoting its content", async (t) => {
  if (!posix) return t.skip("symlinks need admin rights on Windows");
  const e = await project({ "src/server/A.server.luau": "local a = 1\n" });
  const outside = await tmp("leak");
  await fs.writeFile(path.join(outside, "token.txt"), "TOP-SECRET-TOKEN-abc123");
  await fs.symlink(path.join(outside, "token.txt"), e.ws.p("profiles", "evil.json"));
  const { errors } = await loadProfiles(e.ws);
  assert.equal(errors.length, 1);
  assert.doesNotMatch(errors.join("\n"), /TOP-SECRET/);
  // a broken profile file of the project's own is reported without its content too
  await fs.rm(e.ws.p("profiles", "evil.json"));
  await fs.writeFile(e.ws.p("profiles", "broken.json"), "SECRET-ISH not json");
  const again = await loadProfiles(e.ws);
  assert.doesNotMatch(again.errors.join("\n"), /SECRET-ISH/);
});
