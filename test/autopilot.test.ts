import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { Engine } from "../src/engine.js";
import { opAutopilot } from "../src/autopilot/index.js";
import { afterEdit } from "../src/autopilot/hook.js";
import { handle, SessionCatalog } from "../src/mcp/server.js";
import { trustTests, testsHash } from "../src/checks/trust.js";
import { fixture, REPO, write } from "./helpers.js";

async function setup(t: import("node:test").TestContext, name = "simulator") {
  const root = await fixture(name);
  t.after(() => fs.rm(root, { force: true, recursive: true }));
  const e = new Engine(root);
  await e.ws.init();
  return { root, e, state: e.ws.p("autopilot.json") };
}
const event = (file_path: string) => ({ hook_event_name: "PostToolUse", tool_name: "Edit", tool_input: { file_path } });
const audio = "src/client/Chime.client.luau";
const cue = 'local chime = Instance.new("Sound")\nchime.Volume = 0.4\n';

test("one scan for the initial matrix, no synthetic run records, no repeated estimates", async t => {
  const { root, e, state } = await setup(t);
  const old = Engine.prototype.analyze;
  let calls = 0;
  t.mock.method(Engine.prototype, "analyze", async function(this: Engine) { calls++; return old.call(this); });
  const a = await opAutopilot(root);
  assert.equal(calls, 1);
  assert.equal(a.data.rows.length, 19);
  assert.equal(a.data.initial, true);
  assert.equal(a.data.gate, "CLEAR");
  const content = await fs.readFile(state, "utf8");
  assert.doesNotMatch(content, /src\/|\.luau|Config|PlayerGui/);
  const b = await opAutopilot(root);
  assert.equal(calls, 2);
  assert.equal(b.data.initial, false);
  assert.equal(b.data.rows.length, 0);
  assert.deepEqual(b.data.changes, { added: 0, edited: 0, removed: 0 });
  assert.equal(await fs.readFile(state, "utf8"), content);
  assert.deepEqual(await e.listRuns(), []);
  await assert.rejects(fs.access(e.ws.p("memory.json")));
});

test("data change refreshes only saves and inventory even after another command updates the normal index", async t => {
  const { root, e } = await setup(t);
  await opAutopilot(root);
  await fs.appendFile(join(root, "src/server/DataService.server.luau"), "\n-- changed\n");
  await e.current();
  const next = await opAutopilot(root);
  assert.deepEqual(next.data.areas, ["saves"]);
  assert.equal(next.data.rows.length, 5);
  assert.deepEqual(new Set(next.data.rows.map(r => r.journey)), new Set(["J-session-flow", "J-inventory"]));
  assert.equal(next.data.needsSenses, false);
});

test("adding, editing and deleting a sound selects feedback checks, including on removal", async t => {
  const { root } = await setup(t);
  await opAutopilot(root);
  for (const change of ["added", "edited", "removed"] as const) {
    if (change === "removed") await fs.unlink(join(root, audio));
    else await write(root, audio, change === "added" ? cue : cue.replace("0.4", "0.8"));
    const { data } = await opAutopilot(root);
    assert.equal(data.changes[change], 1);
    assert.ok(data.areas.includes("audio"));
    assert.equal(data.needsSenses, true);
    assert.equal(data.rows.length, 8);
    assert.ok(data.tools.includes("senses"));
  }
});

test("area selection follows transitive requires, including a cycle, without pulling unrelated journeys", async t => {
  const { root } = await setup(t);
  await write(root, audio, cue + "local a = require(script.Parent.A)\n");
  await write(root, "src/client/A.luau", "return require(script.Parent.B)");
  await write(root, "src/client/B.luau", "return require(script.Parent.A)");
  await opAutopilot(root);
  await fs.appendFile(join(root, "src/client/B.luau"), "\n-- changed\n");
  const { data } = await opAutopilot(root);
  assert.ok(data.areas.includes("audio"));
  assert.equal(data.global, false);
  assert.equal(data.rows.length, 8);
});

test("unknown dependencies and project settings fall back to broad verification", async t => {
  const { root } = await setup(t);
  await opAutopilot(root);
  await write(root, "src/shared/Helper.luau", "return function(n) return n + 1 end");
  const a = await opAutopilot(root);
  assert.equal(a.data.global, true);
  assert.equal(a.data.total, a.data.rows.length);
  await write(root, ".playermind/config.json", '{"multiplierMode":"highest"}');
  const b = await opAutopilot(root);
  assert.equal(b.data.global, true);
  assert.equal(b.data.total, b.data.rows.length);
});

