// Gameplay agents against test/fake-game.mjs. These tests prove the agents' logic, statuses
// and safety limits. They say nothing about a real Studio, which has to be tested by hand.
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Engine } from "../src/engine.js";
import { opPlay, type PlayOptions } from "../src/play/ops.js";
import { fit, setPace } from "../src/play/control.js";
import { check, GoalError, parseGoal, progress, type Reading } from "../src/play/goal.js";
import { added, sortErrors } from "../src/play/errors.js";
import { literal, remoteCall, serverProbe } from "../src/play/luau.js";
import { compareSessions, load, type Session } from "../src/play/store.js";
import { setLauncher } from "../src/studio/client.js";
import { resetSessions } from "../src/studio/project.js";
import { PassThrough } from "node:stream";
import { main } from "../src/cli.js";
import { handle, serve } from "../src/mcp/server.js";
import { REPO, write } from "./helpers.js";

type Ctx = import("node:test").TestContext;
delete process.env.PLAYERMIND_STUDIO;
const PACE = process.env.LUAU_BIN ? 0.02 : 0.005;
setPace(PACE);
afterEach(() => { setLauncher(undefined); resetSessions(); });

const SERVER = `local Players = game:GetService("Players")
local Give = game.ReplicatedStorage.Remotes.Give
Players.PlayerAdded:Connect(function(player)
  local stats = Instance.new("Folder")
  stats.Name = "leaderstats"
  local coins = Instance.new("IntValue")
  coins.Name = "Coins"
  coins.Parent = stats
  stats.Parent = player
end)
Give.OnServerEvent:Connect(function(player, amount)
  player.leaderstats.Coins.Value += amount
end)
`;
const CONFIG = `return { StartingCoins = 0, CoinsPerClick = 5, Items = { { Name = "Wooden Sword", Price = 20 }, { Name = "Iron Sword", Price = 90 } } }\n`;

type Thing = Record<string, unknown>;
const pad = (name: string, x: number, effect?: object, more: object = {}): Thing => ({ names: ["Workspace", ...name.split(".")], kind: "touch", pos: [x, 3, 0], effect, ...more });
const prompt = (name: string, x: number, effect?: object, more: object = {}): Thing => ({ names: ["Workspace", ...name.split("."), "ProximityPrompt"], kind: "prompt", pos: [x, 3, 0], effect, ...more });
const coins = (add: number) => ({ add: { Coins: add } });

async function setup(t: Ctx, game: Record<string, unknown>, opts: { source?: string } = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "pm-play-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await write(root, "default.project.json", JSON.stringify({ name: "Swords", tree: { $className: "DataModel", ServerScriptService: { Server: { $path: "src/server" } }, ReplicatedStorage: { Shared: { $path: "src/shared" } } } }));
  await write(root, "src/server/Main.server.luau", SERVER);
  await write(root, "src/shared/Config.luau", CONFIG);
  await new Engine(root).ws.init();
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "pm-game-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "world.json"), log = path.join(dir, "log");
  const world = { log, studios: [{ id: "s1", name: "Swords", scripts: [
    { names: ["ServerScriptService", "Server", "Main"], className: "Script", source: opts.source ?? SERVER },
    { names: ["ReplicatedStorage", "Shared", "Config"], className: "ModuleScript", source: CONFIG }] }], game: { pace: PACE, stats: { Coins: 0 }, ...game } as Record<string, unknown> };
  const saveWorld = async () => { await fs.writeFile(file, JSON.stringify(world)); await fs.rm(file + ".state", { force: true }); };
  await saveWorld();
  setLauncher({ command: process.execPath, args: [path.join(REPO, "test/fake-game.mjs"), file, process.env.LUAU_BIN ?? ""], settle: 5 });
  const calls = async () => (await fs.readFile(log, "utf8").catch(() => "")).trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as Record<string, any>);
  const state = async () => JSON.parse(await fs.readFile(file + ".state", "utf8")) as { playing: boolean; stats: Record<string, unknown> };
  const play = async (o: PlayOptions) => {
    const first = await opPlay(root, { action: "run", ...o });
    const { confirm } = first.data as { confirm: string };
    return opPlay(root, { action: "run", ...o, confirm });
  };
  const run = async (o: PlayOptions) => { const r = await play(o); return { text: r.text, all: (r.data as { sessions: Session[] }).sessions, s: (r.data as { sessions: Session[] }).sessions[0]!, o: (r.data as { sessions: Session[] }).sessions[0]!.outcome }; };
  return { root, dir, world, saveWorld, calls, state, play, run };
}
const reading = (o: Partial<Reading>): Reading => ({ t: 0, players: 1, published: false, alive: true, pos: [0, 0, 0], stats: {}, attrs: {}, tools: [], things: [], targets: {}, more: false, ...o });

