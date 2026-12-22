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
import { runWorld, type Raw } from "../src/sim/run.js";
import { readXml } from "../src/sim/xml.js";
import { FIXTURES, REPO, fixture, write } from "./helpers.js";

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

test("a well-made game gets no complaint at all", async () => {
  const root = path.join(FIXTURES, "arcade"), world = await readWorld(root), raw = await runWorld(world);
  assert.deepEqual(judge(raw, world).map((p) => p.title), []);
  assert.ok(raw.actions.length > 10);
});

interface Planted { name: string; kind: Problem["kind"]; edits: [string, string, string][] }
test("planted mistakes show up with the right kind", { concurrency: 4 }, async (t) => {
  const { bugs } = JSON.parse(await fs.readFile(path.join(REPO, "bench", "planted-bugs.json"), "utf8")) as { bugs: Planted[] };
  assert.equal(bugs.length, 25);
  // One of each kind here. scripts/planted-bugs.mjs plays all of them.
  const chosen = bugs.filter((b, i) => bugs.findIndex((x) => x.kind === b.kind) === i);
  await Promise.all(chosen.map((b) => t.test(b.name, async () => {
      const root = await fixture("arcade");
      for (const [file, from, to] of b.edits) {
        const p = path.join(root, file), text = await fs.readFile(p, "utf8");
        assert.ok(text.includes(from), "The planted bug fits the game");
        await fs.writeFile(p, text.replace(from, () => to));
      }
      const world = await readWorld(root);
      assert.ok(judge(await runWorld(world), world).some((p) => p.kind === b.kind));
  })));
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

test("a save that is really wiped is still certain, and one nobody can see is not", { concurrency: 4 }, async (t) => {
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
      assert.equal(p!.certainty, "likely");
      assert.match(p!.detail, /check whether this part matters/);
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

test("the packed simulator is the one in sim/, and RoCore carries the same", async () => {
  const r = spawnSync(process.execPath, [path.join(REPO, "sim", "embed.mjs"), "--check"], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const h = createHash("sha256");
  for (const dir of ["sim", "sim/native", "sim/runtime", "src/sim"]) for (const f of (await fs.readdir(path.join(REPO, dir), { withFileTypes: true })).filter((x) => x.isFile()).sort((a, b) => a.name < b.name ? -1 : 1))
    h.update(f.name).update(await fs.readFile(path.join(REPO, dir, f.name)));
  // Change it together with test/rehearse.test.mjs in RoCore.
  assert.equal(h.digest("hex").slice(0, 16), "9256c1f40cdd5167");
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
