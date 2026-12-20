import test from "node:test";
import assert from "node:assert/strict";
import * as os from "node:os";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { spawnSync } from "node:child_process";
import { PassThrough } from "node:stream";
import { fixture, REPO, write } from "./helpers.js";
import { economyIntel } from "../src/economy/intel.js";
import type { EconomyModel } from "../src/types.js";
import { BUILTIN_PROFILES } from "../src/profiles/index.js";
import { Engine } from "../src/engine.js";
import { opGate, assess } from "../src/gate.js";
import { aggregateMetrics, compareMetrics, opMetrics, wilson95 } from "../src/metrics.js";
import { handle, serve } from "../src/mcp/server.js";
import { opDoctor, opTrustTests, opFriction } from "../src/ops.js";
import { testsHash, trustTests, revokeTests, isTrusted } from "../src/checks/trust.js";
import { validateConfig } from "../src/workspace.js";

type TestContext = import("node:test").TestContext;
async function setup(t: TestContext, name = "simulator") {
  const root = await fixture(name);
  t.after(() => fs.rm(root, { force: true, recursive: true }));
  const e = new Engine(root);
  await e.ws.init();
  return e;
}
const request = { journeyId: "J-first-upgrade", profileId: "first-time" };
const cmd = { name: "testupgrade", command: [process.execPath, "-e", "process.exit(0)"], covers: ["first-upgrade"] };
const gate = async (e: Engine, opts = {}) => (await opGate(e.ws.root, opts)).data as ReturnType<typeof assess>;
const cli = (root: string, ...args: string[]) => spawnSync(process.execPath, [path.join(REPO, "dist/cli.js"), ...args, "--root", root, "--json"],
  { encoding: "utf8", env: { ...process.env, PLAYERMIND_OFFLINE: "1" } });
const tool = async (root: string, name: string, args: object) => JSON.stringify(await handle({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }, root));

test("release gate distinguishes criteria from test evidence and partial analysis", async (t) => {
  const e = await setup(t);
  const a = await gate(e, { severity: "critical" });
  assert.equal(a.decision, "CLEAR");
  await e.experiment(request);
  const result = await gate(e, { requireTests: true, requireLive: true });
  assert.equal(result.executed.length, 0);
  assert.equal(result.decision, "HOLD");
  assert.ok(result.gaps.some((s) => s.includes("No test commands")));
  assert.ok(result.gaps.some((s) => s.includes(request.journeyId)));
  await write(e.ws.root, "invalid/default.project.json", "{");
  assert.ok((await gate(e)).gaps.some((s) => s.startsWith("Partial analysis:")));
});

test("command evidence must be current and a what-if cannot certify a release", async (t) => {
  const e = await setup(t);
  await write(e.ws.root, ".playermind/config.json", JSON.stringify({ tests: [cmd] }));
  await trustTests(e.ws.root, [cmd], await testsHash(e.ws.root, [cmd]));
  const opts = { requireTests: true, severity: "critical" };
  assert.equal((await gate(e, opts)).decision, "HOLD");
  await e.experiment({ ...request, allowExec: true, overrides: { start: 5 } });
  assert.equal((await gate(e, opts)).decision, "HOLD");
  await e.experiment({ ...request, allowExec: true });
  assert.equal((await gate(e, opts)).decision, "CLEAR");
  await write(e.ws.root, "added.luau", "return 1");
  const stale = await gate(e, opts);
  assert.equal(stale.decision, "HOLD");
  assert.equal(stale.stale, 2);
});

test("an observed live failure is superseded by a current pass for the same journey and profile", async (t) => {
  const e = await setup(t);
  for (const outcome of ["fail", "pass"] as const) {
    const { run } = await e.experiment({ ...request, level: "C" });
    await e.recordObservation(run.id, { source: "unit test", summary: "synthetic observation" });
    await e.finishRun(run.id, outcome);
    const check = await gate(e, { severity: "critical" });
    assert.equal(check.decision, outcome === "fail" ? "HOLD" : "CLEAR");
    assert.equal((await e.frictionFindings()).findings.filter((f) => f.level === "C-live").length, outcome === "fail" ? 1 : 0);
  }
  assert.equal((await e.listRuns()).length, 2);
});

test("inconclusive retries cannot resolve a live failure, and a blocked start needs no observation", async (t) => {
  const e = await setup(t);
  const options = { severity: "critical" };
  for (const outcome of ["not-run", "fail", "inconclusive", "pass", "not-run"] as const) {
    const { run } = await e.experiment({ ...request, level: "C" });
    if (outcome !== "not-run") await e.recordObservation(run.id, { source: "fixture", summary: "synthetic observation" });
    await e.finishRun(run.id, outcome);
    const check = await gate(e, options);
    assert.equal(check.decision, outcome === "pass" ? "CLEAR" : "HOLD");
    assert.equal(check.executed[0]?.status, outcome === "not-run" ? "BLOCKED" : outcome === "pass" ? "PASS" : "FAIL");
    assert.equal((await e.frictionFindings()).findings.some((f) => f.level === "C-live"), outcome === "fail" || outcome === "inconclusive");
  }
});

