import { test } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { execFileSync } from "node:child_process";
import { Engine } from "../src/engine.js";
import { compare, judge } from "../src/compare/index.js";
import { simulateEconomy, applyOverrides } from "../src/economy/simulate.js";
import { BUILTIN_PROFILES, validateProfile, loadProfiles, saveProfile } from "../src/profiles/index.js";
import { opFriction, opTrustTests } from "../src/ops.js";
import { fixture, write } from "./helpers.js";

async function ready(name: string) {
  const root = await fixture(name);
  const e = new Engine(root);
  await e.ws.init();
  await e.analyze();
  return { root, e };
}

const profile = (id: string) => BUILTIN_PROFILES.find((p) => p.id === id)!;

test("economy model arithmetic is exact and explainable", () => {
  const model = { startingAmount: 10, rewardPerAction: 2, items: [{ path: "A", name: "A", cost: 50, source: { file: "c", lineStart: 1, lineEnd: 1 } }, { path: "B", name: "B", cost: 100, source: { file: "c", lineStart: 2, lineEnd: 2 } }], confidence: "high" as const, notes: [] };
  const r = simulateEconomy(model, { ...profile("first-time"), params: { actionsPerMinute: 30, patienceSeconds: 60, sessionMinutes: 10 } });
  assert.equal(r.incomePerSecond, 1);
  assert.equal(r.actionsToFirstItem, 20);
  assert.equal(r.secondsToFirstItem, 40);
  assert.deepEqual(r.schedule.map((s) => s.atSecond), [40, 140]);
  assert.equal(r.maxGapRatio, 2.5);
  assert.throws(() => applyOverrides(model, { Nope: 1 }), /unknown economy key/);
  assert.throws(() => applyOverrides(model, { A: -5 }), /non-negative/);
  assert.equal(applyOverrides(model, { A: 200 }).items[0]!.name, "B", "overrides re-sort items");
});

test("economy model rejects values that would make the numbers lie", () => {
  const src = { file: "c", lineStart: 1, lineEnd: 1 };
  const p = { ...profile("first-time"), params: { actionsPerMinute: 30, patienceSeconds: 60, sessionMinutes: 10 } };
  const base = (over: Record<string, unknown>) => ({ startingAmount: 0, items: [{ path: "A", name: "A", cost: 50, source: src }], confidence: "high" as const, notes: [], ...over });
  for (const bad of [-5, Infinity, NaN]) {
    const r = simulateEconomy(base({ rewardPerAction: bad }), p);
    assert.equal(r.incomePerSecond, null, `reward ${bad}`);
    assert.equal(r.secondsToFirstReward, null, `reward ${bad}: no first reward without income`);
    assert.equal(r.secondsToFirstItem, null);
    assert.equal(r.ignored.length, 1);
  }
  const neg = simulateEconomy(base({ rewardPerAction: 1, items: [{ path: "Bad", name: "Bad", cost: -10, source: src }, { path: "A", name: "A", cost: 30, source: src }] }), p);
  assert.equal(neg.firstItem, "A", "negative-cost item dropped");
  assert.match(neg.ignored.join(" "), /Bad: cost -10/);
  const far = simulateEconomy(base({ rewardPerAction: 1, items: [{ path: "A", name: "A", cost: 30, source: src }, { path: "Z", name: "Z", cost: 1e300, source: src }] }), p);
  assert.equal(far.itemsAffordableInSession, 1);
  assert.equal(far.unreachableAfter, "Z");
  const ok = simulateEconomy(base({ rewardPerAction: 2 }), p);
  assert.deepEqual(ok.ignored, []);
  assert.equal(ok.unreachableAfter, null);
});

