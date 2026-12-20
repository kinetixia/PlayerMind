import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { PassThrough } from "node:stream";
import { fixture, REPO, write } from "./helpers.js";
import { Engine } from "../src/engine.js";
import { compare, judge, snapshot } from "../src/compare/index.js";
import { opImpact, opMap } from "../src/ops-intel.js";
import { matchFindings } from "../src/compare/findings.js";
import { opStatus, opFriction, opQuery } from "../src/ops.js";
import { opMetrics, aggregateMetrics } from "../src/metrics.js";
import { readInstances } from "../src/scan/xml.js";
import { parseRojoProject, instancePathFor } from "../src/scan/rojo.js";
import { simulateEconomy, applyOverrides } from "../src/economy/simulate.js";
import { forecast } from "../src/economy/forecast.js";
import { economyIntel } from "../src/economy/intel.js";
import { runAgents } from "../src/agents/index.js";
import { BUILTIN_PROFILES } from "../src/profiles/index.js";
import { parseArgs } from "../src/cli.js";
import { handle, serve } from "../src/mcp/server.js";
import { trustTests, testsHash } from "../src/checks/trust.js";
import { validateConfig } from "../src/workspace.js";
import type { EconomyModel } from "../src/types.js";

const source = { file: "Items.luau", lineStart: 1, lineEnd: 1 };
const model: EconomyModel = {
  rewardPerAction: 1, startingAmount: 0, confidence: "high", notes: [],
  items: [10, 20, 60].map((cost, i) => ({
    name: "Tier" + i, path: "T" + i, cost, source,
    effect: i < 2 ? { kind: "multiplier", value: 2, key: "Multiplier" } : undefined,
  })),
};
const profile = { ...BUILTIN_PROFILES[0]!, params: { actionsPerMinute: 60, patienceSeconds: 100, sessionMinutes: 1 } };
const request = { journeyId: "J-first-upgrade", profileId: "first-time" };
const temporary = () => fs.mkdtemp(path.join(os.tmpdir(), "pm-update-"));
async function engine(name?: string) {
  const e = new Engine(name ? await fixture(name) : await temporary());
  await e.ws.init();
  return e;
}
const file = "src/shared/Config.luau";
const xml = `<?xml version="1.0"?>
<roblox version="4">
<Item class="ScreenGui"><Properties><string name="Name">HUD</string></Properties>
<Item class="ImageButton"><Properties><string name="Name">Shop &amp; Pets</string></Properties></Item>
<Item class="Frame"><Properties><bool name="Visible">false</bool></Properties>
<Item class="TextButton"><Properties><string name="Name">Hidden</string></Properties></Item></Item>
<Item class="LocalScript"><Properties><ProtectedString name="Source"><![CDATA[<Item class="TextButton">PRIVATE</Item>]]></ProtectedString></Properties></Item>
</Item>
<!-- <Item class="TextButton" /> -->
<Item class="RemoteEvent"><Properties><string name="Name">Spin</string></Properties></Item>
<Item class="Part"><Properties><string name="Name">Checkpoint3</string></Properties></Item>
</roblox>`;

test("XML exports preserve provenance, hierarchy and visibility and ignore script text", () => {
  const result = readInstances("world.rbxlx", xml);
  assert.deepEqual(result.summary, { file: "world.rbxlx", parts: 1, entries: 1, hiddenControls: 1, scripts: 1, instances: 7 });
  const button = result.mechanics.find((m) => m.kind === "ui-entry")!;
  assert.equal(button.provenance.sources[0]!.lineStart, 4);
  assert.equal(button.provenance.sources[0]!.instancePath, "HUD.Shop & Pets");
  assert.equal(result.mechanics.find((m) => m.kind === "checkpoint")?.provenance.status, "inferred");
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE|Hidden/);
});