test("gate CLI has a distinct HOLD code, rejects typos and shares its criteria with MCP", async (t) => {
  const e = await setup(t);
  assert.equal(cli(e.ws.root, "gate", "--severity", "critical").status, 0);
  const r = cli(e.ws.root, "gate", "--require-live");
  assert.equal(r.status, 3);
  assert.equal(JSON.parse(r.stdout).decision, "HOLD");
  assert.equal(cli(e.ws.root, "gate", "--require-lve=true").status, 1);
  assert.match(await tool(e.ws.root, "playermind_gate", { require_live: true }), /HOLD/);
  assert.match(await tool(e.ws.root, "playermind_gate", { severity: "wrong" }), /Invalid arguments/);
  assert.match(await tool(e.ws.root, "playermind_update_status", {}), /Running/);
  assert.match(await tool(e.ws.root, "playermind_update_status", { enable: true }), /Invalid arguments/);
});

test("approval changes with timeout and scenario coverage and is separately revocable", async (t) => {
  const e = await setup(t);
  const root = e.ws.root;
  await write(root, ".playermind/config.json", JSON.stringify({ tests: [cmd] }));
  const hash = await testsHash(root, [cmd]);
  await opTrustTests(root, hash);
  assert.equal(await isTrusted(root, [cmd]), true);
  assert.equal(await isTrusted(root, [{ ...cmd, covers: ["shop"] }]), false);
  assert.equal(await isTrusted(root, [{ ...cmd, timeoutSec: 120 }]), false);
  await assert.rejects(opTrustTests(root, hash, true));
  assert.equal(cli(root, "trust-tests", "--revoke").status, 0);
  assert.equal(await isTrusted(root, [cmd]), false);
  await opTrustTests(root, hash);
  assert.match(await tool(root, "playermind_trust_tests", { revoke: true }), /Revoked/);
  assert.equal(await isTrusted(root, [cmd]), false);
  assert.throws(() => validateConfig({ tests: [cmd, cmd] }), /distinct/);
});

test("multiple projects can change independent approvals concurrently", async (t) => {
  const roots = await Promise.all([setup(t), setup(t), setup(t)]);
  await Promise.all(roots.map(async (e) => trustTests(e.ws.root, [cmd], await testsHash(e.ws.root, [cmd]))));
  await revokeTests(roots[1]!.ws.root);
  assert.deepEqual(await Promise.all(roots.map((e) => isTrusted(e.ws.root, [cmd]))), [true, false, true]);
});

test("doctor checks ignore content and will not inspect linked workspaces", async (t) => {
  const e = await setup(t);
  await write(e.ws.root, ".playermind/.gitignore", "# no active rule");
  assert.match((await opDoctor(e.ws.root)).text, /FAIL.*Privacy/);
  if (process.platform !== "win32") {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "pm-unsafe-"));
    t.after(() => fs.rm(dir, { recursive: true, force: true }));
    await fs.symlink(e.ws.dir, path.join(dir, ".playermind"));
    assert.match((await opDoctor(dir)).text, /unsafe workspace/);
  }
});

