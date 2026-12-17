// Regression tests for false alarms found by running PlayerMind on real
// open-source Roblox games (see BENCHMARKS.md). Each test reproduces one
// real-world code pattern in a few lines.

import { test } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Engine } from "../src/engine.js";
import { write } from "./helpers.js";

const ROJO = JSON.stringify({
  name: "rw",
  tree: {
    $className: "DataModel",
    ServerScriptService: { $path: "src/server" },
    ReplicatedStorage: { Shared: { $path: "src/shared" }, Packages: { $path: "Packages" } },
    StarterPlayer: { StarterPlayerScripts: { $path: "src/client" } },
  },
});

async function project(files: Record<string, string>, rojo: string | null = ROJO) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "pm-rw-"));
  if (rojo) await write(root, "default.project.json", rojo);
  for (const [rel, text] of Object.entries(files)) await write(root, rel, text);
  const e = new Engine(root);
  await e.ws.init();
  return { root, ...(await e.analyze()) };
}

const rules = (findings: { rule: string }[]) => findings.map((f) => f.rule);

test("relative aliases (script.Parent:WaitForChild) resolve requires correctly", async () => {
  const { findings, index } = await project({
    "src/client/UI/Theme.luau": "return {}\n",
    "src/client/Main.client.luau": `local UI = script.Parent:WaitForChild("UI")\nlocal Theme = require(UI:WaitForChild("Theme"))\nlocal maybe = UI and UI:FindFirstChild("Nope")\nreturn Theme\n`,
  });
  assert.ok(!rules(findings).includes("reference/unresolved-require"), JSON.stringify(index.requires));
  assert.equal(index.requires.find((r) => r.expression.includes("Theme"))?.status, "resolved");
});

test("requires into Wally packages, submodules and ObjectValues are not called broken", async () => {
  const { findings, index } = await project({
    "src/shared/Util.luau": "return {}\n",
    "src/server/Main.server.luau": `local RS = game:GetService("ReplicatedStorage")\nlocal Signal = require(RS.Packages.Signal)\nlocal Mod = require(script.Parent.Ref.Value)\nreturn Signal, Mod\n`,
  });
  assert.ok(!rules(findings).includes("reference/unresolved-require"));
  assert.ok(index.requires.some((r) => r.status === "external"));
  assert.ok(index.unknowns.some((u) => u.includes("aren't in this checkout")));
});

test("one missing module required from many files is one finding", async () => {
  const files: Record<string, string> = {};
  for (let i = 0; i < 6; i++) files[`src/server/S${i}.server.luau`] = `local M = require(script.Parent.Missing)\nreturn M\n`;
  const { findings } = await project(files);
  const broken = findings.filter((f) => f.rule === "reference/unresolved-require");
  assert.equal(broken.length, 1);
  assert.match(broken[0]!.evidence, /6 require\(\) calls/);
});

test("remotes handled through a wrapper (Net.Connect(\"X\")) are not orphans; truly orphaned ones are", async () => {
  const { findings } = await project({
    "src/shared/Net.luau": `local Net = {}\nfunction Net.get(name) return game.ReplicatedStorage:WaitForChild(name) end\nreturn Net\n`,
    "src/server/Shop.server.luau": `local Net = require(game.ReplicatedStorage.Shared.Net)\nNet.Connect("BuyItem", function(player) end)\n`,
    "src/client/Shop.client.luau": `local Net = require(game.ReplicatedStorage.Shared.Net)\nNet.get("BuyItem"):FireServer()\nNet.get("SellAll"):FireServer()\nlocal claimRemote = nil\nclaimRemote:FireServer()\n`,
  });
  const orphans = findings.filter((f) => f.rule === "reference/remote-never-handled").map((f) => f.title);
  assert.deepEqual(orphans, ['Client fires "SellAll" but no server script listens']);
});

test("DataStore calls: helpers, call-site pcall, libraries, HttpService and method definitions", async () => {
  const { findings } = await project({
    "src/server/Data.server.luau": [
      `local DSS = game:GetService("DataStoreService")`,
      `local HttpService = game:GetService("HttpService")`,
      `local store = DSS:GetDataStore("x")`,
      `local function attempt(fn) for i = 1, 3 do local ok, r = pcall(fn) if ok then return r end end end`,
      `local saved = attempt(function() return store:UpdateAsync("k", function(o) return o end) end)`,
      `local io = { readV1 = function() return store:GetAsync("v1") end }`,
      `local ok = pcall(io.readV1)`,
      `local body = HttpService:GetAsync("https://example.invalid")`,
      `local Mock = {}`,
      `function Mock:GetAsync(key) return nil end`,
      `game.Players.PlayerAdded:Connect(function(p)`,
      `  local v = store:GetAsync(p.UserId)`,
      `end)`,
    ].join("\n"),
    "src/server/Vendor/ProfileStore.luau": `local ProfileStore = {}\nfunction ProfileStore:Get(k) return self:GetAsync(k) end\nlocal s = game:GetService("DataStoreService"):GetDataStore("p")\nlocal x = s:GetAsync("raw")\nreturn ProfileStore\n`,
  });
  const unprotected = findings.filter((f) => f.rule === "data/unprotected-datastore-call");
  assert.deepEqual(unprotected.map((f) => f.provenance.sources[0]!.lineStart), [12], JSON.stringify(unprotected.map((f) => f.title)));
  assert.equal(unprotected[0]!.provenance.status, "confirmed");
});