test("nothing starts before the confirmation, and it is bound to the test", async (t) => {
  const w = await setup(t, { things: [pad("Coin", 20, coins(5))] });
  const p = await opPlay(w.root, { action: "run", scenario: "P-earn" });
  const { confirm } = p.data as { confirm: string };
  assert.match(p.text, /Nothing was started yet/);
  const other = await opPlay(w.root, { action: "run", scenario: "P-earn", maxActions: 41, confirm });
  assert.match(other.text, /doesn't fit this test/);
  w.world.studios[0]!.scripts[0]!.source += "\n-- edited";
  await w.saveWorld();
  assert.match((await opPlay(w.root, { action: "run", scenario: "P-earn", confirm })).text, /doesn't fit this test/);
  assert.ok((await w.calls()).every((c) => ["get_studio_state", "list_roblox_studios", "execute_luau"].includes(c.name) && (!c.code || /^-- (?:Read-only|playermind place check)/.test(c.code))));
  assert.match((await opPlay(w.root, { action: "list" })).text, /no gameplay sessions/);
});

test("earning from a touch pad passes with evidence, and the playtest is stopped", async (t) => {
  const w = await setup(t, { things: [pad("Coin", 20, { ...coins(5), once: true })] });
  const { o, text, s } = await w.run({ scenario: "P-earn" });
  assert.equal(o.status, "PASS", text);
  assert.deepEqual(o.checks, [{ text: "Coins up by 5", met: true, actual: "5, was 0" }]);
  assert.match(o.steps.at(-1)!.result, /Coins 0 → 5/);
  assert.equal((await w.state()).playing, false);
  assert.equal(s.code.compared, 2);
  for (const part of ["PASS: Earn 5 Coins", "Session: play-", "Agent: Beginner", "Environment: Roblox Studio playtest", "### Reproduce", "### Limits", "Matches the analysed code"]) assert.ok(text.includes(part), part);
  assert.deepEqual(await load(new Engine(w.root).ws, s.id), JSON.parse(JSON.stringify(s)));
});

test("the player's name stays out of everything that is saved", async (t) => {
  const w = await setup(t, { things: [], buttons: [{ names: ["HUD", "Click"], text: "Click me", effect: { ...coins(5), clientError: "Players.SecretTester77.PlayerGui.HUD:3: boom" } }] });
  const { o, text } = await w.run({ scenario: "P-earn" });
  assert.equal(o.status, "FAIL", text);
  assert.match(o.summary, /1 error/);
  assert.match(o.errors[0]!.message, /Players\.LocalPlayer\.PlayerGui/);
  const saved = await fs.readdir(path.join(w.root, ".playermind/play"));
  assert.ok(!(await fs.readFile(path.join(w.root, ".playermind/play", saved[0]!), "utf8")).includes("SecretTester77"));
  assert.ok(!text.includes("SecretTester77"));
});

test("a purchase needs earning first, then the right offer and a held key", async (t) => {
  const w = await setup(t, { things: [
    pad("Farm", 10, coins(10)), prompt("Shop.Lamp", 30, undefined, { text: "Look" }),
    prompt("Shop.Sword", 40, { price: ["Coins", 20], tool: "Wooden Sword" }, { text: "Buy Wooden Sword", hold: 0.5, key: "F" })] });
  const { o, text } = await w.run({ scenario: "P-buy" });
  assert.equal(o.status, "PASS", text);
  assert.match(o.steps.at(-1)!.action, /hold F for 0.5 s at Workspace\.Shop\.Sword/);
  assert.match(o.steps.at(-1)!.result, /Coins 20 → 0, got the tool Wooden Sword/);
  assert.ok(o.steps.filter((x) => /Farm/.test(x.action)).length >= 2);
});

test("a named offer is bought with money earned elsewhere", async (t) => {
  const w = await setup(t, { things: [pad("Farm", 10, coins(10))], buttons: [{ names: ["Shop", "Buy"], text: "Buy", effect: { price: ["Coins", 20], tool: "Sword" } }] });
  const { o, text } = await w.run({ goal: { preset: "buy", stat: "Coins", amount: 20, targets: ["PlayerGui.Shop.Buy"] } });
  assert.equal(o.status, "PASS", text);
  assert.equal(o.steps.filter((x) => /^click/.test(x.action)).length, 1);
});

test("a goal that can't be met fails and names no cause it doesn't know", async (t) => {
  const w = await setup(t, { things: [prompt("Sign", 10)] });
  const { o, text } = await w.run({ goal: { preset: "earn", stat: "Coins", amount: 5 }, agent: "casual" });
  assert.equal(o.status, "FAIL", text);
  assert.equal(o.cause, "unclear");
  assert.equal(o.checks[0]!.met, false);
});

test("income without input is never credited to the agent", async (t) => {
  const w = await setup(t, { things: [prompt("Sign", 10)], income: { Coins: 50 } });
  const a = await w.run({ goal: { preset: "earn", stat: "Coins", amount: 5 } });
  assert.equal(a.o.status, "NOT_VERIFIED", a.text);
  assert.match(a.o.summary, /income without any input/);
  const b = await w.run({ goal: { conditions: [{ kind: "stat", name: "Coins", op: ">=", value: 0 }] } });
  assert.match(b.o.summary, /already true before/);
});

test("statuses separate a test that couldn't run from a broken game", async (t) => {
  const cases: [string, Record<string, unknown>, PlayOptions, string, RegExp, string?][] = [
    ["two players", { players: 2, things: [pad("A", 9)] }, { scenario: "P-explore" }, "BLOCKED", /2 players/, "test-setup"],
    ["wrong path", {}, { goal: { preset: "reach", targets: ["Workspace.Nowhere"] } }, "BLOCKED", /has no Workspace\.Nowhere/, "test-setup"],
    ["empty place", {}, { scenario: "P-explore" }, "BLOCKED", /Found no prompt/, "test-setup"],
    ["play doesn't start", { wontStart: true }, { scenario: "P-explore" }, "BLOCKED", /did not start/, "environment"],
    ["new tool schema", { newArgument: true }, { scenario: "P-explore" }, "BLOCKED", /also needs mode/, "environment"],
    ["input refused", { noInput: true, things: [prompt("A", 3), prompt("B", 4), prompt("C", 5)] }, { scenario: "P-explore" }, "BLOCKED", /refused input 3 times/, "environment"],
    ["stuck", { stuck: true, things: [pad("A", 30)] }, { scenario: "P-explore" }, "FAIL", /softlock/, "game"],
    ["no respawn", { noRespawn: true, things: [pad("Lava", 30, { kill: true })] }, { scenario: "P-explore" }, "FAIL", /did not respawn/, "game"],
    ["unreachable", { things: [pad("A", 9), pad("Far", 60, undefined, { blocked: true })] }, { scenario: "P-explore" }, "FAIL", /Not reached: Workspace\.Far/, "unclear"],
    ["connection lost", { deafAfter: 1, things: [pad("A", 9), pad("B", 30)] }, { scenario: "P-explore" }, "NOT_VERIFIED", /could not be read|ended early/, "environment"],
    ["script error", { things: [pad("A", 9, { error: "ServerScriptService.Server.Main:12: attempt to index nil" })] }, { scenario: "P-explore" }, "FAIL", /1 error/, "game"],
    ["everything used", { things: [pad("A", 9), pad("A", 30), prompt("B", 50)] }, { scenario: "P-explore" }, "PASS", /Used 3 interaction/],
    ["joined", { stats: { Coins: 0 } }, { scenario: "P-join" }, "PASS", /held after joining/],
    ["no leaderstats", { stats: {} }, { scenario: "P-join" }, "FAIL", /did not hold/, "game"],
  ];
  for (const [name, game, o, status, summary, cause] of cases) {
    const w = await setup(t, game);
    const r = await w.run(o);
    assert.equal(r.o.status, status, `${name}: ${r.text}`);
    assert.match(r.o.summary, summary, name);
    if (cause) assert.equal(r.o.cause, cause, name);
    if (name !== "play doesn't start") assert.equal((await w.state()).playing, false, `${name}: the playtest is stopped`);
    if (name === "script error") assert.equal(r.o.errors[0]!.at, "src/server/Main.server.luau:12");
  }
});

test("a death with a respawn is counted and the session goes on", async (t) => {
  const w = await setup(t, { things: [pad("Lava", 12, { kill: true }), pad("Coin", 40, coins(5))] });
  const { o, text } = await w.run({ scenario: "P-earn", agent: "competitive" });
  assert.equal(o.status, "PASS", text);
  assert.equal(o.deaths, 1);
});

test("places are visited in order without using what stands there", async (t) => {
  const w = await setup(t, { things: [prompt("Door", 40, coins(99)), pad("Goal", 90)] });
  const { o, text } = await w.run({ goal: { preset: "visit", targets: ["Workspace.Goal", "Workspace.Door"] }, agent: "explorer" });
  assert.equal(o.status, "PASS", text);
  assert.ok(o.steps.findIndex((s) => /Goal/.test(s.action)) < o.steps.findIndex((s) => /Door/.test(s.action)));
  assert.ok(!(await w.calls()).some((c) => c.name === "user_keyboard_input"));
});

test("a menu can be opened to reach a button inside it", async (t) => {
  const w = await setup(t, { stats: { Coins: 30 }, buttons: [{ names: ["HUD", "OpenShop"], text: "Shop", effect: { open: "Shop.Buy" } }, { names: ["Shop", "Buy"], text: "Buy sword", hidden: true, effect: { price: ["Coins", 20], tool: "Sword" } }] });
  const { o, text } = await w.run({ goal: { preset: "item", item: "Sword" } });
  assert.equal(o.status, "PASS", text);
  assert.match(o.steps[0]!.result, /1 new button/);
});

test("a running playtest is joined and left running", async (t) => {
  const w = await setup(t, { playing: true, things: [pad("Coin", 20, coins(5))] });
  const { o, text } = await w.run({ scenario: "P-earn" });
  assert.equal(o.status, "PASS", text);
  assert.equal(o.joined, true);
  assert.equal((await w.state()).playing, true);
  assert.ok(!(await w.calls()).some((c) => c.name === "start_stop_play"));
  await assert.rejects(opPlay(w.root, { action: "run", scenario: "P-earn", repeat: 2 }), /Stop the running playtest/);
});

test("cancelling stops the playtest and still saves a session", async (t) => {
  const w = await setup(t, { things: [prompt("Sign", 10)] });
  const o: PlayOptions = { action: "run", goal: { preset: "earn", stat: "Coins", amount: 5 }, agent: "grinder" };
  const { confirm } = (await opPlay(w.root, o)).data as { confirm: string };
  const stop = new AbortController();
  const pending = opPlay(w.root, { ...o, confirm, signal: stop.signal });
  while (!(await w.calls()).some((c) => c.name === "character_navigation")) await new Promise((r) => setTimeout(r, 5));
  stop.abort();
  const r = await pending;
  const s = (r.data as { sessions: Session[] }).sessions[0]!;
  assert.equal(s.outcome.status, "NOT_VERIFIED");
  assert.match(s.outcome.summary, /cancelled/);
  assert.equal((await w.state()).playing, false);
});

test("a PASS on other code than the analysed one is not a PASS", async (t) => {
  const w = await setup(t, { things: [pad("Coin", 20, coins(5))] }, { source: SERVER + "\nprint('newer')\n" });
  const { o, text } = await w.run({ scenario: "P-earn" });
  assert.equal(o.status, "NOT_VERIFIED", text);
  assert.match(text, /Differs from the analysed code: src\/server\/Main\.server\.luau/);
  assert.match((await opPlay(w.root)).text, /P-earn \[GENERATED\]/);
});

test("the Exploit Tester finds a trusting remote and passes a careful one", async (t) => {
  const give = { names: ["ReplicatedStorage", "Remotes", "Give"], trusts: "Coins" };
  const bad = await setup(t, { remotes: [give] });
  const a = await bad.run({ scenario: "P-remotes" });
  assert.equal(a.o.status, "FAIL", a.text);
  assert.deepEqual(a.o.exploits[0], { remote: "ReplicatedStorage.Remotes.Give", payload: "negative", stat: "Coins", before: "0", after: "-1000000000" });
  const good = await setup(t, { remotes: [{ ...give, trusts: undefined, reward: { Coins: 5 }, error: "ServerScriptService.Server.Main:13: bad" }], income: { Coins: 1 } });
  const b = await good.run({ scenario: "P-remotes" });
  assert.equal(b.o.status, "PASS", b.text);
  assert.equal(b.o.steps.length, 7);
  assert.equal(b.o.errors.length, 1);
  const none = await setup(t, { remotes: [] });
  assert.equal((await none.run({ scenario: "P-remotes" })).o.status, "BLOCKED");
  await assert.rejects(opPlay(bad.root, { action: "run", scenario: "P-earn", agent: "exploit-tester" }), /only work together/);
});

test("after an exploit the next remote gets a clean playtest", async (t) => {
  const w = await setup(t, { remotes: ["A", "B"].map((n) => ({ names: ["ReplicatedStorage", n], trusts: "Coins" })) });
  const { o, text } = await w.run({ goal: { preset: "remotes", remotes: ["ReplicatedStorage.A", "ReplicatedStorage.B"] } });
  assert.deepEqual(o.exploits.map((x) => [x.remote, x.before]), [["ReplicatedStorage.A", "0"], ["ReplicatedStorage.B", "0"]], text);
  assert.equal((await w.calls()).filter((c) => c.name === "start_stop_play").length, 4);
});

test("malformed values never reach a published place without a second yes, and it takes no join to find out", async (t) => {
  const remotes = [{ names: ["ReplicatedStorage", "Remotes", "Give"], trusts: "Coins" }];
  const w = await setup(t, { published: true, remotes });
  await assert.rejects(w.run({ scenario: "P-remotes" }), /Nothing was started\. This place is published/);
  assert.ok(!(await w.calls()).some((c) => c.name === "start_stop_play"));
  assert.equal((await w.run({ scenario: "P-remotes", allowPublished: true })).o.status, "FAIL");
  // Studio can't be asked beforehand. The preview says so, and the running game decides.
  const h = await setup(t, { published: true, identity: "hidden", remotes });
  assert.match((await opPlay(h.root, { action: "run", scenario: "P-remotes" })).text, /doesn't say whether this place is published/);
  const { o } = await h.run({ scenario: "P-remotes" });
  assert.equal(o.status, "BLOCKED");
  assert.match(o.summary, /published/);
  assert.ok(!(await h.calls()).some((c) => c.code?.startsWith("-- playermind exploit")));
});

test("a yes to join a running game is not a yes to start one", async (t) => {
  const w = await setup(t, { playing: true, things: [pad("Coin", 20, coins(5))] });
  const { confirm } = (await opPlay(w.root, { action: "run", scenario: "P-earn" })).data as { confirm: string };
  w.world.game.playing = false;
  await w.saveWorld();
  assert.match((await opPlay(w.root, { action: "run", scenario: "P-earn", confirm })).text, /confirmation doesn't fit/);
  assert.ok(!(await w.calls()).some((c) => c.name === "start_stop_play"));
});

test("scenarios stay GENERATED until they ran on the current code", async (t) => {
  const w = await setup(t, { things: [pad("Coin", 20, coins(5))] });
  const before = (await opPlay(w.root)).data as { scenarios: { id: string; status: string; evidence: string[] }[] };
  assert.deepEqual(before.scenarios.map((s) => s.id), ["P-join", "P-earn", "P-buy", "P-explore", "P-remotes"]);
  assert.ok(before.scenarios.every((s) => s.status === "GENERATED"));
  assert.ok(before.scenarios.find((s) => s.id === "P-buy")!.evidence.includes("src/shared/Config.luau:1"));
  await w.run({ scenario: "P-earn" });
  assert.match((await opPlay(w.root)).text, /P-earn \[PASS\]/);
  await write(w.root, "src/server/Main.server.luau", SERVER + "\nprint('changed')\n");
  const text = (await opPlay(w.root)).text;
  assert.match(text, /P-earn \[GENERATED\]/);
  assert.match(text, /Older result on other code: PASS/);
});

test("repetitions show an unstable result, and versions can be compared", async (t) => {
  const w = await setup(t, { things: [pad("Coin", 20, coins(5))] });
  const a = await w.run({ scenario: "P-earn", repeat: 3 });
  assert.equal(a.all.length, 3);
  assert.match(a.text, /3 of 3 repetitions ran: 3 PASS/);
  await assert.rejects(opPlay(w.root, { action: "compare" }), /two versions/);
  const next = SERVER + "\nprint('v2')\n";
  await write(w.root, "src/server/Main.server.luau", next);
  w.world.studios[0]!.scripts[0]!.source = next;
  w.world.game.things = [prompt("Sign", 10)];
  await w.saveWorld();
  const b = await w.run({ session: a.s.id });
  assert.equal(b.o.status, "FAIL", b.text);
  assert.equal(b.s.scenario, "P-earn");
  const c = await opPlay(w.root, { action: "compare" });
  assert.match(c.text, /1 regression/);
  const flip = (s: Session, status: string): Session => ({ ...s, outcome: { ...s.outcome, status: status as "PASS" } });
  const change = (...list: Session[]) => compareSessions(list, a.s.code.studio, b.s.code.studio)[0]!.change;
  assert.equal(change(a.s, flip(b.s, "PASS")), "still passing");
  assert.equal(change(flip(a.s, "FAIL"), flip(b.s, "PASS")), "fixed");
  assert.equal(change(a.s, flip(a.s, "FAIL"), b.s), "unstable");
  assert.equal(change(a.s, flip(b.s, "BLOCKED")), "not comparable");
  assert.match((await opPlay(w.root, { action: "clear" })).text, /Deleted 4/);
});

test("goals are validated and conditions read from the history", () => {
  for (const bad of [null, [], { preset: "win" }, { preset: "earn", stat: "Coins", amount: -1 }, { preset: "reach" }, { preset: "reach", targets: ["PlayerGui.Shop"] }, { conditions: [] }, { conditions: [{ kind: "stat", name: "A\nB", op: ">=", value: 1 }] }, { preset: "explore", conditions: [{ kind: "tool", name: "x" }] }, { extra: 1 }]) assert.throws(() => parseGoal(bad), GoalError, JSON.stringify(bad));
  const g = parseGoal({ preset: "buy", stat: "Coins", amount: 20 });
  const h = [30, 45, 25, 60].map((Coins, t) => reading({ t, stats: { Coins } }));
  assert.equal(check(g, h)[0]!.met, true);
  assert.equal(check(g, [h[0]!, h[1]!])[0]!.met, false);
  assert.ok(progress(g, [reading({ stats: { Coins: 10 } })]) > progress(g, [reading({ stats: { Coins: 5 } })]));
  assert.equal(check(parseGoal({ conditions: [{ kind: "stat", name: "Coins", op: ">=", value: 0 }] }), [reading({ stats: { Coins: "nan" } })])[0]!.met, false);
});

test("names from the place can't leave their string in generated Luau", () => {
  const evil = 'x"} game:Shutdown() --\n]]\\';
  assert.match(literal(evil), /^"(?:[A-Za-z0-9 _]|\\\d{3})*"$/);
  for (const code of [serverProbe([["Workspace", evil]]), remoteCall(["ReplicatedStorage", evil], "nan")]) assert.ok(!code.includes("Shutdown()"));
});

test("arguments follow the schema that Studio reports", () => {
  const schema = { properties: { studioId: {}, datamodel_type: { enum: ["Client"] } }, required: ["studioId"] };
  assert.deepEqual(fit("x", schema, { studio_id: "a", datamodel_type: "client" }), { studioId: "a", datamodel_type: "Client" });
  assert.throws(() => fit("x", schema, { studio_id: "a", speed: 1 }), /has no speed/);
  assert.throws(() => fit("x", schema, { studio_id: "a", datamodel_type: "Server" }), /doesn't accept/);
  assert.throws(() => fit("x", schema, {}), /also needs studioId/);
});

test("errors are sorted by where they come from", () => {
  const e = sortErrors({ server: ["ServerScriptService.A:3: boom", "ServerScriptService.A:3: boom", "ServerScriptService.Data:9: 403: Cannot store value. Studio access to APIs is not allowed"], client: ["Failed to load sound rbxassetid://1", "something else"] }, null);
  assert.deepEqual(e.map((x) => [x.kind, x.count, x.at]), [["code", 2, "ServerScriptService.A:3"], ["environment", 1, "ServerScriptService.Data:9"], ["environment", 1, undefined], ["other", 1, undefined]]);
  assert.deepEqual(added(["a", "b"], ["a", "b", "b", "c"]), ["b", "c"]);
});

test("the MCP tool and the CLI preview, run and refuse bad input", async (t) => {
  const w = await setup(t, { things: [pad("Coin", 20, coins(5))] });
  const call = async (args: object) => (await handle({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "playermind_play", arguments: args } }, w.root) as { result: { content: { text: string }[]; isError?: boolean } }).result;
  assert.match((await call({})).content[0]!.text, /P-earn \[GENERATED\]/);
  const goal = { preset: "earn", stat: "Coins", amount: 5 };
  const code = /confirm "(\w+)"/.exec((await call({ action: "run", goal, max_actions: 5 })).content[0]!.text)![1]!;
  assert.match((await call({ action: "run", goal, max_actions: 5, confirm: code })).content[0]!.text, /^## PASS/);
  for (const bad of [{ action: "run" }, { action: "run", scenario: "P-nope" }, { action: "run", goal, repeat: 9 }, { action: "run", goal: { preset: "earn", stat: "Coins", amount: 5, code: "x" } }, { action: "run", goal, seed: "a b" }, { action: "report", session: "../x" }]) assert.equal((await call(bad)).isError, true, JSON.stringify(bad));

  let out = "";
  const write0 = process.stdout.write, error0 = process.stderr.write;
  const cli = async (...a: string[]) => {
    out = "";
    process.stdout.write = process.stderr.write = ((x: string) => { out += x; return true; }) as typeof process.stdout.write;
    try { return await main(["play", ...a, "--root", w.root]); } finally { process.stdout.write = write0; process.stderr.write = error0; }
  };
  assert.equal(await cli("run", "P-earn"), 0);
  assert.equal(await cli("run", "P-earn", "--confirm", /confirm "(\w+)"/.exec(out)![1]!), 0);
  assert.match(out, /## PASS/);
  assert.equal(await cli("report"), 0);
  assert.notEqual(await cli("list", "--confirm", "x"), 0);
  assert.notEqual(await cli("run", "P-earn", "--repeat", "x"), 0);
});

test("a client that disconnects does not leave the playtest running", async (t) => {
  const w = await setup(t, { things: [prompt("Sign", 10)] });
  const args = { action: "run", goal: { preset: "earn", stat: "Coins", amount: 5 }, agent: "grinder", max_minutes: 30 };
  const { confirm } = (await opPlay(w.root, { action: "run", goal: args.goal, agent: "grinder", maxMinutes: 30 })).data as { confirm: string };
  const input = new PassThrough();
  const served = serve(w.root, input, new PassThrough());
  input.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "playermind_play", arguments: { ...args, confirm } } }) + "\n");
  while (!(await w.calls()).some((c) => c.name === "character_navigation")) await new Promise((r) => setTimeout(r, 5));
  input.end();
  await served;
  assert.equal((await w.state()).playing, false);
  assert.match((await opPlay(w.root, { action: "report" })).text, /The session was cancelled/);
});