test("XML is opt-in. Exports enter journeys, history, maps and comparisons. Invalid inputs stay partial", async () => {
  const e = await engine();
  await write(e.ws.root, "world.rbxlx", xml);
  assert.equal((await e.analyze()).index.xml, undefined);
  await write(e.ws.root, ".playermind/config.json", '{"readXml":true}');
  const a = await e.analyze();
  assert.ok(a.journeys.some((j) => j.id === "J-onboarding"));
  assert.ok(a.recorded?.files["world.rbxlx"]);
  assert.match((await opMap(e.ws.root, { file: "world.rbxlx" })).text, /HUD.Shop & Pets/);
  assert.match((await opMap(e.ws.root, { remote: "Spin" })).text, /Spin/);
  const local = await snapshot(e, "WORKTREE");
  assert.deepEqual(local.pa.index.xml, a.index.xml);
  await write(e.ws.root, "bad.rbxmx", "<!DOCTYPE x><roblox/>");
  const cmp = await compare(e, { baseline: "WORKTREE", metric: "mechanicsCount", expect: "no-change" });
  assert.equal(cmp.verdict, "cannot-determine");
  assert.match(cmp.reasoning, /bad.rbxmx/);
  assert.throws(() => readInstances("bad.rbxmx", "<roblox><Item></roblox>"));
  assert.throws(() => readInstances("bad.rbxmx", "<roblox>" + "<Item class='Part'>".repeat(150)));
});

test("multipliers inferred from server tokens affect timelines, payback, and agent decisions", async () => {
  const e = await engine();
  await write(e.ws.root, file, "return { ClickReward = 1, Upgrades = {{Price=10,Multiplier=2},{Price=20,Multiplier=2},{Price=60}} }");
  await write(e.ws.root, "src/server/Shop.server.luau", "-- ClickMultiplier = math.max(ClickMultiplier, item.Multiplier)\nClickMultiplier *= upgrade.Multiplier\n");
  await write(e.ws.root, "src/client/Gui.client.luau", "ClickMultiplier = math.max(ClickMultiplier, item.Multiplier)");
  const m = (await e.analyze()).index.economy!;
  assert.equal(m.multiplierMode, "stack");
  assert.equal(m.multiplierEvidence?.[0]?.source.lineStart, 2);
  assert.deepEqual(simulateEconomy(m, profile).schedule.map((s) => s.atSecond), [10, 20, 35]);
  const intel = economyIntel(m, [profile]);
  assert.equal(intel.items[1]?.paybackSeconds, 10);
  assert.equal(intel.profiles[0]?.strategies[0]?.incomeAtSessionEnd, 4);
  assert.equal(runAgents(m, [profile]).agents[0]?.metrics.incomePerSecondAtEnd, 4);
  await write(e.ws.root, "src/server/Other.server.luau", "coinMultiplier = math.max(coinMultiplier, item.Multiplier)");
  const conflict = (await e.analyze()).index.economy!;
  assert.equal(conflict.multiplierMode, "highest");
  assert.match(conflict.notes.join(" "), /Conflicting/);
  assert.equal(simulateEconomy(conflict, profile).schedule.at(-1)?.atSecond, 50);
  await write(e.ws.root, ".playermind/config.json", '{"multiplierMode":"stack"}');
  assert.equal((await e.analyze()).index.economy?.multiplierMode, "stack");
  assert.throws(() => validateConfig({ multiplierMode: "multiply" }));
});

test("free starter income works without an earning action and passive income can arrive first", () => {
  const m: EconomyModel = { ...model, rewardPerAction: undefined, items: [
    { name: "Free", path: "free", cost: 0, source, effect: { kind: "income", value: 2, key: "Income" } },
    model.items[0]!,
  ] };
  assert.deepEqual(simulateEconomy(m, profile).schedule.map((s) => s.atSecond), [0, 5]);
  assert.equal(simulateEconomy(m, profile).secondsToFirstReward, 1);
  assert.equal(forecast(m, profile).baseline.chanceOfAll, 1);
  assert.equal(economyIntel(m, [profile]).profiles[0]?.allItemsAt, 5);
  assert.equal(simulateEconomy({ ...model, passiveIncomePerSecond: 1 }, { ...profile, params: { ...profile.params, actionsPerMinute: 5 } }).secondsToFirstReward, 1);
});

test("drop percentiles for 1% odds and a full session of 60 independent draws", () => {
  const odds = [{ group: "Pets", price: 1, source, entries: [{ name: "Cat", path: "c", weight: 99 }, { name: "Dragon", path: "d", weight: 1 }] }];
  const m = { ...model, extras: { paid: [], sells: [], odds } };
  const drop = economyIntel(m, [profile]).odds[0]!;
  assert.deepEqual(drop.opens, { p50: 69, p90: 230, p95: 299 });
  assert.ok(Math.abs(drop.session[0]!.chance - (1 - 0.99 ** 60)) < 1e-12);
  const sampled = forecast(m, profile, { trials: 10000, seed: 33, spread: 0 });
  assert.ok(Math.abs(sampled.baseline.drops[0]!.chanceInSession - drop.session[0]!.chance) < 0.02);
});

