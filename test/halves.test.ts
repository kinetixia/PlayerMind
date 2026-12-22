// Mistakes that only show when two places are read together, and correct code that looks like them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { analyzeProject, type SourceFile } from "../src/analyze/project.js";
import { runStaticChecks } from "../src/checks/static.js";
import { sha256 } from "../src/util/hash.js";
import { redact } from "../src/util/redact.js";

async function rules(files: Record<string, string>) {
  const list: SourceFile[] = Object.entries(files).map(([path, text]): SourceFile => ({ path, kind: "luau", text, size: text.length, sha256: sha256(text) }));
  const pa = await analyzeProject("/nowhere", list);
  return runStaticChecks(pa).filter((f) => f.rule);
}
const has = async (rule: string, files: Record<string, string>) => (await rules(files)).filter((f) => f.rule === rule);

const DATA = `
local Data, profiles = {}, {}
function Data.get(player) return profiles[player] end
function Data.load(player, saved)
	profiles[player] = { Cash = 0, DailyAt = 0, Codes = {} }
end
return Data`;
const daily = (mark: string) => `
local Data = require(script.Parent.Data)
local function daily(player)
	local profile = Data.get(player)
	local left = profile.DailyAt + 86400 - os.time()
	if left > 0 then return end
	${mark}
	profile.Cash += 100
end
local function code(player, name)
	local profile = Data.get(player)
	if profile.Codes[name] then return false end
	${mark && "profile.Codes[name] = true"}
	profile.Cash += 50
end
return { daily = daily, code = code }`;

test("a limit that is checked and never set is reported, also across files", async () => {
  const bad = await has("logic/limit-never-set", { "src/server/Data.luau": DATA, "src/server/Rewards.luau": daily("") });
  assert.deepEqual(bad.map((f) => /"(\w+)"/.exec(f.title)![1]).sort(), ["Codes", "DailyAt"]);
  assert.deepEqual(await has("logic/limit-never-set", { "src/server/Data.luau": DATA, "src/server/Rewards.luau": daily("profile.DailyAt = os.time()") }), []);
});

test("limits that are set another way, settings and lookups stay quiet", async () => {
  const quiet: Record<string, string> = {
    otherFile: `local last = {} local M = {} function M.mark(t, k) t[k] = os.clock() end
return function(player) if os.clock() - (last[player] or 0) < 1 then return end M.mark(last, player) end`,
    event: `local EVENT = { Ends = 0 } return function(player) if os.time() < EVENT.Ends then print(player) end end`,
    orNow: `return function(orb, now) orb.Since = orb.Since or os.clock() if os.clock() - orb.Since > 1 then orb.Since = nil end end`,
    lazy: `local bags = {} return function(player, x) if not bags[player] then bags[player] = {} end table.insert(bags[player], x) end`,
    lookup: `local s = {} s.Colors = {} return function(name) if s.Colors[name] then return s.Colors[name] end return 1 end`,
    bans: `local Banned = {} return function(player) if Banned[player.UserId] then return end print(player) end`,
    path: `return function(store, profile) store:Set("DailyAt", os.time()) if os.time() - (profile.DailyAt or 0) < 5 then return end end`,
  };
  for (const [name, text] of Object.entries(quiet)) assert.deepEqual(await has("logic/limit-never-set", { "src/server/A.luau": text }), [], name);
  assert.equal((await has("logic/limit-never-set", { "src/server/A.luau": "local last = {} return function(player) if os.clock() - (last[player] or 0) < 1 then return end print(player) end" })).length, 1);
});

const WALLET = `
local Wallet = {}
function Wallet.pay(player, amount)
	local profile = profiles[player]
	if not profile or profile.Cash < amount then return false end
	profile.Cash -= amount
	return true
end
return Wallet`;
test("a refused payment has to be read", async () => {
  const shop = (body: string) => ({ "src/server/Wallet.luau": WALLET, "src/server/Shop.luau": `local Wallet = require(script.Parent.Wallet)\nreturn function(player, profile, id, price)\n${body}\nprofile.Owned[id] = true\nend` });
  assert.equal((await has("logic/refusal-ignored", shop("Wallet.pay(player, price)"))).length, 1);
  for (const body of ["if not Wallet.pay(player, price) then return end", "if profile.Cash < price then return end\nWallet.pay(player, price)", "local ok = Wallet.pay(player, price)\nif not ok then return end"])
    assert.deepEqual(await has("logic/refusal-ignored", shop(body)), [], body);
});

