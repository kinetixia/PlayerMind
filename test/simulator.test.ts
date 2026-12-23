// The simulated Roblox: files it reads, walls it can't cross, and what a run may claim.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { readBinary, isBinary } from "../src/sim/binary.js";
import { rehearse } from "../src/sim/index.js";
import { judge, type Problem } from "../src/sim/judge.js";
import { looseWorld, readWorld } from "../src/sim/place.js";
import { runWorld, type Phase, type Raw } from "../src/sim/run.js";
import { readXml } from "../src/sim/xml.js";
import { REPO, write } from "./helpers.js";

const server = (text: string, name = "Main") => looseWorld([{ path: "ServerScriptService." + name, side: "server", text }]);
const said = (raw: Raw) => raw.errors.map((e) => e.message).join("\n");

/** A small .rbxl: a folder with a script and a value under two services. */
function rbxl(source: string): Buffer {
  const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
  const str = (s: string) => Buffer.concat([u32(Buffer.byteLength(s)), Buffer.from(s)]);
  const zig = (n: number) => (n << 1) ^ (n >> 31);
  const woven = (v: number[]) => { const b = Buffer.alloc(v.length * 4); v.forEach((n, i) => { for (let k = 0; k < 4; k++) b[k * v.length + i] = (zig(n) >>> (24 - 8 * k)) & 255; }); return b; };
  const refs = (v: number[]) => woven(v.map((n, i) => n - (i ? v[i - 1]! : 0)));
  const chunk = (name: string, data: Buffer) => Buffer.concat([Buffer.from(name.padEnd(4, "\0"), "latin1"), u32(0), u32(data.length), u32(0), data]);
  const classes: [string, number, string][] = [["ServerScriptService", 0, "ServerScriptService"], ["Workspace", 1, "Workspace"], ["Script", 2, "Main"], ["IntValue", 3, "Score"]];
  const parts = [Buffer.from("<roblox!\x89\xff\r\n\x1a\n\0\0", "latin1"), u32(classes.length), u32(classes.length), Buffer.alloc(8)];
  classes.forEach(([c, id], i) => parts.push(chunk("INST", Buffer.concat([u32(i), str(c), Buffer.from([0]), u32(1), refs([id])]))));
  classes.forEach(([, , n], i) => parts.push(chunk("PROP", Buffer.concat([u32(i), str("Name"), Buffer.from([1]), str(n)]))));
  parts.push(chunk("PROP", Buffer.concat([u32(2), str("Source"), Buffer.from([1]), str(source)])));
  parts.push(chunk("PROP", Buffer.concat([u32(3), str("Value"), Buffer.from([3]), woven([42])])));
  parts.push(chunk("PRNT", Buffer.concat([Buffer.from([0]), u32(4), refs([0, 1, 2, 3]), refs([-1, -1, 0, 1])])));
  parts.push(chunk("END", Buffer.from("</roblox>")));
  return Buffer.concat(parts);
}

test("a saved place is read and played without Studio", async () => {
  const root = await fs.mkdtemp(path.join((await import("node:os")).tmpdir(), "pm-place-"));
  await fs.writeFile(path.join(root, "game.rbxl"), rbxl("assert(workspace.Score.Value == 42)\nerror('reached')"));
  const world = await readWorld(root), raw = await runWorld(world, { phases: [] });
  assert.equal(world.scripts, 1);
  assert.match(said(raw), /reached/);
  assert.doesNotMatch(said(raw), /assertion/);
  assert.equal(judge(raw, world)[0]!.at!.line, 2);
});

test("a damaged place ends in an error, never in a crash or a hang", () => {
  const good = rbxl("print(1)");
  assert.ok(isBinary(good));
  let read = 0;
  for (let i = 14; i < good.length; i++) for (const b of [good.subarray(0, i), Buffer.from(good.map((x, k) => k === i ? x ^ 255 : x))]) {
    const from = performance.now();
    try { readBinary(b); read++; } catch (e) { assert.ok(e instanceof Error); }
    assert.ok(performance.now() - from < 2000, `Byte ${i} took too long`);
  }
  assert.ok(read > 0);
  for (const text of ["", "<roblox", "<roblox version='4'><Item class='Script'>", "<roblox><Item></Item></roblox>", "<roblox>" + "<Item class=\"Folder\">".repeat(5000)]) {
    try { readXml(text); } catch (e) { assert.ok(e instanceof Error); }
  }
});

test("a game one folder down is found, but only when there is no doubt", async () => {
  const root = await fs.mkdtemp(path.join((await import("node:os")).tmpdir(), "pm-below-"));
  const project = JSON.stringify({ name: "g", tree: { $className: "DataModel", ServerScriptService: { $path: "src" } } });
  await write(root, "game/default.project.json", project);
  await write(root, "game/src/Main.server.luau", "print(1)");
  assert.equal((await readWorld(root)).scripts, 1);
  await write(root, "other/default.project.json", project);
  await assert.rejects(readWorld(root), /no Rojo project/);
});