test("a rare entry beyond the first sixty counts, including price changes in a variant", async () => {
  const e = await engine();
  const weights = Array.from({ length: 60 }, (_, i) => `Pet${i}=1000000`);
  await write(e.ws.root, file, `return {ClickReward=1,Eggs={Basic={Price=20,Weights={${weights.join(",")},Rare=1}}}}`);
  const m = (await e.analyze()).index.economy!;
  assert.equal(m.extras!.odds[0]!.entries.length, 61);
  const r = economyIntel(m, [profile]).odds[0]!;
  assert.equal(r.rarest.name, "Rare");
  assert.ok(r.rarest.chance > 0 && r.rarest.chance < 1e-6);
  assert.equal(applyOverrides(m, { "Eggs.Basic.Price": 2 }).extras!.odds[0]!.price, 2);
  assert.equal(m.extras!.odds[0]!.price, 20);
});

test("forecasts are paired, reproducible, bounded and do not modify their inputs", () => {
  const opts = { seed: 7, trials: 150, spread: 0, set: { T0: 5 } };
  const r = forecast(model, profile, opts);
  assert.deepEqual(r.baseline.secondsToFirst, { p10: 10, p50: 10, p90: 10 });
  assert.equal(r.variant?.secondsToFirst?.p90, 5);
  assert.equal(model.items[0]?.cost, 10);
  assert.deepEqual(forecast(model, profile, opts), r);
  const paired = forecast(model, profile, { set: { T0: 10 } });
  assert.deepEqual(paired.baseline, paired.variant);
  assert.throws(() => forecast(model, profile, { trials: 10001 }));
  assert.throws(() => forecast(model, profile, { seed: 2.5 }));
  assert.throws(() => forecast(model, profile, { spread: -1 }));
});

test("an ambiguous item path requires a file-qualified override", () => {
  const duplicate = { ...model.items[0]!, source: { ...source, file: "Shop.luau" } };
  const m = { ...model, items: [...model.items, duplicate] };
  assert.throws(() => applyOverrides(m, { T0: 1 }), /ambiguous/);
  assert.equal(applyOverrides(m, { "Shop.luau:T0": 1 }).items[0]?.source.file, "Shop.luau");
});

const csv = '\ufeff"cohort",players,d1,d7,d30,sessions,session_seconds,J-onboarding,J-first-upgrade\r\n2026-01-01,10,5,4,,12,720,8,4\r\n2026-01-02,90,9,,,108,6480,82,41\r\n';
test("cohorts weight each denominator separately, with omitted days distinct from zero", () => {
  const r = aggregateMetrics(csv, new Set(["J-onboarding"]));
  assert.deepEqual(r.retention.map((d) => [d.eligible, d.rate]), [[100, 0.14], [10, 0.4], [0, null]]);
  assert.equal(r.meanSessionSeconds, 60);
  assert.equal(r.steps[1]?.lossRate, 0.5);
  assert.equal(r.steps[1]?.available, false);
  assert.equal(aggregateMetrics("cohort,players,d1\n2026-01-01,5,0", new Set()).retention[0]?.rate, 0);
});

test("metrics reject individual records, impossible counts, duplicate dates and increasing funnels", () => {
  for (const bad of ["cohort,players,user_id\n2026-02-01,2,PRIVATE", "cohort,players,d1\n2026-02-30,2,1", "cohort,players,d1\n2026-02-01,2,3", "cohort,players,J-onboarding,J-shop\n2026-02-01,2,1,2", "cohort,players,d1\n2026-02-01,1,1\n2026-02-01,1,0"]) {
    assert.throws(() => aggregateMetrics(bad, new Set()), (e: Error) => !e.message.includes("PRIVATE"));
  }
});

test("metrics accept only a dedicated local filename, with no symlink escape", async () => {
  const e = await engine("simulator");
  await write(e.ws.root, ".playermind/imports/test.csv", csv);
  assert.match((await opMetrics(e.ws.root, "test.csv")).text, /14.00%/);
  await assert.rejects(opMetrics(e.ws.root, "../test.csv"));
  await assert.rejects(opMetrics(e.ws.root, "secretcredentials.csv"));
  if (process.platform !== "win32") {
    await fs.symlink(e.ws.p("imports", "test.csv"), e.ws.p("imports", "link.csv"));
    await assert.rejects(opMetrics(e.ws.root, "link.csv"));
  }
});