test("an approval directory that resolves inside a game is rejected", { skip: process.platform === "win32" }, async (t) => {
  const e = await setup(t);
  const original = process.env.PLAYERMIND_TRUST_FILE!;
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "pm-trust-check-"));
  try {
    await fs.symlink(e.ws.root, path.join(dir, "linked"));
    process.env.PLAYERMIND_TRUST_FILE = path.join(dir, "linked", "missing", "trust.json");
    await assert.rejects(trustTests(e.ws.root, [cmd], await testsHash(e.ws.root, [cmd])), /outside the project/);
  } finally {
    process.env.PLAYERMIND_TRUST_FILE = original;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("MCP limits queued requests while preserving accepted replies", async () => {
  const input = new PassThrough();
  const output = new PassThrough();
  let raw = "";
  output.on("data", (chunk) => { raw += chunk; });
  const serving = serve(REPO, input, output);
  input.end(Array.from({ length: 140 }, (_, id) => JSON.stringify({ jsonrpc: "2.0", id, method: "ping" })).join("\n") + "\n");
  await serving;
  const responses = raw.trim().split("\n").map((s) => JSON.parse(s));
  assert.equal(responses.filter((r) => r.error?.code === -32000).length, 12);
  assert.equal(responses.filter((r) => r.result).length, 128);
});

const header = "cohort,players,d1,d7,d30,sessions,session_seconds,J-onboarding,J-first-upgrade";
const a = header + "\n2026-01-01,100,30,10,,125,25000,80,40";
const b = header + "\n2026-01-02,200,70,30,10,250,62500,180,117";
test("cohort deltas are in points, use weighted session time and propagate unknown days", () => {
  const r = compareMetrics(aggregateMetrics(a, new Set()), aggregateMetrics(b, new Set()));
  assert.deepEqual(r.retention.map((d) => d.deltaPoints), [5, 5, null]);
  assert.deepEqual(r.steps.map((d) => d.deltaPoints), [-10, -15]);
  assert.equal(r.meanSessionDeltaSeconds, 50);
  assert.equal(r.overlap, 0);
});

test("intervals handle zero and perfect rates, small samples and missing denominators", () => {
  assert.equal(wilson95(0, 0), null);
  assert.equal(wilson95(0, 10)?.low, 0);
  assert.equal(wilson95(10, 10)?.high, 1);
  assert.ok(Math.abs(wilson95(5, 10)!.low - 0.236593) < 0.00001);
  assert.ok(Math.abs(wilson95(5, 10)!.high - 0.763407) < 0.00001);
});

test("overlapping dates are flagged and incompatible funnels never get a delta", () => {
  const r = compareMetrics(aggregateMetrics(a, new Set()), aggregateMetrics(a.replace("J-onboarding", "J-shop"), new Set()));
  assert.equal(r.overlap, 1);
  assert.equal(r.steps.length, 0);
  assert.equal(r.warnings.length, 2);
});

test("CLI and MCP compare exports locally. Reports contain aggregates only", async (t) => {
  const e = await setup(t);
  for (const [file, text] of [["A.csv", a], ["B.csv", b]] as const) await write(e.ws.root, ".playermind/imports/" + file, text);
  const output = cli(e.ws.root, "metrics", "A.csv", "--compare", "B.csv", "--report");
  assert.equal(output.status, 0, output.stderr);
  const result = JSON.parse(output.stdout);
  const html = await fs.readFile(path.join(e.ws.root, result.report), "utf8");
  assert.match(html, /Cohort comparison/);
  assert.match(html, /-15.00 pp/);
  assert.match(html, /default-src 'none'/);
  assert.doesNotMatch(html, /<script|https?:|A\.csv|B\.csv|2026-01-01,100/);
  assert.match(await tool(e.ws.root, "playermind_metrics", { file: "A.csv", compare: "B.csv" }), /5.00 pp/);
  await assert.rejects(opMetrics(e.ws.root, "A.csv", { compare: "../B.csv" }));
  await assert.rejects(opMetrics(e.ws.root, "A.csv", { compare: "A.csv" }));
});

test("friction HTML and Markdown include the same default gate decision", async (t) => {
  const e = await setup(t, "broken");
  const expected = (await gate(e)).decision;
  assert.equal(expected, "HOLD");
  const reports = (await opFriction(e.ws.root)).data as { written: string[] };
  for (const file of reports.written) {
    const text = await fs.readFile(path.join(e.ws.root, file), "utf8");
    assert.ok(text.includes("gate · " + expected));
  }
});

test("flat-income optimisation agrees with exhaustive comparisons and preserves equal-score order", () => {
  let state = 0;
  function rand(n: number) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state % n;
  }
  for (let trial = 0; trial < 80; trial++) {
    const m: EconomyModel = {
      rewardPerAction: 1, passiveIncomePerSecond: 2, startingAmount: 10000, notes: [], confidence: "high",
      items: Array.from({ length: 60 }, (_, i) => ({
        name: "Level " + rand(12), path: "P" + i, cost: rand(20),
        effect: { kind: "income" as const, key: "Income", value: 1 + rand(15) },
        source: { file: "Shop", lineStart: i, lineEnd: i },
      })).sort((a, b) => a.cost - b.cost),
    };
    const x = economyIntel(m, BUILTIN_PROFILES.slice(0, 1));
    for (const a of x.items) {
      const witnesses = x.items.filter((b) => b.name !== a.name && b.cost <= a.cost && b.effect!.value >= a.effect!.value &&
        (b.cost < a.cost || b.effect!.value > a.effect!.value));
      assert.equal(a.dominatedBy !== undefined, witnesses.length > 0);
      if (a.dominatedBy) assert.ok(witnesses.some((w) => w.name === a.dominatedBy));
    }
    const left = [...m.items];
    const expected = [];
    for (let i = 0; i < 12; i++) {
      const scores = left.map((it) => it.effect!.value / Math.max(1e-9, it.cost));
      expected.push(left.splice(scores.indexOf(Math.max(...scores)), 1)[0]!.name);
    }
    assert.deepEqual(x.profiles[0]!.strategies[1]!.order, expected);
  }
});
