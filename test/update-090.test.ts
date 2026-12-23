import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { PassThrough } from "node:stream";
import { Engine } from "../src/engine.js";
import { opMatrix } from "../src/matrix.js";
import { opGate, assess } from "../src/gate.js";
import { opQuery } from "../src/ops.js";
import { handle, serve } from "../src/mcp/server.js";
import { verificationOf } from "../src/report/verdict.js";
import { trustTests, testsHash } from "../src/checks/trust.js";
import { fixture, REPO, write } from "./helpers.js";

type Ctx = import("node:test").TestContext;
async function setup(t: Ctx, source = "simulator") {
  const root = await fixture(source);
  t.after(() => fs.rm(root, { force: true, recursive: true }));
  const engine = new Engine(root);
  await engine.ws.init();
  return engine;
}

const pair = { journeyId: "J-first-upgrade", profileId: "first-time" };
const matrix = async (e: Engine, opts = {}) => (await opMatrix(e.ws.root, opts)).data as {
  rows: { profile: string; journey: string; estimate: string; studio: string; tests: string; firstItemSeconds: number | null }[];
  report: string; warnings: string[];
};
const mcp = async (e: Engine, name: string, args: object = {}) =>
  await handle({ jsonrpc: "2.0", method: "tools/call", id: 2, params: { name: "playermind_" + name, arguments: args } }, e.ws.root) as {
    result?: { content: { text: string }[]; isError?: boolean }; error?: { code: number }
  };
async function reply(e: Engine, name: string, args = {}) {
  const { result } = await mcp(e, name, args);
  assert.ok(result && !result.isError);
  return result.content[0]!.text;
}
const cli = (e: Engine, ...args: string[]) => spawnSync(process.execPath, [join(REPO, "dist/cli.js"), ...args, "--root", e.ws.root],
  { encoding: "utf8", env: { ...process.env, PLAYERMIND_OFFLINE: "1" } });

test("MCP overview retains evidence, offers full analysis and highlights partial input", async (t) => {
  const e = await setup(t);
  const a = await reply(e, "analyze");
  const b = await reply(e, "analyze", { full: true });
  assert.match(a, /Coins \[confirmed\/high\] src\/server\/Leaderstats\.server\.luau:11/);
  assert.match(b, /Top static findings/);
  assert.ok(a.length < 0.6 * b.length);
  assert.ok((await reply(e, "journeys")).length < (await reply(e, "journeys", { full: true })).length);
  await write(e.ws.root, "bad/default.project.json", "{");
  assert.match(await reply(e, "analyze"), /INCOMPLETE/);
  assert.match(await reply(e, "query", { text: "Coins" }), /INCOMPLETE/);
  assert.match(await reply(e, "experiment", { journey_id: pair.journeyId, profile_id: pair.profileId }), /INCOMPLETE/);
});

test("query pages are disjoint, complete and bounded through CLI and MCP", async (t) => {
  const e = await setup(t);
  const all = (await opQuery(e.ws.root, {})).data as object[];
  const result = [];
  for (let offset = 0; offset < all.length; offset += 3) {
    const page = await opQuery(e.ws.root, { offset, limit: 3 });
    result.push(...page.data as object[]);
  }
  assert.deepEqual(result, all);
  assert.match(await reply(e, "query", { limit: 1 }), /Next offset 1/);
  assert.match(await reply(e, "query", { text: "Coins", full: true }), /via luau/);
  assert.equal((await mcp(e, "query", { limit: 0 })).result?.isError, true);
  assert.equal(cli(e, "query", "--offset", "-1").status, 1);
  assert.equal(cli(e, "query", "--limit", "101").status, 1);
  assert.deepEqual(JSON.parse(cli(e, "query", "--limit", "2", "--offset", "1", "--json").stdout), all.slice(1, 3));
});