test("adding a script, changing analysis settings or deleting a source invalidates old results", async () => {
  const e = await engine("simulator");
  await e.experiment(request);
  await write(e.ws.root, "src/shared/New.luau", "return 1");
  assert.equal((await e.experiment(request)).reused, false);
  assert.equal((await e.experiment(request)).reused, true);
  await write(e.ws.root, ".playermind/config.json", '{"maxCallDepth":10}');
  assert.equal((await e.experiment(request)).reused, false);
  await fs.unlink(path.join(e.ws.root, "src/shared/New.luau"));
  assert.equal((await e.memory()).stale.length, 1);
});

test("changing bytes with the same size and restored mtime invalidates the warm cache", async () => {
  const e = await engine("simulator");
  const config = path.join(e.ws.root, file);
  const original = await fs.readFile(config, "utf8");
  const date = new Date("2024-01-01");
  await fs.utimes(config, date, date);
  await e.analyze();
  await fs.writeFile(config, original.replace("Price = 50,", "Price = 40,"));
  await fs.utimes(config, date, date);
  assert.equal((await e.analyze()).index.economy?.items[0]?.cost, 40);
});

test("approved commands always execute even if there is an identical cached economy run", async () => {
  const e = await engine("simulator");
  const tests = [{ name: "check", covers: ["first-upgrade"], command: [process.execPath, "-e", "process.exit(0)"] }];
  await write(e.ws.root, ".playermind/config.json", JSON.stringify({ tests }));
  await trustTests(e.ws.root, tests, await testsHash(e.ws.root, tests));
  await e.experiment(request);
  const result = await e.experiment({ ...request, allowExec: true });
  assert.equal(result.reused, false);
  assert.equal(result.run.metrics.testsPassed, 1);
});

test("a hypothesis cannot be supported when one of the requested profiles has no value", () => {
  const row = { journeyId: "J-first-upgrade", profileId: "casual", metric: "secondsToFirstItem", baseline: 5, variant: 2 };
  assert.equal(judge([row, { ...row, profileId: "other", variant: null }], "decrease").verdict, "cannot-determine");
});

test("status and impact retain the consumers of deleted modules and scope git snapshots to the project", async () => {
  const dir = await temporary();
  const root = path.join(dir, "place");
  await write(dir, "outside.luau", "return 1");
  await write(root, "default.project.json", '{"tree":{"$className":"DataModel","ReplicatedStorage":{"$path":"src/shared"}}}');
  await write(root, "src/shared/Shop.luau", "local X = require(script.Parent.Items)\nreturn X");
  await write(root, "src/shared/Items.luau", "return {}");
  await write(root, "src/shared/Metadata.json", "{}");
  await write(root, "src/shared/Reads.luau", "return require(script.Parent.Metadata)");
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.invalid", ...args], { cwd: dir });
  git("init", "-q");
  git("add", ".");
  git("commit", "-qm", "base");
  const e = new Engine(root);
  await e.ws.init();
  const snap = await snapshot(e, "HEAD");
  assert.equal(snap.files.some((f) => f.path.includes("outside")), false);
  assert.equal(snap.pa.index.requires.find((r) => r.from.endsWith("Reads.luau"))?.status, "resolved");
  assert.match((await e.analyze()).index.revision!, /^[a-f0-9]{12}$/);
  await fs.unlink(path.join(root, "src/shared/Items.luau"));
  assert.equal(((await opStatus(root)).data as { changed: number }).changed, 1);
  const impact = (await opImpact(root)).data as { reach: string[]; removed: string[] };
  assert.match((await e.analyze()).index.revision!, /\+dirty$/);
  assert.deepEqual(impact.removed, ["src/shared/Items.luau"]);
  assert.ok(impact.reach.includes("src/shared/Shop.luau"));
});

test("Rojo handles null, depth limits and root mappings without quoting malformed project text", () => {
  assert.ok(parseRojoProject("a", "null").errors.length);
  assert.doesNotMatch(parseRojoProject("a", "PRIVATE").errors.join(" "), /PRIVATE/);
  assert.ok(parseRojoProject("a", '{"tree":' + '{"X":'.repeat(500) + "{}" + "}".repeat(501)).errors.length);
  assert.equal(instancePathFor("Item.luau", [{ fsPath: "", instancePath: "Server" }]), "Server.Item");
});