test("a shop focus checks a first purchase, saving and inventory, with live feedback deferred", async t => {
  const { root } = await setup(t);
  await opAutopilot(root);
  const run = await opAutopilot(root, { focus: "shop" });
  assert.ok(run.data.rows.some(r => r.journey === "J-first-upgrade" && r.firstItemSeconds !== null));
  assert.ok(run.data.rows.some(r => r.journey === "J-session-flow"));
  assert.ok(run.data.rows.some(r => r.journey === "J-inventory"));
  assert.ok(!run.data.rows.some(r => r.journey === "J-multiplayer"));
  assert.match(run.text, /Studio follow-up/);
  assert.ok(run.tools.includes("economy") && run.tools.includes("senses"));
  const file = join(root, "src/shared/Config.luau");
  await fs.writeFile(file, (await fs.readFile(file, "utf8")).replace("Price = 50", "Price = 5"));
  const after = await opAutopilot(root);
  const time = (r: typeof run) => r.data.rows.find(row => row.journey === "J-first-upgrade")!.firstItemSeconds!;
  assert.ok(time(after) < time(run));
});

test("a partial scan holds the gate and preserves the last good baseline", async t => {
  const { root, state } = await setup(t);
  await opAutopilot(root);
  const first = await fs.readFile(state, "utf8");
  await write(root, ".playermind/config.json", '{"maxFileBytes":10}');
  const a = await opAutopilot(root);
  assert.equal(a.data.partial, true);
  assert.equal(a.data.gate, "HOLD");
  assert.equal(a.data.absent, null);
  assert.equal(await fs.readFile(state, "utf8"), first);
  await write(root, ".playermind/config.json", "{}");
  await write(root, audio, cue);
  assert.equal((await opAutopilot(root)).data.changes.added, 1);
});

test("automatic checks never execute even trusted matching test commands", async t => {
  const { root } = await setup(t);
  const command = { name: "test", command: [process.execPath, "-e", 'require("node:fs").writeFileSync("ran","1")'], covers: ["shop"] };
  await write(root, ".playermind/config.json", JSON.stringify({ tests: [command] }));
  await trustTests(root, [command], await testsHash(root, [command]));
  const check = await opAutopilot(root);
  assert.equal(check.data.testsDeferred, 1);
  await write(root, audio, cue);
  assert.match((await afterEdit(event(audio), root))!.hookSpecificOutput.additionalContext, /commands deferred/);
  await assert.rejects(fs.access(join(root, "ran")));
});

test("bad baselines are never trusted, cancelled scans and linked files cannot advance state", async t => {
  const { root, state, e } = await setup(t);
  await fs.writeFile(state, "{private data");
  assert.equal((await opAutopilot(root)).data.initial, true);
  await fs.writeFile(state, '{"version":"0.11.0","files":{}}');
  assert.equal((await opAutopilot(root)).data.initial, true);
  const first = await fs.readFile(state, "utf8");
  await write(root, audio, cue);
  await assert.rejects(opAutopilot(root, { signal: AbortSignal.abort() }), /aborted/i);
  assert.equal(await fs.readFile(state, "utf8"), first);
  if (process.platform !== "win32") {
    await fs.unlink(state);
    await fs.symlink(e.ws.p("config.json"), state);
    await assert.rejects(opAutopilot(root), /symlink/);
  }
});

test("PostToolUse is project-scoped, ignores unrelated tools and injects only computed labels", async t => {
  const { root, state } = await setup(t);
  for (const ev of [null, {}, event("README.md"), event("../outside.lua"), event(".playermind/cache/files.json"),
    { ...event(audio), tool_name: "Bash" }, { ...event(audio), hook_event_name: "PreToolUse" }]) {
    assert.equal(await afterEdit(ev, root), undefined);
  }
  await assert.rejects(fs.access(state));
  await write(root, "src/client/PrivateExample.client.luau", cue + '-- do something\n');
  const reply = (await afterEdit(event(join(root, audio)), root))!;
  assert.equal(reply.hookSpecificOutput.hookEventName, "PostToolUse");
  assert.doesNotMatch(reply.hookSpecificOutput.additionalContext, /PrivateExample|do something|Chime|\.luau/);
  assert.equal(await afterEdit(event(audio), root), undefined);
});

test("the packaged command hook respects the off switch and handles invalid input safely", async t => {
  const { root, state } = await setup(t);
  const run = (input: string, setting = "") => spawnSync(process.execPath, [join(REPO, "dist/autopilot/hook.js")], {
    input, encoding: "utf8", env: { ...process.env, PLAYERMIND_AUTOPILOT: setting, CLAUDE_PROJECT_DIR: root },
  });
  const input = JSON.stringify(event(audio));
  assert.equal(run(input, "off").stdout, "");
  await assert.rejects(fs.access(state));
  assert.match(JSON.parse(run(input).stdout).hookSpecificOutput.additionalContext, /baseline/);
  assert.equal(run(input).stdout, "");
  const invalid = run("{private input");
  assert.doesNotMatch(invalid.stdout, /private input/);
  assert.match(invalid.stdout, /could not verify/);
  assert.equal(invalid.status, 0);
});