test("economy model applies item multipliers and income after purchase", () => {
  const src = { file: "c", lineStart: 1, lineEnd: 1 };
  const p = { ...profile("first-time"), params: { actionsPerMinute: 60, patienceSeconds: 60, sessionMinutes: 10 } };
  const items = [
    { path: "A", name: "A", cost: 10, source: src, effect: { kind: "multiplier" as const, value: 2, key: "Multiplier" } },
    { path: "B", name: "B", cost: 30, source: src, effect: { kind: "multiplier" as const, value: 1.5, key: "Multiplier" } },
    { path: "C", name: "C", cost: 70, source: src, effect: { kind: "income" as const, value: 3, key: "Income" } },
    { path: "D", name: "D", cost: 100, source: src },
  ];
  const r = simulateEconomy({ startingAmount: 0, rewardPerAction: 1, items, confidence: "high", notes: [] }, p);
  // 1/s until A, then 2/s (x2; B's x1.5 doesn't lower it), then 2/s + 3/s after C
  assert.deepEqual(r.schedule.map((x) => x.atSecond), [10, 25, 60, 80]);
  assert.equal(r.effectsApplied, 2);
  const plain = simulateEconomy({ startingAmount: 0, rewardPerAction: 1, items: items.map(({ effect, ...i }) => i), confidence: "high", notes: [] }, p);
  assert.deepEqual(plain.schedule.map((x) => x.atSecond), [10, 40, 110, 210]);
  assert.equal(plain.effectsApplied, 0);
});

test("level B experiment: deterministic, labelled, persisted and reused", async () => {
  const { root, e } = await ready("simulator");
  const r1 = await e.experiment({ journeyId: "J-first-upgrade", profileId: "first-time" });
  assert.equal(r1.reused, false);
  const run = r1.run;
  assert.equal(run.level, "B-deterministic");
  assert.equal(run.outcome, "pass");
  assert.equal(run.metrics.secondsToFirstItem, 150);
  assert.equal(run.metrics.actionsToFirstItem, 50);
  assert.ok(run.limitations.some((l) => l.includes("not observed in a running game")));
  assert.ok(run.limitations.some((l) => l.includes("not a model of real people")));
  assert.ok(run.validity.files["src/shared/Config.luau"]);
  const stored = JSON.parse(await fs.readFile(path.join(root, ".playermind", "runs", `${run.id}.json`), "utf8"));
  assert.equal(stored.id, run.id);
  const r2 = await e.experiment({ journeyId: "J-first-upgrade", profileId: "first-time" });
  assert.equal(r2.reused, true);
  assert.equal(r2.run.id, run.id);
  const r3 = await e.experiment({ journeyId: "J-first-upgrade", profileId: "first-time", fresh: true });
  assert.notEqual(r3.run.id, run.id);
  // a different what-if is a different experiment
  const r4 = await e.experiment({ journeyId: "J-first-upgrade", profileId: "first-time", overrides: { "Upgrades[1].Price": 1000 } });
  assert.equal(r4.reused, false);
  assert.equal(r4.run.outcome, "fail", "1000 coins at 20 clicks/min exceeds the patience window");
});

test("static-only journeys never claim a pass", async () => {
  const { e } = await ready("simulator");
  const r = await e.experiment({ journeyId: "J-shop", profileId: "first-time" });
  assert.equal(r.run.level, "A-static");
  assert.notEqual(r.run.outcome, "pass");
  const broken = await ready("broken");
  const rb = await broken.e.experiment({ journeyId: "J-session-flow", profileId: "progression" });
  assert.equal(rb.run.outcome, "fail", "high-severity confirmed data risks fail the journey");
});

test("stale evidence is detected and verify reruns it", async () => {
  const { root, e } = await ready("simulator");
  const { run } = await e.experiment({ journeyId: "J-first-upgrade", profileId: "first-time" });
  let mem = await e.memory();
  assert.equal(mem.valid.length, 1);
  await write(root, "src/shared/Config.luau", (await fs.readFile(path.join(root, "src/shared/Config.luau"), "utf8")).replace("Price = 50", "Price = 500"));
  mem = await e.memory();
  assert.equal(mem.valid.length, 0);
  assert.ok(mem.stale[0]!.reasons.some((r) => r.includes("Config.luau changed")));
  const again = await e.experiment({ journeyId: "J-first-upgrade", profileId: "first-time" });
  assert.equal(again.reused, false, "stale results are never reused");
  // verify picks up stale runs and reruns them
  await write(root, "src/shared/Config.luau", (await fs.readFile(path.join(root, "src/shared/Config.luau"), "utf8")).replace("Price = 500", "Price = 40"));
  const v = await e.verify();
  const rerun = v.rerun.find((x) => x.after.journeyId === "J-first-upgrade");
  assert.ok(rerun);
  assert.equal(rerun!.after.metrics.firstItemCost, 40);
  void run;
});