test("DataStore protection follows local callback tables and keeps unrelated same-name functions apart", async () => {
  const e = await engine();
  const helper = 'local store = game:GetService("DataStoreService"):GetDataStore("x")\nlocal function save() store:SetAsync("a",1) end\n';
  await write(e.ws.root, "a.server.luau", helper + "local callbacks = { onExit = save }\npcall(callbacks.onExit)");
  await write(e.ws.root, "b.server.luau", helper + "save()");
  const failures = async () => (await e.analyze()).findings.filter((f) => f.rule === "data/unprotected-datastore-call").map((f) => f.provenance.sources[0]!.file);
  assert.deepEqual(await failures(), ["b.server.luau"]);
  await write(e.ws.root, "b.server.luau", helper + "pcall(save); save()");
  assert.deepEqual(await failures(), ["b.server.luau"]);
});

test("reports distinguish aborted live runs from observations and redact notes", async () => {
  const e = await engine("simulator");
  const { run } = await e.experiment({ ...request, level: "C" });
  const closed = await e.finishRun(run.id, "not-run", 'token="sensitive-value"', { access_token: "do-not-store", points: 2 });
  assert.equal(closed.metrics.access_token, "[REDACTED]");
  assert.equal(closed.metrics.points, 2);
  assert.doesNotMatch(JSON.stringify(closed), /sensitive-value/);
  await opFriction(e.ws.root);
  const html = await fs.readFile(e.ws.p("reports", "latest.html"), "utf8");
  assert.match(html, /type="search" id="f-search"/);
  assert.match(html, /id="f-severity"/);
  assert.deepEqual([...html.matchAll(/class="mini sev-[^"]+" style="[^"]+" href="#([^"]+)"/g)].map((m) => m[1]),
    [...html.matchAll(/<article class="part [^"]+" id="([^"]+)"/g)].map((m) => m[1]));
  assert.match(html, /Nothing on this page was seen in a running game/);
  assert.doesNotMatch(html, /upgrades that raise income are not modelled/);
});

test("MCP ignores tool notifications, targets cancellations by id and recovers after oversized input", async () => {
  const root = await temporary();
  const input = new PassThrough();
  const output = new PassThrough();
  let replies = "";
  output.on("data", (chunk) => { replies += chunk; });
  const done = serve(root, input, output);
  const init = { jsonrpc: "2.0", method: "tools/call", params: { name: "playermind_init" } };
  assert.equal(await handle({ ...init, jsonrpc: "2.0" }, root), null);
  input.write(JSON.stringify({ ...init, id: 5 }) + "\n");
  input.write('{"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":5}}\n');
  input.write(" ".repeat(2_100_000));
  input.write(" ".repeat(2_100_000) + "\n");
  input.end('{"jsonrpc":"2.0","id":6,"method":"ping"}\n');
  await done;
  await assert.rejects(fs.access(path.join(root, ".playermind")));
  assert.match(replies, /message too large/);
  assert.match(replies, /"id":6/);
});

test("forecast and metrics work through the bundled CLI and MCP schemas", async () => {
  const e = await engine("simulator");
  await write(e.ws.root, ".playermind/imports/data.csv", csv);
  const cli = (...args: string[]) => JSON.parse(execFileSync(process.execPath, [path.join(REPO, "dist/cli.js"), ...args, "--root", e.ws.root, "--json"], { encoding: "utf8" }));
  assert.equal(cli("metrics", "data.csv").players, 100);
  assert.equal(cli("forecast", "--trials", "30", "--spread", "0").baseline.secondsToFirst.p50, 150);
  const call = (name: string, args: object) => handle({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }, e.ws.root);
  assert.match(JSON.stringify(await call("playermind_metrics", { file: "data.csv" })), /14.00%/);
  assert.match(JSON.stringify(await call("playermind_forecast", { trials: 30, spread: 0 })), /150 \/ 150 \/ 150/);
  assert.match(JSON.stringify(await call("playermind_forecast", { trials: 0.5 })), /must be an integer/);
  assert.equal(parseArgs(["history", "--clear=false"]).flags.clear, false);
  assert.equal(parseArgs(["experiment", "--allow-exec=false"]).flags["allow-exec"], false);
});

test("session benchmark leaves the original workspace, source and timestamps untouched", async () => {
  const e = await engine("simulator");
  await write(e.ws.root, ".playermind/keep.txt", "original");
  const script = (await e.analyze()).index.files.find((f) => f.kind === "luau")!;
  const scriptPath = path.join(e.ws.root, script.path);
  const old = await fs.stat(scriptPath);
  const output = execFileSync(process.execPath, [path.join(REPO, "scripts", "simulate.mjs"), e.ws.root], { encoding: "utf8", timeout: 30000 });
  const result = JSON.parse(output).results[0];
  assert.ok(result.runs.length > 0);
  assert.ok(result.runs.every((r: { level: string }) => /^[AB]-/.test(r.level)));
  assert.equal(Number(result.verify.rerun), result.runs.length);
  assert.equal(await fs.readFile(e.ws.p("keep.txt"), "utf8"), "original");
  assert.equal((await fs.stat(scriptPath)).ctimeMs, old.ctimeMs);
  assert.equal((await e.listRuns()).length, 0);
});

test("finding matches preserve duplicates and ignore line movement within a file", () => {
  const at = (n: number) => ({ rule: "r", title: "title", id: "F" + n, at: "Items.luau:" + n });
  const result = matchFindings([at(1), at(2), at(3)], [at(2), at(9)]);
  assert.equal(result.persisting.length, 2);
  assert.equal(result.gone.length, 1);
  assert.notEqual(result.gone[0]!.id, "F2");
  assert.equal(result.introduced.length, 0);
  assert.equal(matchFindings([at(1)], [{ ...at(4), at: "Other.luau:4" }]).introduced.length, 1);
});

test("an incomplete scan cannot claim a fix or a passing experiment", async () => {
  const e = await engine("simulator");
  await write(e.ws.root, "src/shared/Removed.luau", "return require(script.Parent.DoesNotExist)");
  const first = await e.analyze();
  assert.ok(first.findings.some((f) => f.rule === "reference/unresolved-require"));
  await fs.unlink(path.join(e.ws.root, "src/shared/Removed.luau"));
  await write(e.ws.root, "separate/broken.project.json", "{");
  const v = await e.verify();
  assert.ok(v.partial.length);
  assert.ok(v.unverified.length);
  assert.equal(v.resolved.length, 0);
  assert.notEqual((await e.experiment(request)).run.outcome, "pass");
});

test("a single analysis serves every stale offline experiment during verification", async () => {
  const e = await engine("simulator");
  await e.experiment(request);
  await e.experiment({ ...request, profileId: "casual" });
  await write(e.ws.root, "added.luau", "return {}");
  let scans = 0;
  const analyze = e.analyze.bind(e);
  e.analyze = (opts) => { scans++; return analyze(opts); };
  assert.equal((await e.verify()).rerun.length, 2);
  assert.equal(scans, 1);
});

test("query notices new files and the cache recovers from malformed entries", async () => {
  const e = await engine("simulator");
  await e.analyze();
  const cachePath = e.ws.p("cache", "files.json");
  const cache = JSON.parse(await fs.readFile(cachePath, "utf8"));
  for (const key of Object.keys(cache.analyses)) cache.analyses[key] = {};
  await fs.writeFile(cachePath, JSON.stringify(cache));
  await write(e.ws.root, "new.luau", "local Tutorial = true\nreturn Tutorial");
  const hits = (await opQuery(e.ws.root, { file: "new.luau" })).data as unknown[];
  assert.ok(hits.length);
  assert.ok((await e.analyze()).index.economy?.items.length);
});

test("Studio plans count tools without player names and only record numeric leaderstats", async () => {
  const e = await engine("simulator");
  const { plan } = await e.experiment({ ...request, level: "C" });
  const probes = plan!.steps.flatMap((step) => step.probe ? [step.probe] : []);
  assert.equal(probes.filter((probe) => probe.includes('IsA("Tool")')).length, 2);
  assert.ok(probes.some((probe) => probe.includes('IsA("NumberValue")')));
  assert.doesNotMatch(probes.join("\n"), /ValueBase|UserId|player\.Name|:Destroy|\.Value\s*=/);
});

test("nested ignores, negations and mixed-case private paths stay out of the scan", async () => {
  const e = await engine();
  await write(e.ws.root, "src/.gitignore", "sub/**/skip*.luau\n!sub/skipKeep.luau\n");
  await write(e.ws.root, "src/sub/skipMe.luau", "return 1");
  await write(e.ws.root, "src/sub/skipKeep.luau", "return 2");
  await write(e.ws.root, "src/sub/deep/skipMe.luau", "return 3");
  await write(e.ws.root, "src/PrivateCredentials.luau", "return 4");
  await write(e.ws.root, "src/.ENV.local/settings.luau", "return 5");
  await write(e.ws.root, "src/other/skipMe.luau", "return 6");
  const { index } = await e.analyze();
  assert.deepEqual(index.files.map((f) => f.path), ["src/other/skipMe.luau", "src/sub/skipKeep.luau"]);
});