test("core catalog consistently limits both tool listing and dispatch", async (t) => {
  const e = await setup(t);
  const old = process.env.PLAYERMIND_TOOLS;
  try {
    process.env.PLAYERMIND_TOOLS = "core";
    const list = await handle({ jsonrpc: "2.0", id: 1, method: "tools/list" }, e.ws.root) as { result: { tools: { name: string }[] } };
    assert.deepEqual(list.result.tools.map((v) => v.name).sort(), ["analyze", "gate", "init", "journeys", "matrix", "query", "rehearse", "rules", "status"].map((n) => "playermind_" + n));
    assert.equal((await mcp(e, "trust_tests")).error?.code, -32602);
    assert.match(await reply(e, "matrix"), /estimated risks/);
  } finally {
    if (old === undefined) delete process.env.PLAYERMIND_TOOLS;
    else process.env.PLAYERMIND_TOOLS = old;
  }
});

test("one scan previews the same estimates as individual runs without creating test or memory records", async (t) => {
  const e = await setup(t);
  const analyze = Engine.prototype.analyze;
  let scans = 0;
  const hook = t.mock.method(Engine.prototype, "analyze", function(this: Engine, ...args: Parameters<typeof analyze>) {
    scans++;
    return analyze.apply(this, args);
  });
  const result = await matrix(e);
  hook.mock.restore();
  assert.equal(scans, 1);
  assert.equal(result.rows.length, 19);
  assert.equal((await e.listRuns()).length, 0);
  await assert.rejects(fs.access(e.ws.p("memory.json")));
  for (const row of result.rows) {
    const { run } = await e.experiment({ journeyId: row.journey, profileId: row.profile, fresh: true });
    assert.equal(row.estimate, run.outcome === "pass" ? "supported" : run.outcome === "fail" ? "risk" : "unknown");
    assert.equal(row.firstItemSeconds, run.metrics.secondsToFirstItem ?? null);
    assert.equal(row.studio, "NOT_VERIFIED");
    assert.equal(row.tests, "NOT_VERIFIED");
  }
});

test("matrix never executes even approved commands and omits hypothetical and stale evidence", async (t) => {
  const e = await setup(t);
  const cmd = { name: "marker", command: [process.execPath, "-e", "require('fs').writeFileSync('called.txt','yes')"], covers: ["first-upgrade"] };
  await write(e.ws.root, ".playermind/config.json", JSON.stringify({ tests: [cmd] }));
  await trustTests(e.ws.root, [cmd], await testsHash(e.ws.root, [cmd]));
  const opts = { journeys: [pair.journeyId], profiles: [pair.profileId] };
  const cell = async () => (await matrix(e, opts)).rows[0]!;
  assert.equal((await cell()).tests, "NOT_VERIFIED");
  await assert.rejects(fs.access(join(e.ws.root, "called.txt")));
  await e.experiment({ ...pair, allowExec: true, overrides: { start: 5 } });
  assert.equal((await cell()).tests, "NOT_VERIFIED");
  await e.experiment({ ...pair, allowExec: true });
  assert.equal((await cell()).tests, "PASS");
  await write(e.ws.root, "changed.luau", "return 3");
  assert.equal((await cell()).tests, "NOT_VERIFIED");
});

test("matrix validates selections, supports cancellation and refuses command flags", async (t) => {
  const e = await setup(t);
  for (const opts of [{ journeys: ["J-wrong"] }, { profiles: [] }, { profiles: ["casual","casual"] }, { journeys: [] }]) {
    await assert.rejects(matrix(e, opts), /distinct/);
  }
  const analysis = await e.analyze();
  await assert.rejects(e.previewBatch(analysis, [], Array(129).fill(pair)), /128/);
  await assert.rejects(matrix(e, { signal: AbortSignal.abort() }), /aborted/);
  assert.equal(cli(e, "matrix", "--allow-exec").status, 1);
  assert.equal((await mcp(e, "matrix", { allow_exec: true })).result?.isError, true);
});