test("profile edits invalidate results; custom profiles are validated", async () => {
  const { e } = await ready("simulator");
  await e.experiment({ journeyId: "J-first-upgrade", profileId: "casual" });
  await saveProfile(e.ws, { id: "casual", name: "Casual (tuned)", params: { actionsPerMinute: 10 } });
  const mem = await e.memory();
  assert.ok(mem.stale.some((s) => s.reasons.some((r) => r.includes("profile casual was edited"))));
  const custom = await saveProfile(e.ws, { id: "speedrunner", name: "Speedrunner", goals: ["finish fast"], params: { actionsPerMinute: 120 } });
  assert.equal(custom.builtin, false);
  assert.ok(custom.limitations.some((l) => l.includes("not a model of real people")), "honesty note is always attached");
  const { profiles } = await loadProfiles(e.ws);
  assert.ok(profiles.some((p) => p.id === "speedrunner"));
  assert.throws(() => validateProfile({ id: "../x", name: "x" }, "t"));
  assert.throws(() => validateProfile({ id: "ok", name: "x", params: { actionsPerMinute: -1 } }, "t"));
});

test("configured test commands run only with allowExec AND an approval stored outside the project", async () => {
  const { root, e } = await ready("obby");
  process.env.PM_TEST_SECRET = "sk-should-not-leak-1234567890";
  await write(root, ".playermind/config.json", JSON.stringify({ version: 1, tests: [
    { name: "stage-tests", command: [process.execPath, "-e", "console.log('3 passed', process.env.PM_TEST_SECRET === undefined ? 'clean-env' : 'LEAKED'); process.exit(0)"], covers: ["session-flow"] },
    { name: "failing", command: [process.execPath, "-e", "process.exit(3)"], covers: ["session-flow"] },
  ] }));
  const withoutExec = await e.experiment({ journeyId: "J-session-flow", profileId: "progression", level: "B" });
  assert.equal(withoutExec.run.level, "A-static");
  assert.ok(withoutExec.run.limitations.some((l) => l.includes("allowExec")));

  // allowExec alone is not enough: a cloned project could ship its own "tests"
  const unapproved = await e.experiment({ journeyId: "J-session-flow", profileId: "progression", level: "B", allowExec: true });
  assert.equal(unapproved.run.level, "A-static");
  assert.equal(unapproved.run.metrics.testsPassed, undefined);
  const note = unapproved.run.limitations.find((l) => l.includes("NOT run"))!;
  assert.ok(note && note.includes("stage-tests") && note.includes(process.execPath), "the exact commands are shown");

  const listing = await opTrustTests(root);
  assert.equal((listing.data as { trusted: boolean }).trusted, false);
  const hash = (listing.data as { hash: string }).hash;
  await assert.rejects(opTrustTests(root, "0000000000000000"), /does not match/);
  await opTrustTests(root, hash);
  const trustFile = process.env.PLAYERMIND_TRUST_FILE!;
  assert.ok(trustFile && !trustFile.startsWith(root), "approval lives outside the project");

  const withExec = await e.experiment({ journeyId: "J-session-flow", profileId: "progression", level: "B", allowExec: true });
  assert.equal(withExec.run.level, "B-deterministic");
  assert.equal(withExec.run.metrics.testsPassed, 1);
  assert.equal(withExec.run.metrics.testsFailed, 1);
  assert.equal(withExec.run.outcome, "fail");
  const passed = withExec.run.observations.find((o) => o.source === "test:stage-tests")!;
  assert.ok(passed.summary.startsWith("PASSED"));
  assert.ok(JSON.stringify(passed.data).includes("clean-env"), "secrets in the parent environment are not passed to test commands");

  // changing the commands withdraws the approval
  await write(root, ".playermind/config.json", JSON.stringify({ version: 1, tests: [
    { name: "stage-tests", command: [process.execPath, "-e", "process.exit(0)"], covers: ["session-flow"] },
  ] }));
  const changed = await e.experiment({ journeyId: "J-session-flow", profileId: "progression", level: "B", allowExec: true, fresh: true });
  assert.equal(changed.run.level, "A-static");
  delete process.env.PM_TEST_SECRET;
});