test("a field that is loaded has to be saved", async () => {
  const file = (fields: string, more = "") => ({ "src/server/Data.server.luau": `
local store = game:GetService("DataStoreService"):GetDataStore("A")
local function load(player)
	local ok, saved = pcall(function() return store:GetAsync(player.UserId) end)
	saved = saved or {}
	make(player, saved.Coins or 0, saved.Wins or 0)
	${more}
end
local function save(player, stats)
	local data = { ${fields} }
	pcall(function() store:SetAsync(player.UserId, data) end)
end` });
  const bad = await has("data/loaded-not-saved", file("Coins = stats.Coins.Value"));
  assert.equal(bad.length, 1);
  assert.match(bad[0]!.title, /Wins/);
  assert.deepEqual(await has("data/loaded-not-saved", file("Coins = stats.Coins.Value, Wins = stats.Wins.Value")), []);
  assert.deepEqual(await has("data/loaded-not-saved", file("Coins = stats.Coins.Value", "migrate(saved)")), [], "handed on, so unknown");
  const old = file("Coins = stats.Coins.Value, Wins = stats.Wins.Value");
  assert.deepEqual(await has("data/loaded-not-saved", { "src/server/Data.server.luau": old["src/server/Data.server.luau"].replace("saved.Coins or 0", "saved.Coins or saved.Money or 0") }), [], "an old name of a field");
});

test("a save under the player's name is reported", async () => {
  const file = (key: string) => ({ "src/server/Data.server.luau": `local function save(player, data) pcall(function() store:SetAsync(${key}, data) end) end\nlocal function load(player) return pcall(store.GetAsync, store, ${key}) end` });
  assert.equal((await has("data/save-key-uses-name", file('"u" .. player.Name'))).length, 2);
  for (const key of ['"u" .. player.UserId', 'player.UserId .. "-" .. player.Name', "slot.Name"]) assert.deepEqual(await has("data/save-key-uses-name", file(key)), [], key);
});

test("a table of players is emptied, or it grows", async () => {
  const file = (more: string) => ({ "src/server/Main.server.luau": `local runs = {}\nPlayers.PlayerAdded:Connect(function(player) runs[player] = { Heat = 0 } end)\nfor player, run in runs do print(run.Heat) end\n${more}` });
  assert.equal((await has("logic/player-table-kept", file(""))).length, 1);
  for (const more of ["Players.PlayerRemoving:Connect(function(player) runs[player] = nil end)", "setmetatable(runs, { __mode = 'k' })", "clean(runs)"]) assert.deepEqual(await has("logic/player-table-kept", file(more)), [], more);
});

test("a window with a fixed size larger than a phone is reported", async () => {
  const file = (size: string, more = "") => ({ "src/client/Shop.client.luau": `local f = Instance.new("Frame")\nf.Size = ${size}\n${more}` });
  assert.equal((await has("ui/window-too-big", file("UDim2.fromOffset(900, 700)"))).length, 1);
  assert.equal((await has("ui/window-too-big", file("UDim2.new(0, 600, 0, 500)"))).length, 1);
  for (const [size, more] of [["UDim2.fromScale(0.8, 0.8)", ""], ["UDim2.fromOffset(400, 300)", ""], ["UDim2.fromOffset(900, 700)", 'Instance.new("UIScale").Parent = f']] as const) assert.deepEqual(await has("ui/window-too-big", file(size, more)), []);
});

test("correct handlers that looked wrong before", async () => {
  const found = await rules({ "src/server/Main.server.luau": `
Remotes.Buy.OnServerEvent:Connect(function(player, id)
	local session = sessions[player]
	local seed = type(id) == "string" and Seeds[id]
	if not session or not seed then return end
	session.Seeds[id] = (session.Seeds[id] or 0) + 1
end)
Remotes.Rebirth.OnServerEvent:Connect(function(player)
	local stats = player.leaderstats
	if stats.Coins.Value < 1000 then return end
	stats.Coins.Value = 0
	stats.Rebirths.Value = stats.Rebirths.Value + 1
end)
task.spawn(pcall, function() store:SetAsync("a", 1) end)` });
  assert.deepEqual(found.filter((f) => /client-chosen-target|reward-remote-no-cooldown|unprotected-datastore/.test(f.rule!)).map((f) => f.title), []);
});

test("check, wait, spend is seen on any field", async () => {
  const f = await has("integrity/check-then-spend-race", { "src/server/Main.server.luau": `
Remotes.Buy.OnServerEvent:Connect(function(player)
	local profile = profiles[player]
	if profile.Cash < 50 then return end
	task.wait(0.3)
	profile.Cash -= 50
end)` });
  assert.match(f[0]!.title, /profile\.Cash/);
});

test("a long path is readable, a key and a password never are", () => {
  const path = "src/server/Services/Robbery/Handlers/Rewards";
  assert.equal(redact(path), path);
  assert.doesNotMatch(redact(`password = "${path}"`), /Robbery/);
  for (const key of ["Zm9vYmFyL2Jhei9xdXgvc2VjcmV0L2tleXMvYXJlL2xvbmc", "aGVsbG8/d29ybGQ/VGhpcyBpcyBh/c2VjcmV0IGtleSBvZiBtaW5l"]) assert.equal(redact(key), "[REDACTED]");
});