test("matrix HTML and CLI show recorded evidence separately for each profile", async (t) => {
  const e = await setup(t);
  const { run } = await e.experiment({ ...pair, level: "C" });
  await e.recordObservation(run.id, { source: "fixture", summary: "private live note" });
  await e.finishRun(run.id, "pass");
  const result = await matrix(e, { journeys: [pair.journeyId], profiles: ["first-time","casual"], report: true });
  assert.deepEqual(result.rows.map((r) => r.studio), ["PASS", "NOT_VERIFIED"]);
  const html = await fs.readFile(join(e.ws.root, result.report), "utf8");
  assert.match(html, /default-src 'none'/);
  assert.doesNotMatch(html, /<script|https?:|private live note/);
  const r = cli(e, "matrix", "--journeys", pair.journeyId, "--profiles", "first-time,casual", "--json");
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout).rows, result.rows);
});

test("gate can require every suggested Studio pair instead of one pass per journey", async (t) => {
  const e = await setup(t);
  const { journeys } = await e.current();
  for (const j of journeys) {
    const { run } = await e.experiment({ journeyId: j.id, profileId: j.profiles[0]!, level: "C" });
    await e.recordObservation(run.id, { source: "fixture", summary: "synthetic" });
    await e.finishRun(run.id, "pass");
  }
  const ordinary = (await opGate(e.ws.root, { severity: "critical", requireLive: true })).data as ReturnType<typeof assess>;
  assert.equal(ordinary.decision, "CLEAR");
  assert.equal(cli(e, "gate", "--require-all-profiles", "--severity", "critical").status, 3);
  assert.match(await reply(e, "gate", { require_all_profiles: true, severity: "critical" }), /Missing Studio pass/);
});

test("concurrent live observations survive and only one finish is accepted", async (t) => {
  const e = await setup(t);
  const { run } = await e.experiment({ ...pair, level: "C" });
  await Promise.all(Array.from({ length: 8 }, (_, i) => new Engine(e.ws.root).recordObservation(run.id, { source: "fixture", summary: "item " + i })));
  const results = await Promise.allSettled([e.finishRun(run.id, "pass"), e.finishRun(run.id, "fail")]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal((await e.loadRun(run.id)).observations.length, 8);
  assert.deepEqual((await fs.readdir(e.ws.p("runs"))).filter((p) => p.endsWith(".lock")), []);
});

test("a missing validity fingerprint cannot certify a release", async (t) => {
  const e = await setup(t);
  const { run } = await e.experiment({ ...pair, level: "C" });
  delete run.validity.fingerprints;
  await e.saveRun(run);
  await assert.rejects(e.loadRun(run.id), /Invalid run/);
  await assert.rejects(opGate(e.ws.root), /Invalid run/);
});

test("a timeout or nonzero exit cannot be recorded as a passing command", async (t) => {
  const e = await setup(t);
  const { run } = await e.experiment(pair);
  for (const data of [{ exitCode: 0, timedOut: true }, { exitCode: 2, timedOut: false }]) {
    run.observations = [{ at: "", source: "test:example", status: "confirmed", level: "B-deterministic", summary: "PASSED", data: { ...data, passed: true } }];
    assert.equal(verificationOf(run).status, "FAIL");
  }
});

test("MCP rejects invalid ids and excessive argument nesting before dispatch", async (t) => {
  const e = await setup(t);
  const r = await handle({ jsonrpc: "2.0", id: null, method: "tools/call", params: { name: "playermind_init" } }, e.ws.root) as { error: { code: number } };
  assert.equal(r.error.code, -32600);
  let value: unknown = 1;
  for (let i = 0; i < 40; i++) value = { value };
  assert.equal((await mcp(e, "profiles", { add: { value } })).error?.code, -32602);
  assert.equal((await mcp(e, "query", { values: Array(8200).fill(1) })).error?.code, -32602);
  assert.ok((await reply(e, "status")).includes("playermind"));
});

test("malformed MCP input consumes bounded queue slots and a later ping works", async (t) => {
  const e = await setup(t);
  const input = new PassThrough(), output = new PassThrough();
  let log = "";
  output.on("data", (chunk) => { log += chunk; });
  const done = serve(e.ws.root, input, output);
  input.write("{\n".repeat(150));
  await new Promise((resolve) => setImmediate(resolve));
  input.end('{"jsonrpc":"2.0","id":9,"method":"ping"}\n');
  await done;
  assert.match(log, /queue full/);
  assert.match(log, /"id":9/);
});