test("test commands that hang are killed with their children", async () => {
  const { root, e } = await ready("obby");
  const script = "const { spawn } = require('node:child_process'); spawn(process.execPath, ['-e', 'setTimeout(()=>{}, 60000)'], { stdio: 'inherit' }); setTimeout(()=>{}, 60000);";
  await write(root, ".playermind/config.json", JSON.stringify({ version: 1, tests: [
    { name: "hangs", command: [process.execPath, "-e", script], covers: ["session-flow"], timeoutSec: 1 },
  ] }));
  const hash = ((await opTrustTests(root)).data as { hash: string }).hash;
  await opTrustTests(root, hash);
  const started = Date.now();
  const res = await e.experiment({ journeyId: "J-session-flow", profileId: "progression", level: "B", allowExec: true });
  assert.ok(Date.now() - started < 15_000, "a grandchild holding stdout open does not block the run");
  assert.ok(res.run.observations.some((o) => o.summary.startsWith("TIMED OUT")));
});

test("live run protocol: observations required, offline runs cannot be faked", async () => {
  const { e } = await ready("simulator");
  const { run, plan } = await e.experiment({ journeyId: "J-first-reward", profileId: "first-time", level: "C" });
  assert.equal(run.status, "awaiting-observations");
  assert.ok(plan!.steps.some((s) => s.probe?.includes("leaderstats")));
  assert.ok(plan!.steps.every((s) => !s.probe || !/Destroy|:Set|\.Value\s*=|Parent\s*=/.test(s.probe)), "probes are read-only");
  // finishing with no observations is inconclusive
  const { run: r2 } = await e.experiment({ journeyId: "J-first-reward", profileId: "casual", level: "C" });
  const done2 = await e.finishRun(r2.id, "pass");
  assert.equal(done2.outcome, "inconclusive");
  // with observations
  await e.recordObservation(run.id, { source: "execute_luau probe", summary: "Coins 0 at start", data: { Coins: 0 } });
  await e.recordObservation(run.id, { source: "user_mouse_input", summary: "Clicked ClickButton 5 times" });
  await e.recordObservation(run.id, { source: "execute_luau probe", summary: "Coins 5 after clicking", data: { Coins: 5 } });
  const done = await e.finishRun(run.id, "pass", "reward visible", { secondsToFirstReward: 2 });
  assert.equal(done.level, "C-live");
  assert.equal(done.outcome, "pass");
  assert.equal(done.metrics.secondsToFirstReward, 2);
  await assert.rejects(e.recordObservation(run.id, { source: "x", summary: "late" }), /already finished/);
  const offline = await e.experiment({ journeyId: "J-first-upgrade", profileId: "first-time" });
  await assert.rejects(e.recordObservation(offline.run.id, { source: "x", summary: "y" }), /only be added to live/);
  await assert.rejects(e.recordObservation("../../etc/passwd", { source: "x", summary: "y" }), /invalid run id/);
});

test("compare: parameter what-if supports the hypothesis with no confounders", async () => {
  const { e } = await ready("simulator");
  const c = await compare(e, { set: { "Upgrades[1].Price": 30 }, metric: "secondsToFirstItem", expect: "decrease" });
  assert.equal(c.verdict, "supports");
  assert.equal(c.level, "B-deterministic");
  assert.deepEqual(c.rows.map((r) => [r.profileId, r.baseline, r.variant]), [["first-time", 150, 90], ["casual", 120, 72], ["progression", 66.67, 40]]);
  assert.deepEqual(c.confounders, []);
  const wrong = await compare(e, { set: { "Upgrades[1].Price": 30 }, metric: "secondsToFirstItem", expect: "increase" });
  assert.equal(wrong.verdict, "rejects");
});

test("judge: mixed or missing data cannot determine", () => {
  assert.equal(judge([{ journeyId: "j", profileId: "a", metric: "m", baseline: 1, variant: 2 }, { journeyId: "j", profileId: "b", metric: "m", baseline: 2, variant: 1 }], "increase").verdict, "cannot-determine");
  assert.equal(judge([{ journeyId: "j", profileId: "a", metric: "m", baseline: null, variant: 2 }], "increase").verdict, "cannot-determine");
});