test("game code has no files, no network, no process and no way into the simulator", async () => {
  const raw = await runWorld(server(`
for _, name in { "io", "package", "dofile", "loadfile", "ffi", "host", "R" } do
  assert(getfenv()[name] == nil, name)
  assert(_G[name] == nil, name)
end
assert(os.execute == nil and os.getenv == nil and os.remove == nil)
assert(debug.getregistry == nil and debug.getupvalue == nil and debug.setmetatable == nil)
assert(getmetatable("").__index ~= nil or true)
local ok = pcall(function() getmetatable(game).__index = nil end)
assert(not ok)
local fine, answer = pcall(function() return game:GetService("HttpService"):GetAsync("https://example.com") end)
assert(not fine or type(answer) ~= "string" or #answer < 200)
error("end of checks")`), { phases: [] });
  assert.deepEqual(raw.errors.map((e) => e.message.replace(/^.*?: /, "")), ["end of checks"]);
});

test("code that never ends or eats memory is stopped and the rest still runs", async () => {
  const world = looseWorld([
    { path: "ServerScriptService.Spin", side: "server", text: "while true do end" },
    { path: "ServerScriptService.Eat", side: "server", text: "local t = {}\nwhile true do t[#t + 1] = string.rep('x', 1e6) .. #t end" },
    { path: "ServerScriptService.Fine", side: "server", text: "task.wait(1)\nerror('still here')" },
  ]);
  const raw = await runWorld(world, { phases: [], seconds: 25 });
  assert.match(said(raw), /exhausted allowed execution time/);
  assert.match(said(raw), /still here/);
});

test("secrets in messages never reach the report", async () => {
  const raw = await runWorld(server("error('_|WARNING:-DO-NOT-SHARE-THIS.--Sharing-this-will-allow-someone-to-log-in-as-you-and-to-steal-your-ROBUX-and-items.|_" + "A1".repeat(120) + "')"), { phases: [] });
  assert.equal(raw.errors.length, 1);
  assert.doesNotMatch(JSON.stringify(raw), /A1A1A1A1/);
});

test("trouble next to something that isn't in the project is never called certain", async () => {
  const world = server("local map = workspace:WaitForChild('Map')\nlocal d = map.Door\nd.Lock.Value += nil\nlocal x = nil\nx.y = 1");
  for (const p of judge(await runWorld(world), world)) assert.notEqual(p.certainty, "sure", p.title);
});

/** A save system with a session lock. TRIES decides whether loading still succeeds once the data stores work again. */
const saves = (o: { tries?: number; lock?: string; release?: string; guard?: boolean; shown?: boolean; bad?: string }) => `
local DSS = game:GetService("DataStoreService")
local store, locks = DSS:GetDataStore("PlayerData"), DSS:GetDataStore("SessionLocks")
local data, loaded, since = {}, {}, {}
local function try(f)
	for i = 1, ${o.tries ?? 20} do
		local ok, result = pcall(f)
		if ok then return true, result end
		task.wait(2)
	end
	return false
end
game.Players.PlayerAdded:Connect(function(p)
	local key = "Player_" .. p.UserId
	since[p] = os.time()
	local ok, record = try(function()
		return store:UpdateAsync(key, function(old)
			old = old or { Data = { Cash = 0, Upgrades = { Speed = 0 } } }
			${o.lock ?? ""}
			return old
		end)
	end)
	local d = ok and record.Data or { Cash = 0, Upgrades = { Speed = 0 } }
	data[p], loaded[p] = d, ok
	${o.shown === false ? "" : `local stats = Instance.new("Folder")
	stats.Name = "leaderstats"
	local cash = Instance.new("IntValue", stats)
	cash.Name, cash.Value = "Cash", d.Cash
	cash.Changed:Connect(function(v) d.Cash = v end)
	stats.Parent = p`}
	while p.Parent do task.wait(1) ${o.shown === false ? "d.Cash += 5" : "cash.Value += 5"} if d.Cash > 50 then d.Upgrades.Speed = 3 end end
end)
game.Players.PlayerRemoving:Connect(function(p)
	local d = data[p]
	if not d ${o.guard === false ? "" : "or not loaded[p]"} then ${o.bad ?? ""} return end
	try(function()
		store:UpdateAsync("Player_" .. p.UserId, function(old)
			old = old or {}
			old.Data = d
			${o.release ?? ""}
			return old
		end)
	end)
end)`;
const lost = async (text: string) => { const world = server(text); return judge(await runWorld(world), world).filter((p) => p.kind === "data-loss"); };

test("giving a save lock back after a data store failure is not a wiped save", { concurrency: 4 }, async (t) => {
  const lock = 'old.Lock = { Job = "a", Time = os.time() }';
  const cases = {
    "lock in the record": { lock, release: "old.Lock = nil" },
    "lock set to zero": { lock: "old.Lock = os.time()", release: "old.Lock = 0" },
    "lock in a store of its own": { lock: 'task.spawn(function() locks:SetAsync(key, os.time()) end)', release: 'task.spawn(function() locks:SetAsync("Player_" .. p.UserId, 0) end)' },
    "lock key removed": { lock: 'task.spawn(function() locks:SetAsync(key, os.time()) end)', release: 'task.spawn(function() locks:RemoveAsync("Player_" .. p.UserId) end)' },
    "marked as online": { lock: "old.Online = 1", release: "old.Online = 0" },
    "length of the visit": { release: "old.Seconds = os.time() - since[p]" },
    "gives up loading": { tries: 3, lock, release: "old.Lock = nil" },
  };
  await Promise.all(Object.entries(cases).map(([name, o]) => t.test(name, async () => assert.deepEqual(await lost(saves(o)), []))));
});