test("named functions with no visible pcall are reported with lower confidence", async () => {
  const { findings } = await project({
    "src/server/Stats.luau": `local store = game:GetService("DataStoreService"):GetDataStore("s")\nlocal M = {}\nfunction M.load(id) return store:GetAsync(id) end\nreturn M\n`,
  });
  const f = findings.find((x) => x.rule === "data/unprotected-datastore-call")!;
  assert.equal(f.provenance.status, "inferred");
  assert.equal(f.provenance.confidence, "medium");
  assert.match(f.title, /in load\(\)/);
});

test("BindToClose is only required for save-on-leave games, never for MemoryStore", async () => {
  const memory = await project({
    "src/server/Party.server.luau": `local MS = game:GetService("MemoryStoreService")\nlocal map = MS:GetHashMap("p")\npcall(function() map:SetAsync("k", 1, 60) end)\ngame.Players.PlayerRemoving:Connect(function(p) pcall(function() map:SetAsync("k", 2, 60) end) end)\n`,
  });
  assert.ok(!rules(memory.findings).includes("data/no-bindtoclose"));
  const immediate = await project({
    "src/server/Grant.server.luau": `local store = game:GetService("DataStoreService"):GetDataStore("g")\nlocal function grant(id) pcall(function() store:UpdateAsync(id, function(o) return (o or 0) + 1 end) end) end\nreturn grant\n`,
  });
  assert.ok(!rules(immediate.findings).includes("data/no-bindtoclose"));
  const onLeave = await project({
    "src/server/Save.server.luau": `local store = game:GetService("DataStoreService"):GetDataStore("g")\ngame.Players.PlayerRemoving:Connect(function(p) pcall(function() store:SetAsync(p.UserId, 1) end) end)\n`,
  });
  assert.ok(rules(onLeave.findings).includes("data/no-bindtoclose"));
});

test("asset ids next to words like Secret or Token are not credentials", async () => {
  const { findings } = await project({
    "src/client/Sounds.luau": `return { RevealSecret = "rbxassetid://1845399641", TokenIcon = "rbxassetid://9876543210", apiKey = "YOUR_API_KEY_GOES_HERE_PLEASE" }\n`,
  });
  assert.ok(!rules(findings).includes("integrity/hardcoded-secret"));
});

test("a repo with several places (Lobby/, Game/) maps each one", async () => {
  const lobby = JSON.stringify({ name: "Lobby", tree: { $className: "DataModel", ServerScriptService: { $path: "src/server" } } });
  const gamePlace = JSON.stringify({ name: "Game", tree: { $className: "DataModel", ServerScriptService: { $path: "src/server" } } });
  const { findings, index } = await project({
    "Lobby/default.project.json": lobby,
    "Game/default.project.json": gamePlace,
    "Lobby/src/server/Queue.luau": "return {}\n",
    "Lobby/src/server/Main.server.luau": `local Q = require(game.ServerScriptService.Queue)\nreturn Q\n`,
    "Game/src/server/Round.server.luau": `print("round")\n`,
  }, null);
  assert.ok(!rules(findings).includes("reference/unresolved-require"));
  assert.equal(index.files.find((f) => f.path === "Game/src/server/Round.server.luau")?.instancePath, "ServerScriptService.Round");
});

test("a few genre words in a big code base don't decide the game type", async () => {
  const files: Record<string, string> = {};
  for (let i = 0; i < 60; i++) files[`src/server/Round${i}.server.luau`] = `local roundState = "Intermission"\nlocal roundTime = 60\nprint(roundState, roundTime)\n`;
  files["src/shared/PetIcon.luau"] = `return { pet = 1, egg = 2, zone = 3, inventory = 4 }\n`;
  const { index } = await project(files);
  assert.equal(index.gameType.type, "round-based");
});