function git(cwd: string, ...args: string[]) {
  return execFileSync("git", args, { cwd, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.invalid" } }).toString();
}

for (const format of ["sha1", "sha256"]) {
  test(`compare: git baseline vs working tree, ${format} repository, confounders reported`, async () => {
    const { root, e } = await ready("simulator");
    git(root, "init", "-q", `--object-format=${format}`);
    git(root, "add", "-A");
    git(root, "commit", "-q", "-m", "baseline");
    const before = git(root, "status", "--porcelain");
    await write(root, "src/shared/Config.luau", (await fs.readFile(path.join(root, "src/shared/Config.luau"), "utf8")).replace("Price = 50", "Price = 25"));
    const c = await compare(e, { baseline: "HEAD", variant: "WORKTREE", metric: "actionsToFirstItem", expect: "decrease" });
    assert.equal(c.verdict, "supports");
    assert.equal(c.rows[0]!.baseline, 50);
    assert.equal(c.rows[0]!.variant, 25);
    assert.deepEqual(c.confounders, ["Only one file differs (modified: src/shared/Config.luau)."]);
    // a second unrelated change is flagged as a confounder
    await write(root, "src/client/HUD.client.luau", "-- changed\n" + (await fs.readFile(path.join(root, "src/client/HUD.client.luau"), "utf8")));
    const c2 = await compare(e, { baseline: "HEAD", metric: "actionsToFirstItem", expect: "decrease" });
    assert.ok(c2.confounders[0]!.includes("2 files differ"));
    // PlayerMind did not touch git state beyond the user's own edits
    assert.equal(git(root, "rev-list", "--count", "HEAD").trim(), "1");
    assert.equal(before, "");
    await assert.rejects(compare(e, { baseline: "--output=/tmp/x", metric: "actionsToFirstItem", expect: "decrease" }), /must not start with|invalid git revision/);
  });
}

test("friction report: markdown + offline HTML with escaping and CSP", async () => {
  const root = await fixture("broken");
  await write(root, "src/server/Evil.server.luau", `local r = Instance.new("RemoteEvent")\nr.Name = "<img src=x onerror=alert(1)>"\nr.OnServerEvent:Connect(function(p, amount) p.leaderstats.Gems.Value += amount end)\n`);
  const e = new Engine(root);
  await e.ws.init();
  const res = await opFriction(root);
  const html = await fs.readFile(path.join(root, ".playermind", "reports", "latest.html"), "utf8");
  assert.ok(html.includes("Content-Security-Policy"));
  assert.ok(!/script-src[^;"]*unsafe-inline/.test(html), "scripts are allowed by hash only");
  assert.ok(!/<[^>]*\son[a-z]+\s*=/i.test(html.replace(/"[^"]*"/g, '""')), "no inline event handlers");
  assert.ok(!html.includes("<img src=x"), "untrusted names are escaped");
  assert.ok(html.includes("&lt;img src=x"));
  assert.ok(!/(src|href)=["']https?:/i.test(html), "no external resources");
  assert.ok(html.includes("Nothing on this page was seen in a running game"));
  assert.ok(res.text.includes("high"));
  const md = (await fs.readdir(path.join(root, ".playermind", "reports"))).find((n) => n.endsWith(".md"))!;
  const mdText = await fs.readFile(path.join(root, ".playermind", "reports", md), "utf8");
  assert.ok(mdText.includes("Profiles are test configurations, not real players"));
});

test("compare refuses dir: variants outside the project and its worktrees", async () => {
  const { root, e } = await ready("simulator");
  await assert.rejects(compare(e, { baseline: "WORKTREE", variant: "dir:/", metric: "findingsTotal", expect: "change" }), /inside this project or one of its git worktrees/);
  await assert.rejects(compare(e, { baseline: "WORKTREE", variant: "dir:../", metric: "findingsTotal", expect: "change" }), /inside this project or one of its git worktrees/);
  git(root, "init", "-q");
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "base");
  const wt = root + "-wt";
  git(root, "worktree", "add", "-q", wt);
  await write(wt, "src/shared/Config.luau", (await fs.readFile(path.join(wt, "src/shared/Config.luau"), "utf8")).replace("ClickReward = 1", "ClickReward = 2"));
  const c = await compare(e, { baseline: "WORKTREE", variant: `dir:${wt}`, metric: "secondsToFirstItem", expect: "decrease" });
  assert.equal(c.verdict, "supports");
});