test("a save that is really wiped is certain, also when the screen never shows it", { concurrency: 4 }, async (t) => {
  const lock = { lock: "old.Lock = os.time()", release: "old.Lock = nil" };
  await Promise.all([
    t.test("saved over", async () => {
      const [p] = await lost(saves({ ...lock, tries: 3, guard: false }));
      assert.deepEqual([p!.severity, p!.certainty], ["critical", "sure"]);
      assert.match(p!.detail, /PlayerData held Data\.Cash [\d,]+ instead of [\d,]+\. At the next visit the player had [\d,]+ Cash instead of [\d,]+\./);
      assert.doesNotMatch(p!.detail, /Lock/);
    }),
    t.test("removed", async () => {
      const [p] = await lost(saves({ ...lock, tries: 3, bad: 'try(function() store:RemoveAsync("Player_" .. p.UserId) end)' }));
      assert.deepEqual([p!.severity, p!.certainty], ["critical", "sure"]);
      assert.match(p!.detail, /held nothing for this player/);
    }),
    t.test("not shown to the player", async () => {
      const [p] = await lost(saves({ ...lock, tries: 3, guard: false, shown: false }));
      // The number is in a table of the server only, and the simulator reads it there.
      assert.equal(p!.certainty, "sure");
      assert.match(p!.detail, /At the next visit the player had [\d,]+ Cash/);
    }),
  ]);
});

test("one run serves both plugins, and a planted result file is not believed", async () => {
  const root = await fs.mkdtemp(path.join((await import("node:os")).tmpdir(), "pm-share-"));
  await write(root, "default.project.json", JSON.stringify({ name: "g", tree: { $className: "DataModel", ServerScriptService: { $path: "src" } } }));
  await write(root, "src/Main.server.luau", "error('broken')");
  await Promise.all([".playermind", ".rocore"].map((d) => fs.mkdir(path.join(root, d))));
  const [a, b] = await Promise.all([rehearse(root, ".playermind", ".rocore"), rehearse(root, ".rocore", ".playermind")]);
  assert.equal(Number(a!.reused) + Number(b!.reused), 1);
  assert.deepEqual(a!.problems.map((p) => p.key), b!.problems.map((p) => p.key));
  assert.equal(a!.problems[0]!.kind, "error");
  for (const text of ["{", "[]", '{"version":1}', JSON.stringify({ ...JSON.parse(await fs.readFile(path.join(root, ".rocore/rehearsal.json"), "utf8")), raw: { errors: "no" } })]) {
    await Promise.all([".playermind", ".rocore"].map((d) => fs.writeFile(path.join(root, d, "rehearsal.json"), text)));
    const r = await rehearse(root, ".playermind", ".rocore");
    assert.equal(r!.reused, false);
    assert.equal(r!.problems.length, 1);
  }
});