test("a client number checked only from above is reported; a full range check is not", async () => {
  const { findings } = await project({
    "src/server/Stats.server.luau": `local R = game:GetService("ReplicatedStorage")
R.Remotes.Spend.OnServerEvent:Connect(function(plr, inc)
	if plr.Stats.Str.Value + inc >= 100 then return end
	plr.Stats.Points.Value -= inc
end)
R.Remotes.Gift.OnServerEvent:Connect(function(plr, amount)
	amount = tonumber(amount)
	if not amount then return end
	plr.leaderstats.Coins.Value += amount
end)
R.Remotes.Safe.OnServerEvent:Connect(function(plr, n)
	if typeof(n) ~= "number" or n ~= n or n <= 0 or n > 10 then return end
	if plr.Stats.Points.Value < n then return end
	plr.Stats.Points.Value -= n
end)
R.Remotes.Clamped.OnServerEvent:Connect(function(plr, n)
	n = math.clamp(tonumber(n) or 0, 0, 10)
	plr.Stats.Points.Value -= n
end)
`,
  });
  const hits = findings.filter((f) => f.rule === "integrity/client-number-out-of-range");
  assert.deepEqual(hits.map((f) => f.title.match(/in (\w+)$/)?.[1]).sort(), ["Gift", "Spend"]);
  assert.equal(hits.find((f) => f.title.endsWith("Spend"))?.severity, "critical");
});

test("the client choosing which object is written is reported unless it is checked", async () => {
  const { findings } = await project({
    "src/server/Hit.server.luau": `local R = game:GetService("ReplicatedStorage")
R.Remotes.Damage.OnServerEvent:Connect(function(plr, hum, dmg)
	if typeof(dmg) ~= "number" or dmg ~= dmg or dmg < 0 or dmg > 20 then return end
	hum.Health -= dmg
end)
R.Remotes.Pick.OnServerEvent:Connect(function(plr, slot)
	if not ALLOWED[slot] then return end
	plr.Slots[slot].Value = true
end)
`,
  });
  const hits = findings.filter((f) => f.rule === "integrity/client-chosen-target");
  assert.equal(hits.length, 1, JSON.stringify(hits.map((h) => h.title)));
  assert.match(hits[0]!.title, /Damage.*"hum"/);
});

test("handlers passed by name, attribute writes and writes in another module are followed", async () => {
  const { findings } = await project({
    "src/server/Economy.luau": "local Economy = {}\nfunction Economy.add(player, amount)\n\tplayer.leaderstats.Coins.Value += amount\nend\nreturn Economy\n",
    "src/server/Remotes.server.luau": `local R = game:GetService("ReplicatedStorage")
local Economy = require(script.Parent.Economy)
local function onGive(player, amount)
	player.leaderstats.Gems.Value += amount
end
R.Remotes.Give.OnServerEvent:Connect(onGive)
R.Remotes.Attr.OnServerEvent:Connect(function(player, n)
	player:SetAttribute("Coins", (player:GetAttribute("Coins") or 0) + n)
end)
R.Remotes.Cross.OnServerEvent:Connect(function(player, amount)
	Economy.add(player, amount)
end)
local function isValidAmount(n) return typeof(n) == "number" and n == n and n >= 1 and n <= 5 end
R.Remotes.Custom.OnServerEvent:Connect(function(player, amount)
	if not isValidAmount(amount) then return end
	Economy.add(player, amount)
end)
R.Remotes.Look.OnServerEvent:Connect(function(player, sprinting)
	player:SetAttribute("IsSprinting", sprinting)
end)
`,
  });
  const titles = findings.filter((f) => f.rule === "integrity/unvalidated-remote-write").map((f) => f.title);
  assert.ok(titles.some((t) => /by Give$/.test(t)), JSON.stringify(titles));
  assert.ok(titles.some((t) => /by Attr$/.test(t)), JSON.stringify(titles));
  assert.ok(titles.some((t) => /Economy\.add\(\) from Cross/.test(t)), JSON.stringify(titles));
  assert.ok(!titles.some((t) => /Custom|Look/.test(t)), JSON.stringify(titles));
});

test("JSON modules and model files synced by Rojo count as present", async () => {
  const { findings, index } = await project({
    "src/client/Rig.json": "{\"parts\": []}\n",
    "src/client/Main.client.luau": "local rig = require(script.Parent.Rig)\nlocal tool = require(script.Parent.Sword)\nlocal gone = require(script.Parent.Nope)\nreturn rig, tool, gone\n",
    "src/client/Sword.rbxmx": "<roblox></roblox>\n",
  });
  const missing = findings.filter((f) => f.rule === "reference/unresolved-require").map((f) => f.title);
  assert.equal(missing.length, 1, JSON.stringify(missing));
  assert.match(missing[0]!, /Nope/);
  assert.equal(index.requires.find((r) => r.expression.includes("Rig"))?.status, "resolved");
});

test("destroying or moving an instance the client sent is reported unless it is checked", async () => {
  const { findings } = await project({
    "src/server/Fx.server.luau": `local R = game:GetService("ReplicatedStorage")
R.Remotes.Boom.OnServerEvent:Connect(function(player, project, pos)
	project:Destroy()
end)
R.Remotes.Safe.OnServerEvent:Connect(function(player, project)
	if not project:IsDescendantOf(player.Character) then return end
	project:Destroy()
end)
`,
  });
  const hits = findings.filter((f) => f.rule === "integrity/client-chosen-target");
  assert.equal(hits.length, 1, JSON.stringify(hits.map((h) => h.title)));
  assert.match(hits[0]!.title, /Boom/);
});