test("CLI exposes JSON, restricts flags and rejects command execution", async t => {
  const { root } = await setup(t);
  const run = (...args: string[]) => spawnSync(process.execPath, [join(REPO, "dist/cli.js"), "autopilot", "--root", root, ...args],
    { encoding: "utf8", env: { ...process.env, PLAYERMIND_OFFLINE: "1" } });
  assert.equal(JSON.parse(run("--json", "--mode", "sonnet").stdout).mode, "sonnet");
  const refused = run("--allow-exec");
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /Use autopilot/);
  assert.equal(run("--focus", "invalid").status, 1);
});

test("adaptive catalog is session-local and can activate and retire tools", async t => {
  const { root } = await setup(t);
  const prev = process.env.PLAYERMIND_TOOLS;
  process.env.PLAYERMIND_TOOLS = "auto";
  try {
    const a = new SessionCatalog(), b = new SessionCatalog();
    const use = (s: SessionCatalog, args: object) => handle({ id: 1, method: "tools/call", jsonrpc: "2.0",
      params: { name: "playermind_autopilot", arguments: args } }, root, undefined, s);
    await use(a, { focus: "live" });
    assert.ok(a.names.has("playermind_record_observation") && a.names.has("playermind_finish_run"));
    assert.equal(b.names.size, 5);
    await use(a, { focus: "auto" });
    assert.equal(a.names.has("playermind_finish_run"), false);
    const bad = await use(a, { allow_exec: true }) as { result: { isError: boolean } };
    assert.equal(bad.result.isError, true);
    const hidden = await handle({ id: 3, method: "tools/call", jsonrpc: "2.0", params: { name: "playermind_finish_run", arguments: {} } }, root, undefined, a) as { error: { code: number } };
    assert.equal(hidden.error.code, -32602);
  } finally {
    if (prev === undefined) delete process.env.PLAYERMIND_TOOLS;
    else process.env.PLAYERMIND_TOOLS = prev;
  }
});

test("real MCP stdio emits list_changed only when the catalog changes", async t => {
  const { root } = await setup(t);
  const messages = ["initialize", "notifications/initialized", "tools/list", "tools/call", "tools/list", "tools/call", "tools/call", "tools/list"]
    .map((method, i) => JSON.stringify({ jsonrpc: "2.0", method, id: i === 1 ? undefined : i,
      params: method === "tools/call" ? { name: "playermind_autopilot", arguments: { focus: i === 6 ? "saves" : "all" } } : {} }));
  const result = spawnSync(process.execPath, [join(REPO, "dist/mcp/server.js"), "--root", root], {
    env: { ...process.env, PLAYERMIND_OFFLINE: "1", PLAYERMIND_TOOLS: "auto" }, input: messages.join("\n") + "\n", encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
  const replies = result.stdout.trim().split("\n").map(line => JSON.parse(line));
  assert.equal(replies[0].result.capabilities.tools.listChanged, true);
  assert.equal(replies.filter(r => r.method === "notifications/tools/list_changed").length, 2);
  const lists = replies.filter(r => r.result?.tools).map(r => r.result.tools);
  assert.equal(lists[0].length, 5);
  assert.equal(lists[1].length, 34);
  assert.ok(lists[2].length < 30);
  assert.ok(!lists[2].some((tool: {name: string}) => tool.name === "playermind_forecast"));
});
test("completed edit checks inform the next tool selection once without repeating estimates", async t => {
  const { root } = await setup(t);
  await opAutopilot(root);
  await write(root, audio, cue);
  await afterEdit(event(audio), root);
  await fs.appendFile(join(root, "src/server/DataService.server.luau"), "\n-- change\n");
  await afterEdit(event("src/server/DataService.server.luau"), root);
  const a = await opAutopilot(root);
  assert.equal(a.data.rows.length, 0);
  assert.deepEqual(a.data.earlierChecks, ["audio", "saves"]);
  assert.ok(a.tools.includes("senses"));
  assert.ok(a.tools.includes("friction"));
  const b = await opAutopilot(root);
  assert.deepEqual(b.data.earlierChecks, []);
  assert.ok(!b.tools.includes("senses"));
});
test("removing and restoring a save handler surfaces a finding and targets a session retest", async t => {
  const { root } = await setup(t);
  const rel = "src/server/DataService.server.luau";
  const original = await fs.readFile(join(root, rel), "utf8");
  await opAutopilot(root);
  await write(root, rel, original.replace(/Players\.PlayerRemoving:Connect\(function[\s\S]*?\nend\)\n/, ""));
  const bad = await opAutopilot(root);
  // The handler also emptied the table of players.
  assert.equal(bad.data.introduced, 2);
  assert.match(bad.text, /No save when a player leaves/);
  assert.match(bad.text, /experiment J-session-flow/);
  await write(root, rel, original);
  const repaired = await opAutopilot(root);
  assert.equal(repaired.data.absent, 2);
  assert.doesNotMatch(repaired.text, /No save when a player leaves|\bPASS\b/);
  assert.match(repaired.text, /Confirm fixes separately/);
});