test("the packed simulator is the one in sim/, and rocore carries the same", async () => {
  const r = spawnSync(process.execPath, [path.join(REPO, "sim", "embed.mjs"), "--check"], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const h = createHash("sha256");
  for (const dir of ["sim", "sim/native", "sim/runtime", "src/sim"]) for (const f of (await fs.readdir(path.join(REPO, dir), { withFileTypes: true })).filter((x) => x.isFile()).sort((a, b) => a.name < b.name ? -1 : 1))
    h.update(f.name).update(await fs.readFile(path.join(REPO, dir, f.name)));
  // Change it together with test/rehearse.test.mjs in rocore.
  assert.equal(h.digest("hex").slice(0, 16), "92f2f411df496a11");
});

/** What a run of these scripts reports. */
async function played(scripts: { path: string; side: "client" | "server" | "module"; text: string }[]): Promise<Problem[]> {
  const world = looseWorld(scripts);
  return judge(await runWorld(world), world);
}
const STATS = `
local store = game:GetService("DataStoreService"):GetDataStore("A")
game.Players.PlayerAdded:Connect(function(player)
	local f = Instance.new("Folder") f.Name = "leaderstats"
	local c = Instance.new("IntValue") c.Name = "Coins" c.Value = 50 c.Parent = f
	f.Parent = player
end)
local remote = Instance.new("RemoteEvent") remote.Name = "Buy" remote.Parent = game.ReplicatedStorage
`;
const BUTTONS = `
local gui = Instance.new("ScreenGui") gui.Parent = game.Players.LocalPlayer:WaitForChild("PlayerGui")
for i, id in { "A", "B", "C" } do
	local b = Instance.new("TextButton") b.Name = id b.Size = UDim2.fromOffset(80, 40) b.Position = UDim2.fromOffset(100 * i, 100) b.Parent = gui
	b.Activated:Connect(function() game.ReplicatedStorage:WaitForChild("Buy"):FireServer(id) end)
end`;
const client = { path: "StarterPlayer.StarterPlayerScripts.Ui", side: "client" as const, text: BUTTONS };

test("a purchase that nobody has to pay for shows as a balance below zero", async () => {
  const shop = (check: string) => [{ path: "ServerScriptService.Main", side: "server" as const, text: STATS + `remote.OnServerEvent:Connect(function(player)
	local coins = player.leaderstats.Coins
	${check}
	coins.Value -= 40
end)` }, client];
  assert.ok((await played(shop(""))).some((p) => p.kind === "below-zero"));
  assert.ok(!(await played(shop("if coins.Value < 40 then return end"))).some((p) => p.kind === "below-zero"));
});

test("of several choices each one is used for a while, so the last doesn't hide the others", async () => {
  const raw = await runWorld(looseWorld([{ path: "ServerScriptService.Main", side: "server", text: STATS + `
local chosen = {}
remote.OnServerEvent:Connect(function(player, id) chosen[player] = id end)
local pad = Instance.new("Part") pad.Name = "Pad" pad.Anchored = true pad.Size = Vector3.new(8, 1, 8) pad.Position = Vector3.new(20, 1, 0) pad.Parent = workspace
local click = Instance.new("ClickDetector") click.Parent = pad
click.MouseClick:Connect(function(player)
	if chosen[player] == "A" then error("reached with A") end
end)` }, client]));
  assert.match(said(raw), /reached with A/);
});

test("waiting while a load fails is not a dead end", async () => {
  const text = `
local store = game:GetService("DataStoreService"):GetDataStore("A")
game.Players.PlayerAdded:Connect(function(player)
	local ok
	for i = 1, 3 do ok = pcall(store.GetAsync, store, player.UserId) if ok then break end task.wait(i) end
	if not ok then player:Kick("later") return end
	local f = Instance.new("Folder") f.Name = "leaderstats" f.Parent = player
end)`;
  const ui = (name: string) => ({ path: "StarterPlayer.StarterPlayerScripts.Ui", side: "client" as const, text: `game.Players.LocalPlayer:WaitForChild("${name}")` });
  assert.ok(!(await played([{ path: "ServerScriptService.Main", side: "server", text }, ui("leaderstats")])).some((p) => p.kind === "stuck"));
  assert.ok((await played([{ path: "ServerScriptService.Main", side: "server", text }, ui("leaderstat")])).some((p) => p.kind === "stuck"));
});

test("numbers that start over at every visit are not a lost save, an old amount is", async () => {
  const game = (keep: string, leave: string) => [{ path: "ServerScriptService.Main", side: "server" as const, text: `
local store = game:GetService("DataStoreService"):GetDataStore("A")
local remote = Instance.new("RemoteEvent") remote.Name = "Buy" remote.Parent = game.ReplicatedStorage
local function save(player) pcall(store.SetAsync, store, player.UserId, { Coins = player.leaderstats.Coins.Value, Joined = 1 }) end
game.Players.PlayerAdded:Connect(function(player)
	local _, saved = pcall(store.GetAsync, store, player.UserId)
	local f = Instance.new("Folder") f.Name = "leaderstats"
	local c = Instance.new("IntValue") c.Name = "Coins" c.Value = ${keep} c.Parent = f
	f.Parent = player
	while player.Parent do task.wait(50) save(player) end
end)
${leave}
remote.OnServerEvent:Connect(function(player) player.leaderstats.Coins.Value += 10 end)` }, client];
  const lost = async (keep: string, leave: string) => (await played(game(keep, leave))).filter((p) => p.kind === "not-saved" && p.certainty !== "possible");
  const leave = "game.Players.PlayerRemoving:Connect(save)";
  assert.deepEqual(await lost("50", leave), [], "coins of one round");
  assert.deepEqual(await lost("saved and saved.Coins or 50", leave), []);
  assert.equal((await lost("saved and saved.Coins or 50", "")).length, 1);
  // The save of somebody who is still there says nothing about the player who left.
  const others = "for _, other in game.Players:GetPlayers() do if other ~= player then save(other) end end";
  const leaving = async (text: string) => (await runWorld(looseWorld(game("saved and saved.Coins or 50", `game.Players.PlayerRemoving:Connect(function(player) ${text} end)`)))).back!.leaving;
  assert.equal(await leaving(others), 0);
  assert.equal(await leaving(others + " save(player)"), 1);
});

test("a map beside a project one folder down belongs to it", async () => {
  const root = await fs.mkdtemp(path.join((await import("node:os")).tmpdir(), "pm-beside-"));
  await write(root, "game/default.project.json", JSON.stringify({ name: "g", tree: { $className: "DataModel", ReplicatedStorage: { Remotes: { $className: "Folder", Gift: { $className: "RemoteEvent" } } }, ServerScriptService: { $path: "src" } } }));
  await write(root, "game/src/Main.server.luau", "game.ReplicatedStorage.Remotes.Gifts:FireAllClients()");
  await fs.writeFile(path.join(root, "game/Map.rbxl"), rbxl("print(1)"));
  const world = await readWorld(root);
  assert.ok(world.from.includes("game/Map.rbxl"));
  await fs.rm(path.join(root, "game/Map.rbxl"));
  const alone = await readWorld(root), p = judge(await runWorld(alone), alone).find((x) => x.kind === "misspelled");
  assert.match(p!.title, /has no Gifts, but it has Gift/);
  assert.equal(p!.certainty, "likely");
});

const FIELD = `
local store = game:GetService("DataStoreService"):GetDataStore("A")
local bags, field = {}, Instance.new("Folder") field.Parent = workspace
local function thing(name, x)
	local part = Instance.new("Part") part.Name = name part.Anchored = true part.Position = Vector3.new(x, 1, 0) part.Parent = field
	local click = Instance.new("ClickDetector") click.Parent = part
	return click.MouseClick, part
end
local function save(player) if bags[player] then pcall(store.SetAsync, store, player.UserId, { Coins = player.leaderstats.Coins.Value }) end end
game.Players.PlayerAdded:Connect(function(player)
	local ok, saved = pcall(store.GetAsync, store, player.UserId)
	if not ok then player:Kick("Please join again") return end
	local f = Instance.new("Folder") f.Name = "leaderstats"
	local c = Instance.new("IntValue") c.Name = "Coins" c.Value = saved and saved.Coins or 0 c.Parent = f
	f.Parent = player
	bags[player] = 0
end)
`;
const only = async (kind: string, text: string) => (await played([{ path: "ServerScriptService.Main", side: "server", text: FIELD + text }])).filter((p) => p.kind === kind);

test("every kind of mistake is told apart from the same code done right", { concurrency: 4 }, async (t) => {
  const leave = "\ngame.Players.PlayerRemoving:Connect(function(player) save(player) bags[player] = nil last[player] = nil end)";
  const remote = 'local remote = Instance.new("RemoteEvent") remote.Name = "Buy" remote.Parent = game.ReplicatedStorage\n';
  const ask = 'local ask = Instance.new("RemoteFunction") ask.Name = "Ask" ask.Parent = game.ReplicatedStorage\n';
  const receipt = (check: string, answer: string) => `
local shop, done = game:GetService("MarketplaceService"), {}
thing("Gems", 0):Connect(function(player) shop:PromptProductPurchase(player, 123) end)
shop.ProcessReceipt = function(receipt)
	local player = game.Players:GetPlayerByUserId(receipt.PlayerId)
	if not player or not bags[player] then return Enum.ProductPurchaseDecision.NotProcessedYet end
	if ${check} then player.leaderstats.Coins.Value += 500 end
	done[receipt.PurchaseId] = true
	${answer}
end`;
  const granted = "return Enum.ProductPurchaseDecision.PurchaseGranted";
  const pads = (body: string) => `thing("Pad", 0):Connect(function(player) ${body} end)`;
  const life = (body: string) => `game.Players.PlayerAdded:Connect(function(player) player.CharacterAdded:Connect(function(character) ${body} end) end)`;
  const pay = (check: string) => remote + `remote.OnServerEvent:Connect(function(player) if ${check} then last[player] = os.time() player.leaderstats.Coins.Value += 5 end end)`;
  const cases: [Problem["kind"], string, string, string, string?][] = [
    ["error", "a property with a typo", pads("player.Character.Humanoid.WalkSpeeed = 24"), pads("player.Character.Humanoid.WalkSpeed = 24")],
    ["error", "a method that doesn't exist", pads("player.leaderstats.Coins:SetValue(1)"), pads("player.leaderstats.Coins.Value = 1")],
    ["error", "sums with nothing", pads("local bonus = player:GetAttribute('Bonus') bags[player] += bonus"), pads("local bonus = player:GetAttribute('Bonus') or 1 bags[player] += bonus")],
    ["error", "an enum with a typo", "print(Enum.KeyCode.LeftShit)", "print(Enum.KeyCode.LeftShift)"],
    ["error", "LocalPlayer on the server", "print(game.Players.LocalPlayer.Name)", "print(#game.Players:GetPlayers())"],
    ["syntax", "a script that can't start", "local most = = 12", "local most = 12"],
    ["no-handler", "a question nobody answers", ask, ask + "ask.OnServerInvoke = function() return 1 end", 'print(game.ReplicatedStorage:WaitForChild("Ask"):InvokeServer())'],
    ["store-error", "loading without pcall", 'game.Players.PlayerAdded:Connect(function(player) print(store:GetAsync("x" .. player.UserId)) end)', 'game.Players.PlayerAdded:Connect(function(player) print(pcall(store.GetAsync, store, "x" .. player.UserId)) end)'],
    ["spam", "a reward for every message", pay("bags[player]"), pay("bags[player] and os.time() - (last[player] or 0) >= 86400"), BUTTONS],
    ["receipt-twice", "one receipt pays twice", receipt("true", granted), receipt("not done[receipt.PurchaseId]", granted)],
    ["receipt-refused", "a purchase that is never confirmed", receipt("not done[receipt.PurchaseId]", ""), receipt("not done[receipt.PurchaseId]", granted)],
    ["leak", "one more connection per life", life("workspace.ChildAdded:Connect(function() local _ = character.Name end)"), life("local c = workspace.ChildAdded:Connect(function() local _ = character.Name end) character.Destroying:Once(function() c:Disconnect() end)")],
    ["leak", "a loop that outlives the character", life("while true do task.wait(1) end"), life("while character.Parent do task.wait(1) end")],
  ];
  await Promise.all(cases.map(([kind, name, bad, good, ui]) => t.test(name, async () => {
    const run = (text: string) => played([{ path: "ServerScriptService.Main", side: "server" as const, text: FIELD + "local last = {}\n" + text + leave }, ...(ui ? [{ path: "StarterPlayer.StarterPlayerScripts.Ui", side: "client" as const, text: ui }] : [])]);
    const [wrong, right] = await Promise.all([run(bad), run(good)]);
    assert.ok(wrong.some((p) => p.kind === kind), `not found, only: ${wrong.map((p) => p.kind)}`);
    assert.deepEqual(right.map((p) => p.title), []);
  })));
});

test("loot that is paid for and stays in the bag is found, honest pay is not", { concurrency: 4 }, async (t) => {
  const trade = (pick: string, sell: string) => `
thing("Shop", 0):Connect(function(player) ${sell} end)
thing("Rock", 20):Connect(function(player) ${pick} end)
game.Players.PlayerRemoving:Connect(function(player) save(player) bags[player] = nil end)`;
  const pay = "player.leaderstats.Coins.Value += bags[player] * 5";
  await Promise.all([
    t.test("the bag stays full", async () => {
      const [p] = await only("paid-again", trade("bags[player] += 1", pay));
      assert.deepEqual([p!.severity, p!.certainty], ["high", "likely"]);
      assert.match(p!.title, /Shop\.ClickDetector pays again and again/);
      assert.match(p!.detail, /made the payment bigger/);
    }),
    t.test("the bag is emptied", async () => assert.deepEqual(await only("paid-again", trade("bags[player] += 1", pay + " bags[player] = 0")), [])),
    t.test("a machine fills up by itself", async () => assert.deepEqual(await only("paid-again", trade("if bags[player] == 0 then bags[player] = os.clock() end",
      "if bags[player] > 0 then player.leaderstats.Coins.Value += math.floor((os.clock() - bags[player]) * 50) bags[player] = os.clock() end")), [])),
    t.test("it pays from the start", async () => assert.deepEqual(await only("paid-again", trade("bags[player] += 1", "player.leaderstats.Coins.Value += 5")), [])),
  ]);
});

test("what a player built is gone after leaving, or it is reported", { concurrency: 3 }, async (t) => {
  const build = (leave: string, own = "player") => `
local made = {}
thing("Plot", 0):Connect(function(player)
	local tower = Instance.new("Part") tower.Anchored = true tower.Parent = workspace
	table.insert(made, { Owner = ${own}, Part = tower })
end)
game.Players.PlayerRemoving:Connect(function(player) save(player) bags[player] = nil ${leave} end)`;
  await Promise.all([
    t.test("it stays", async () => {
      const [p] = await only("left-behind", build(""));
      assert.deepEqual([p!.severity, p!.certainty], ["medium", "likely"]);
    }),
    t.test("it goes", async () => assert.deepEqual(await only("left-behind", build("for i = #made, 1, -1 do if made[i].Owner == player then made[i].Part:Destroy() table.remove(made, i) end end")), [])),
    t.test("it is meant to stay and belongs to a number", async () => assert.deepEqual(await only("left-behind", build("", "player.UserId")), [])),
  ]);
});

test("a server that shuts down has to wait for the last save", { concurrency: 3 }, async (t) => {
  const close = (text: string) => `
thing("Coin", 0):Connect(function(player) player.leaderstats.Coins.Value += 5 end)
game.Players.PlayerRemoving:Connect(function(player) save(player) bags[player] = nil end)
${text}`;
  const all = "for _, player in game.Players:GetPlayers() do";
  await Promise.all([
    t.test("it doesn't", async () => {
      const [p] = await only("not-saved-close", close(`game:BindToClose(function() ${all} task.spawn(save, player) end end)`));
      assert.deepEqual([p!.severity, p!.certainty], ["high", "likely"]);
    }),
    t.test("nothing is bound", async () => assert.match((await only("not-saved-close", close("")))[0]!.detail, /no script uses game:BindToClose/)),
    t.test("it does", async () => assert.deepEqual(await only("not-saved-close", close(`game:BindToClose(function() ${all} save(player) end end)`)), [])),
    t.test("it waits a while", async () => assert.deepEqual(await only("not-saved-close", close("game:BindToClose(function() task.wait(3) end)")), [])),
  ]);
});

test("the simulated player gets rich once, so late parts of the game run too", async () => {
  const text = FIELD + `
thing("Coin", 0):Connect(function(player) player.leaderstats.Coins.Value += 5 end)
thing("Palace", 20):Connect(function(player)
	local coins = player.leaderstats.Coins
	if coins.Value < 500000 then return end
	coins.Value -= 500000
	error("no palace yet")
end)
game.Players.PlayerRemoving:Connect(function(player) save(player) bags[player] = nil end)`;
  const world = looseWorld([{ path: "ServerScriptService.Main", side: "server", text }]);
  for (const phases of [undefined, ["play", "veteran"] as Phase[]]) {
    const raw = await runWorld(world, phases ? { phases } : {});
    assert.equal(raw.rich, true);
    // The newcomer with a full purse sees it first. Without them the veteran still does.
    assert.equal(raw.errors.find((e) => /no palace yet/.test(e.message))!.phase, phases ? "veteran" : "deeds");
  }
});

test("a message that no script sends is tried too, also with the amount below zero", { concurrency: 3 }, async (t) => {
  const pay = (body: string) => `
local gold = {}
game.Players.PlayerAdded:Connect(function(player) gold[player] = 0 end)
local function earn(player, n) gold[player] += n player.leaderstats.Coins.Value = gold[player] end
local remote = Instance.new("RemoteEvent") remote.Name = "Extra" remote.Parent = game.ReplicatedStorage
remote.OnServerEvent:Connect(function(player, a, b) ${body} end)`;
  await Promise.all([
    t.test("left over from testing", async () => assert.equal((await only("exploit", pay('if type(a) == "number" then earn(player, a) end'))).length, 1)),
    t.test("a gift", async () => assert.equal((await only("exploit", pay('if typeof(a) == "Instance" and type(b) == "number" and gold[player] >= b then earn(player, -b) earn(a, b) end'))).length, 1)),
    t.test("a gift that is checked", async () => assert.deepEqual(await only("exploit", pay('if typeof(a) == "Instance" and type(b) == "number" and b > 0 and gold[player] >= b then earn(player, -b) earn(a, b) end')), [])),
  ]);
});

test("the player hits a rock until it breaks, and the next one too", async () => {
  const raw = await runWorld(looseWorld([{ path: "ServerScriptService.Main", side: "server", text: FIELD + `
local broken = 0
local function rock()
	local left = 7
	local clicked, part = thing("Rock", 0)
	clicked:Connect(function(player)
		left -= 1
		if left > 0 then return end
		part:Destroy()
		broken += 1
		player.leaderstats.Coins.Value += 5
		if broken == 4 then error("four rocks") end
		task.delay(6, rock)
	end)
end
rock()` }]));
  assert.match(said(raw), /four rocks/);
});

test("a name that is wrong next to something a script made", async () => {
  const found = await played([{ path: "ServerScriptService.Main", side: "server", text: 'local f = Instance.new("Folder") f.Name = "Remotes" f.Parent = game.ReplicatedStorage' },
    { path: "StarterPlayer.StarterPlayerScripts.Ui", side: "client", text: 'game.ReplicatedStorage:WaitForChild("Remote")' }]);
  assert.ok(found.some((p) => p.kind === "misspelled" && /it has Remotes/.test(p.title)));
});

/** A client that builds buttons with one helper, and a server that listens to one remote. */
const panel = (server: string, client: string) => looseWorld([
  { path: "ServerScriptService.Main", side: "server", text: `
local remote = Instance.new("RemoteEvent")
remote.Name = "Act"
remote.Parent = game.ReplicatedStorage
${server}` },
  { path: "StarterPlayer.StarterPlayerScripts.Ui", side: "client", text: `
local remote = game.ReplicatedStorage:WaitForChild("Act")
local gui = Instance.new("ScreenGui")
gui.Parent = game.Players.LocalPlayer:WaitForChild("PlayerGui")
local function button(name, action)
	local b = Instance.new("TextButton")
	b.Name, b.Text, b.Size = name, name, UDim2.fromOffset(100, 40)
	b.Parent = gui
	b.Activated:Connect(action)
	return b
end
${client}` },
]);
const kinds = async (world: ReturnType<typeof looseWorld>) => { const raw = await runWorld(world); return { raw, found: judge(raw, world) }; };

test("every button of a helper is pressed, also when rows share one name", { concurrency: 2 }, async (t) => {
  const listen = `remote.OnServerEvent:Connect(function(player, n) if n == 9 then error("nine") end end)`;
  await Promise.all(["\"B\" .. i", "\"Row\""].map((name) => t.test(name, async () => {
    const { raw } = await kinds(panel(listen, `for i = 1, 12 do button(${name}, function() remote:FireServer(i) end) end`));
    assert.match(said(raw), /nine/);
    assert.deepEqual(raw.untried, []);
  })));
});

test("buttons that no run gets to are named in the report", async () => {
  const { raw } = await kinds(panel("", `for i = 1, 70 do button("B" .. i, function() end) end`));
  assert.ok(raw.untried!.length >= 20, String(raw.untried!.length));
});

test("money of one round that no save holds is not lost progress", { concurrency: 4 }, async (t) => {
  await Promise.all([5, 7, 9, 11, 13, 20].map((n) => t.test(`paid every ${n} seconds`, async () => {
    const { found } = await kinds(server(`
local store = game:GetService("DataStoreService"):GetDataStore("Wins")
local wins = {}
local function save(player)
	if wins[player] then pcall(function() store:SetAsync("w" .. player.UserId, wins[player]) end) end
end
game.Players.PlayerAdded:Connect(function(player)
	local stats = Instance.new("Folder")
	stats.Name = "leaderstats"
	local cash = Instance.new("IntValue", stats)
	cash.Name, cash.Value = "Cash", 200
	stats.Parent = player
	local ok, n = pcall(function() return store:GetAsync("w" .. player.UserId) end)
	if not ok then player:Kick("Please rejoin") return end
	wins[player] = n or 0
end)
game.Players.PlayerRemoving:Connect(function(player) save(player) wins[player] = nil end)
game:BindToClose(function() for _, p in game.Players:GetPlayers() do save(p) end end)
while true do
	task.wait(${n})
	for _, p in game.Players:GetPlayers() do
		p.leaderstats.Cash.Value += 40
		if wins[p] then wins[p] += 1 end
	end
end`));
    assert.deepEqual(found.map((p) => p.title), []);
  })));
});

/** Money lives in a table of the server and reaches the player as text only. */
const hidden = (o: { sell?: string; load?: string; start?: string } = {}) => panel(`
local store = game:GetService("DataStoreService"):GetDataStore("Bag")
local bags, last = {}, {}
game.Players.PlayerAdded:Connect(function(player)
	local ok, saved = pcall(function() return store:GetAsync("p" .. player.UserId) end)
	${o.load ?? 'if not ok then player:Kick("Please rejoin") return end'}
	bags[player.UserId] = ok and saved or { coins = 0, fish = ${o.start ?? "0"} }
end)
local function save(player)
	local bag = bags[player.UserId]
	if bag then pcall(function() store:SetAsync("p" .. player.UserId, bag) end) end
end
game.Players.PlayerRemoving:Connect(function(player) save(player) bags[player.UserId], last[player] = nil, nil end)
game:BindToClose(function() for _, p in game.Players:GetPlayers() do save(p) end end)
remote.OnServerEvent:Connect(function(player, what, weight)
	local bag = bags[player.UserId]
	if not bag then return end
	if what == "catch" then
		if os.clock() - (last[player] or 0) < 1 then return end
		last[player] = os.clock()
		bag.fish += 1
	elseif what == "sell" and bag.fish > 0 then
		bag.fish -= 1
		${o.sell ?? "bag.coins += 5"}
	end
	remote:FireClient(player, bag)
end)`, `
local label = Instance.new("TextLabel", gui)
remote.OnClientEvent:Connect(function(bag) label.Text = "Coins " .. bag.coins end)
button("Catch", function() remote:FireServer("catch") end)
button("Sell", function() remote:FireServer("sell", 3) end)`);

test("money that only a table of the server knows is watched too", { concurrency: 3 }, async (t) => {
  await Promise.all([
    t.test("done right", async () => assert.deepEqual((await kinds(hidden())).found.map((p) => p.title), [])),
    t.test("the client names the amount, and the last fish was sold", async () => {
      const [p] = (await kinds(hidden({ sell: "if type(weight) == 'number' then bag.coins += weight * 2 end" }))).found.filter((x) => x.kind === "exploit");
      assert.deepEqual([p!.severity, p!.certainty], ["critical", "sure"]);
      assert.match(p!.title, /themselves coins/);
    }),
    t.test("a failed load is saved over", async () => {
      const [p] = (await kinds(hidden({ load: "" }))).found.filter((x) => x.kind === "data-loss");
      assert.deepEqual([p!.severity, p!.certainty], ["critical", "sure"]);
    }),
  ]);
});

/** A shop with a leaderboard: what the server's table holds, what leaderstats copies and what the screen says. */
const board = (o: { spend?: string; text?: string; start?: string } = {}) => panel(`
local store = game:GetService("DataStoreService"):GetDataStore("Board")
local data, last = {}, {}
local function show(player)
	player.leaderstats.Coins.Value = data[player].Coins
	remote:FireClient(player, data[player].Coins)
end
game.Players.PlayerAdded:Connect(function(player)
	local ok, saved = pcall(function() return store:GetAsync("p" .. player.UserId) end)
	if not ok then player:Kick("Please rejoin") return end
	data[player] = saved or { Coins = 0, Hats = 0 }
	local stats = Instance.new("Folder")
	stats.Name = "leaderstats"
	Instance.new("IntValue", stats).Name = "Coins"
	stats.Parent = player
	player.leaderstats.Coins.Value = data[player].Coins
end)
local function save(player) if data[player] then pcall(function() store:SetAsync("p" .. player.UserId, data[player]) end) end end
game.Players.PlayerRemoving:Connect(function(player) save(player) data[player], last[player] = nil, nil end)
game:BindToClose(function() for _, p in game.Players:GetPlayers() do save(p) end end)
remote.OnServerEvent:Connect(function(player, what)
	local d = data[player]
	if not d or os.clock() - (last[player] or 0) < 0.2 then return end
	last[player] = os.clock()
	if what == "work" then
		d.Coins += 10
		show(player)
	elseif what == "hat" and d.Coins >= 30 then
		d.Coins -= 30
		d.Hats += 1
		${o.spend ?? "show(player)"}
	end
end)`, `
local label = Instance.new("TextLabel", gui)
label.Text = "${o.text ?? ""}"
${o.start ?? ""}
remote.OnClientEvent:Connect(function(n) label.Text = "Coins: " .. n end)
button("Work", function() remote:FireServer("work") end)
button("Hat", function() remote:FireServer("hat") end)`);

test("a leaderboard or a text that shows an old amount", { concurrency: 4 }, async (t) => {
  await Promise.all([
    t.test("done right", async () => assert.deepEqual((await kinds(board())).found.map((p) => p.title), [])),
    t.test("the text is filled at the start", async () => assert.deepEqual((await kinds(board({ text: "Coins: 0", start: 'label.Text = "Coins: " .. game.Players.LocalPlayer:WaitForChild("leaderstats"):WaitForChild("Coins").Value' }))).found.map((p) => p.title), [])),
    t.test("spending forgets the leaderboard, and that is not a lost save", async () => {
      const { found } = await kinds(board({ spend: "" }));
      assert.deepEqual(found.map((p) => p.kind), ["stale-number"]);
      assert.match(found[0]!.at!.script, /^ServerScriptService/);
    }),
    t.test("the text waits for the first change", async () => {
      const { found } = await kinds(board({ text: "Coins: 0" }));
      assert.deepEqual(found.map((p) => p.kind), ["stale-text"]);
      assert.match(found[0]!.title, /"Coins: 0"/);
    }),
  ]);
});
