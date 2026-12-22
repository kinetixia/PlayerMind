// Rule catalogue: for every static rule, one project where it must fire and one
// close variant where it must stay quiet. When a rule changes, its pair here says
// what it is supposed to catch and what it must leave alone.
import { test } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Engine } from "../src/engine.js";
import { parseLuau } from "../src/luau/ast.js";
import { write } from "./helpers.js";

type Files = Record<string, string>;

const ROJO = JSON.stringify({
  name: "catalogue",
  tree: {
    $className: "DataModel",
    ServerScriptService: { $path: "src/server" },
    ReplicatedStorage: { $path: "src/shared" },
    StarterPlayer: { StarterPlayerScripts: { $path: "src/client" } },
  },
});

const REMOTE = 'local Remote = game:GetService("ReplicatedStorage"):WaitForChild("Buy")\n';
const DS = 'local store = game:GetService("DataStoreService"):GetDataStore("save")\n';
const handler = (body: string) => ({ "src/server/Shop.server.luau": REMOTE + `Remote.OnServerEvent:Connect(function(player, amount)\n${body}\nend)\n` });

async function rulesFor(files: Files): Promise<string[]> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "pm-rule-"));
  await write(root, "default.project.json", ROJO);
  for (const [rel, text] of Object.entries(files)) await write(root, rel, text);
  const e = new Engine(root);
  await e.ws.init();
  await e.analyze();
  const { findings } = await e.frictionFindings();
  await fs.rm(root, { recursive: true, force: true });
  return findings.map((f) => f.rule);
}

const CASES: { rule: string; fires: Files; quiet: Files }[] = [
  {
    rule: "integrity/unvalidated-remote-write",
    fires: handler("  player.leaderstats.Coins.Value += amount"),
    quiet: handler('  if typeof(amount) ~= "number" or amount ~= amount or amount < 1 or amount > 10 then return end\n  player.leaderstats.Coins.Value += amount'),
  },
  {
    rule: "integrity/client-number-out-of-range",
    fires: handler('  if typeof(amount) ~= "number" or amount > 10 then return end\n  player.leaderstats.Coins.Value -= amount'),
    quiet: handler('  if typeof(amount) ~= "number" or amount ~= amount or amount < 1 or amount > 10 then return end\n  player.leaderstats.Coins.Value -= amount'),
  },
  {
    rule: "integrity/client-chosen-target",
    fires: { "src/server/Admin.server.luau": REMOTE + "Remote.OnServerEvent:Connect(function(player, part)\n  part:Destroy()\nend)\n" },
    quiet: { "src/server/Admin.server.luau": REMOTE + "Remote.OnServerEvent:Connect(function(player, part)\n  if typeof(part) ~= \"Instance\" or not part:IsDescendantOf(player.Character) then return end\n  part:Destroy()\nend)\n" },
  },
  {
    rule: "integrity/reward-remote-no-cooldown",
    fires: handler("  player.leaderstats.Coins.Value += 5"),
    quiet: { "src/server/Shop.server.luau": REMOTE + "local last = {}\nRemote.OnServerEvent:Connect(function(player)\n  if last[player] and os.clock() - last[player] < 1 then return end\n  last[player] = os.clock()\n  player.leaderstats.Coins.Value += 5\nend)\n" },
  },
  {
    rule: "integrity/nan-passes-guard",
    fires: handler('  if typeof(amount) ~= "number" then return end\n  if amount < 1 or amount > 10 then return end\n  player.leaderstats.Coins.Value -= amount'),
    quiet: handler('  if typeof(amount) == "number" and amount >= 1 and amount <= 10 then\n    player.leaderstats.Coins.Value -= amount\n  end'),
  },
  {
    rule: "integrity/check-then-spend-race",
    fires: { "src/server/Shop.server.luau": REMOTE + "local Prices = { Sword = 100 }\nRemote.OnServerEvent:Connect(function(player, item)\n  local price = Prices[item]\n  if not price then return end\n  local coins = player.leaderstats.Coins\n  if coins.Value < price then return end\n  task.wait(0.5)\n  coins.Value -= price\nend)\n" },
    quiet: { "src/server/Shop.server.luau": REMOTE + "local Prices = { Sword = 100 }\nRemote.OnServerEvent:Connect(function(player, item)\n  local price = Prices[item]\n  if not price then return end\n  local coins = player.leaderstats.Coins\n  if coins.Value < price then return end\n  coins.Value -= price\n  task.wait(0.5)\nend)\n" },
  },
  {
    rule: "integrity/hardcoded-secret",
    fires: { "src/server/Log.server.luau": 'local WEBHOOK = "https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789ab"\nprint(#WEBHOOK)\n' },
    quiet: { "src/server/Log.server.luau": 'local HttpService = game:GetService("HttpService")\nlocal WEBHOOK = HttpService:GetSecret("webhook")\nprint(WEBHOOK)\n' },
  },
  {
    rule: "data/unprotected-datastore-call",
    fires: { "src/server/Data.server.luau": DS + "game.Players.PlayerAdded:Connect(function(p)\n  local d = store:GetAsync(p.UserId)\nend)\ngame.Players.PlayerRemoving:Connect(function(p)\n  pcall(function() store:SetAsync(p.UserId, 1) end)\nend)\ngame:BindToClose(function() end)\n" },
    quiet: { "src/server/Data.server.luau": DS + "game.Players.PlayerAdded:Connect(function(p)\n  local ok, d = pcall(function() return store:GetAsync(p.UserId) end)\nend)\ngame.Players.PlayerRemoving:Connect(function(p)\n  pcall(function() store:SetAsync(p.UserId, 1) end)\nend)\ngame:BindToClose(function() end)\n" },
  },
  {
    rule: "data/loaded-never-saved",
    fires: { "src/server/Data.server.luau": DS + "game.Players.PlayerAdded:Connect(function(p)\n  local ok, d = pcall(function() return store:GetAsync(p.UserId) end)\nend)\n" },
    quiet: { "src/server/Data.server.luau": DS + "game.Players.PlayerAdded:Connect(function(p)\n  local ok, d = pcall(function() return store:GetAsync(p.UserId) end)\nend)\ngame.Players.PlayerRemoving:Connect(function(p)\n  pcall(function() store:SetAsync(p.UserId, 1) end)\nend)\ngame:BindToClose(function() end)\n" },
  },
  {
    rule: "data/no-save-on-leave",
    fires: { "src/server/Data.server.luau": DS + "local function save(p) pcall(function() store:SetAsync(p.UserId, 1) end) end\nwhile true do task.wait(60) for _, p in game.Players:GetPlayers() do save(p) end end\n" },
    quiet: { "src/server/Data.server.luau": DS + "game.Players.PlayerRemoving:Connect(function(p)\n  pcall(function() store:SetAsync(p.UserId, 1) end)\nend)\ngame:BindToClose(function() end)\n" },
  },
  {
    rule: "data/no-bindtoclose",
    fires: { "src/server/Data.server.luau": DS + "game.Players.PlayerRemoving:Connect(function(p)\n  pcall(function() store:SetAsync(p.UserId, 1) end)\nend)\n" },
    quiet: { "src/server/Data.server.luau": DS + "game.Players.PlayerRemoving:Connect(function(p)\n  pcall(function() store:SetAsync(p.UserId, 1) end)\nend)\ngame:BindToClose(function() task.wait(2) end)\n" },
  },
  {
    rule: "reference/unresolved-require",
    fires: { "src/server/Main.server.luau": 'local RS = game:GetService("ReplicatedStorage")\nlocal Config = require(RS.Config)\nprint(Config)\n', "src/shared/Other.luau": "return {}\n" },
    quiet: { "src/server/Main.server.luau": 'local RS = game:GetService("ReplicatedStorage")\nlocal Config = require(RS.Config)\nprint(Config)\n', "src/shared/Config.luau": "return { Speed = 16 }\n" },
  },
  {
    rule: "reference/remote-never-handled",
    fires: { "src/client/Ui.client.luau": 'local Remote = game:GetService("ReplicatedStorage"):WaitForChild("Rebirth")\nRemote:FireServer()\n' },
    quiet: { "src/client/Ui.client.luau": 'local Remote = game:GetService("ReplicatedStorage"):WaitForChild("Rebirth")\nRemote:FireServer()\n', "src/server/Rebirth.server.luau": 'local Remote = game:GetService("ReplicatedStorage"):WaitForChild("Rebirth")\nRemote.OnServerEvent:Connect(function(player) end)\n' },
  },
  {
    rule: "monetization/product-without-receipt",
    fires: { "src/server/Shop.server.luau": 'local MPS = game:GetService("MarketplaceService")\ngame.Players.PlayerAdded:Connect(function(p) MPS:PromptProductPurchase(p, 123) end)\n' },
    quiet: { "src/server/Shop.server.luau": 'local MPS = game:GetService("MarketplaceService")\ngame.Players.PlayerAdded:Connect(function(p) MPS:PromptProductPurchase(p, 123) end)\nMPS.ProcessReceipt = function(info) return Enum.ProductPurchaseDecision.PurchaseGranted end\n' },
  },
  {
    rule: "integrity/client-decides-trusted-value",
    fires: { "src/server/Shop.server.luau": REMOTE + 'Remote.OnServerEvent:Connect(function(player, itemId, price)\n  if typeof(price) ~= "number" or price ~= price or price < 0 or price > 1e6 then return end\n  local coins = player.leaderstats.Coins\n  if coins.Value >= price then coins.Value -= price end\nend)\n' },
    quiet: { "src/server/Shop.server.luau": REMOTE + 'local Prices = { Sword = 100 }\nRemote.OnServerEvent:Connect(function(player, itemId)\n  local price = Prices[itemId]\n  if not price then return end\n  local coins = player.leaderstats.Coins\n  if coins.Value >= price then coins.Value -= price end\nend)\n' },
  },
  {
    rule: "integrity/admin-remote-without-permission-check",
    fires: { "src/server/Admin.server.luau": 'local Remote = game:GetService("ReplicatedStorage"):WaitForChild("AdminGiveCash")\nRemote.OnServerEvent:Connect(function(player, target)\n  if typeof(target) ~= "Instance" or not target:IsA("Player") then return end\n  target.leaderstats.Coins.Value += 1000\nend)\n' },
    quiet: { "src/server/Admin.server.luau": 'local ADMINS = { [1234] = true }\nlocal Remote = game:GetService("ReplicatedStorage"):WaitForChild("AdminGiveCash")\nRemote.OnServerEvent:Connect(function(player, target)\n  if not ADMINS[player.UserId] then return end\n  if typeof(target) ~= "Instance" or not target:IsA("Player") then return end\n  target.leaderstats.Coins.Value += 1000\nend)\n' },
  },
  {
    rule: "integrity/server-invokes-client",
    fires: { "src/server/Ask.server.luau": 'local RF = game:GetService("ReplicatedStorage"):WaitForChild("AskClient")\ngame.Players.PlayerAdded:Connect(function(p)\n  local answer = RF:InvokeClient(p)\n  print(answer)\nend)\n' },
    quiet: { "src/server/Ask.server.luau": 'local RF = game:GetService("ReplicatedStorage"):WaitForChild("AskServer")\nRF.OnServerInvoke = function(p)\n  return 1\nend\n' },
  },
  {
    rule: "logic/handler-first-param-not-player",
    fires: { "src/server/Shop.server.luau": REMOTE + 'Remote.OnServerEvent:Connect(function(amount)\n  if amount > 5 then print("big") end\nend)\n' },
    quiet: { "src/server/Shop.server.luau": REMOTE + 'Remote.OnServerEvent:Connect(function(player, amount)\n  if typeof(amount) == "number" and amount > 5 then print(player.Name) end\nend)\n' },
  },
  {
    rule: "logic/fireserver-sends-local-player",
    fires: { "src/client/Ui.client.luau": 'local Players = game:GetService("Players")\nlocal plr = Players.LocalPlayer\nlocal Remote = game:GetService("ReplicatedStorage"):WaitForChild("Buy")\nRemote:FireServer(plr, "Sword")\n', "src/server/Shop.server.luau": REMOTE + "Remote.OnServerEvent:Connect(function(player, item) print(player.Name, item) end)\n" },
    quiet: { "src/client/Ui.client.luau": 'local Players = game:GetService("Players")\nlocal plr = Players.LocalPlayer\nlocal Remote = game:GetService("ReplicatedStorage"):WaitForChild("Buy")\nRemote:FireServer("Sword", plr.Name)\n', "src/server/Shop.server.luau": REMOTE + "Remote.OnServerEvent:Connect(function(player, item) print(player.Name, item) end)\n" },
  },
  {
    rule: "logic/client-writes-leaderstats",
    fires: { "src/client/Click.client.luau": 'local plr = game:GetService("Players").LocalPlayer\nlocal coins = plr:WaitForChild("leaderstats"):WaitForChild("Coins")\nscript.Parent.MouseButton1Click:Connect(function()\n  coins.Value += 1\nend)\n' },
    quiet: { "src/client/Click.client.luau": 'local plr = game:GetService("Players").LocalPlayer\nlocal coins = plr:WaitForChild("leaderstats"):WaitForChild("Coins")\nlocal label = script.Parent\ncoins.Changed:Connect(function()\n  label.Text = tostring(coins.Value)\nend)\n' },
  },
  {
    rule: "monetization/receipt-grants-missing-player",
    fires: { "src/server/Receipt.server.luau": 'local MPS = game:GetService("MarketplaceService")\nMPS.ProcessReceipt = function(info)\n  local player = game.Players:GetPlayerByUserId(info.PlayerId)\n  if not player then return Enum.ProductPurchaseDecision.PurchaseGranted end\n  print(info.PurchaseId)\n  return Enum.ProductPurchaseDecision.PurchaseGranted\nend\n' },
    quiet: { "src/server/Receipt.server.luau": 'local MPS = game:GetService("MarketplaceService")\nMPS.ProcessReceipt = function(info)\n  local player = game.Players:GetPlayerByUserId(info.PlayerId)\n  if not player then return Enum.ProductPurchaseDecision.NotProcessedYet end\n  print(info.PurchaseId)\n  return Enum.ProductPurchaseDecision.PurchaseGranted\nend\n' },
  },
  {
    rule: "monetization/receipt-not-idempotent",
    fires: { "src/server/Receipt.server.luau": 'local MPS = game:GetService("MarketplaceService")\nlocal function onReceipt(info)\n  local player = game.Players:GetPlayerByUserId(info.PlayerId)\n  if not player then return Enum.ProductPurchaseDecision.NotProcessedYet end\n  player.leaderstats.Gems.Value += 100\n  return Enum.ProductPurchaseDecision.PurchaseGranted\nend\nMPS.ProcessReceipt = onReceipt\n' },
    quiet: { "src/server/Receipt.server.luau": 'local MPS = game:GetService("MarketplaceService")\nlocal granted = {}\nlocal function onReceipt(info)\n  if granted[info.PurchaseId] then return Enum.ProductPurchaseDecision.PurchaseGranted end\n  local player = game.Players:GetPlayerByUserId(info.PlayerId)\n  if not player then return Enum.ProductPurchaseDecision.NotProcessedYet end\n  player.leaderstats.Gems.Value += 100\n  granted[info.PurchaseId] = true\n  return Enum.ProductPurchaseDecision.PurchaseGranted\nend\nMPS.ProcessReceipt = onReceipt\n' },
  },
  {
    rule: "logic/undefined-name",
    fires: { "src/client/Feel.client.luau": 'workspace.Pad.Touched:Connect(function()\n  burst(14)\nend)\nlocal function burst(n: number)\n  print(n)\nend\nburst(1)\n' },
    quiet: { "src/client/Feel.client.luau": 'local burst\nworkspace.Pad.Touched:Connect(function()\n  burst(14)\nend)\nfunction burst(n: number)\n  print(n)\nend\nInjectedByFramework(1)\nAnotherOne.go()\n' },
  },
  {
    rule: "logic/lost-assignment",
    fires: { "src/client/Edge.client.luau": 'local function start()\n  local running = true\n  while running do task.wait(1) end\nend\nlocal function stop()\n  running = false\nend\nstart() stop()\n' },
    quiet: { "src/client/Edge.client.luau": 'local running = false\nlocal function start()\n  running = true\n  while running do task.wait(1) end\nend\nlocal function stop()\n  running = false\nend\nstart() stop()\n' },
  },
  {
    rule: "logic/dead-fallback",
    fires: { "src/client/Label.client.luau": 'local team = game.Players.LocalPlayer.Team\nprint(tostring(team) or "None")\n' },
    quiet: { "src/client/Label.client.luau": 'local team = game.Players.LocalPlayer.Team\nprint(tostring(team or "None"), "Team " .. (team or "None"), team == nil or "x")\n' },
  },
  {
    rule: "logic/fixed-comparison",
    fires: { "src/server/Check.server.luau": 'local v = script:GetAttribute("Mode")\nif not type(v) == "string" then error("mode") end\n' },
    quiet: { "src/server/Check.server.luau": 'local v, on = script:GetAttribute("Mode"), true\nif not (type(v) == "string") or not v == on then error("mode") end\n' },
  },
  {
    rule: "logic/same-check-twice",
    fires: { "src/server/Box.server.luau": 'local x, y, s = 1, 2, 3\nif x * x < s * s and x * x < s * s then print(y) end\n' },
    quiet: { "src/server/Box.server.luau": 'local x, y, s = 1, 2, 3\nif x * x < s * s and y * y < s * s and math.random() < 1 and math.random() < 1 then print(y) end\n' },
  },
  {
    rule: "logic/unknown-class",
    fires: { "src/server/Scale.server.luau": 'for _, o in workspace:GetChildren() do if o:IsA("Truss") then o:Destroy() end end\n' },
    quiet: { "src/server/Scale.server.luau": 'for _, o in workspace:GetChildren() do if o:IsA("TrussPart") or o:IsA("MyOwnEnemyClass") then o:Destroy() end end\n' },
  },
  {
    rule: "ui/layout-order-ignored",
    fires: { "src/client/Shop.client.luau": 'local list = Instance.new("UIListLayout")\nfor i = 1, 3 do local row = Instance.new("Frame") row.LayoutOrder = i row.Parent = list.Parent end\n' },
    quiet: { "src/client/Shop.client.luau": 'local list = Instance.new("UIListLayout")\nlist.SortOrder = Enum.SortOrder.LayoutOrder\nfor i = 1, 3 do local row = Instance.new("Frame") row.LayoutOrder = i row.Parent = list.Parent end\n' },
  },
  {
    rule: "logic/stale-character",
    fires: { "src/client/Lift.client.luau": 'local player = game.Players.LocalPlayer\nlocal character = player.Character or player.CharacterAdded:Wait()\nlocal humanoid = character:WaitForChild("Humanoid")\nworkspace.Pad.Touched:Connect(function() humanoid.WalkSpeed = 0 end)\n' },
    quiet: { "src/client/Lift.client.luau": 'local player = game.Players.LocalPlayer\nlocal character = player.Character or player.CharacterAdded:Wait()\nplayer.CharacterAdded:Connect(function(new) character = new end)\nworkspace.Pad.Touched:Connect(function() character.Humanoid.WalkSpeed = 0 end)\n' },
  },
];

for (const c of CASES) {
  test(`rule ${c.rule}: fires on the bad version, stays quiet on the fixed one`, async () => {
    assert.ok((await rulesFor(c.fires)).includes(c.rule), `${c.rule} should fire`);
    assert.ok(!(await rulesFor(c.quiet)).includes(c.rule), `${c.rule} should stay quiet`);
  });
}

test("data/unprotected-datastore-call: a helper whose every caller uses pcall is not reported, and calls are grouped", async () => {
  const helper = DS + "local function load(id)\n  return store:GetAsync(id)\nend\n";
  const allProtected = await rulesFor({ "src/server/Data.server.luau": helper + "game.Players.PlayerAdded:Connect(function(p)\n  local ok, d = pcall(function() return load(p.UserId) end)\nend)\n" });
  assert.ok(!allProtected.includes("data/unprotected-datastore-call"));
  const oneUnprotected = await rulesFor({ "src/server/Data.server.luau": helper + "game.Players.PlayerAdded:Connect(function(p)\n  local ok, d = pcall(function() return load(p.UserId) end)\n  print(load(p.UserId))\nend)\n" });
  assert.ok(oneUnprotected.includes("data/unprotected-datastore-call"));
  const several = await rulesFor({ "src/server/Data.server.luau": DS + "game.Players.PlayerAdded:Connect(function(p)\n  store:GetAsync(p.UserId)\n  store:SetAsync(p.UserId, 1)\n  store:SetAsync(p.UserId, 2)\nend)\n" });
  assert.equal(several.filter((r) => r === "data/unprotected-datastore-call").length, 1, "one finding for the three calls in one place");
});

async function findingsFor(files: Files) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "pm-rule-"));
  await write(root, "default.project.json", ROJO);
  for (const [rel, text] of Object.entries(files)) await write(root, rel, text);
  const e = new Engine(root);
  await e.ws.init();
  await e.analyze();
  const { findings } = await e.frictionFindings();
  await fs.rm(root, { recursive: true, force: true });
  return findings;
}

test("writes into data tables count as server state (profile.Data.Coins, inventory keys)", async () => {
  const data = "local M = {}\nlocal profiles = {}\nfunction M.get(p) return profiles[p] end\nreturn M\n";
  const fires = await findingsFor({
    "src/shared/Data.luau": data,
    "src/server/Shop.server.luau": REMOTE + "local Data = require(game:GetService(\"ReplicatedStorage\").Data)\nRemote.OnServerEvent:Connect(function(player, amount)\n  local profile = Data.get(player)\n  profile.Data.Coins += amount\nend)\n",
  });
  const w = fires.find((f) => f.rule === "integrity/unvalidated-remote-write");
  assert.ok(w, JSON.stringify(fires.map((f) => f.rule)));
  assert.match(w!.evidence, /amount/);
  assert.ok(w!.attack && w!.attack.preconditions.length > 0 && w!.attack.impact.length > 0);
  const quiet = await findingsFor({
    "src/shared/Data.luau": data,
    "src/server/Shop.server.luau": REMOTE + "local Data = require(game:GetService(\"ReplicatedStorage\").Data)\nlocal Prices = { Sword = 100 }\nRemote.OnServerEvent:Connect(function(player, itemId)\n  local price = Prices[itemId]\n  if not price then return end\n  local profile = Data.get(player)\n  if profile.Data.Coins < price then return end\n  profile.Data.Coins -= price\n  profile.Data.Items[itemId] = true\n  local result = {}\n  result.Coins = itemId\n  return result\nend)\n",
  });
  assert.ok(!quiet.some((f) => f.rule.startsWith("integrity/")), JSON.stringify(quiet.map((f) => f.title)));
});

test("a client value is followed through several modules, and a check in the middle stops it", async () => {
  const inventory = (check: string) => `local Data = require(script.Parent.Data)\nlocal Inventory = {}\nfunction Inventory.add(player, itemId, count)\n${check}  Inventory.store(player, itemId, count)\nend\nfunction Inventory.store(player, itemId, count)\n  local d = Data.get(player)\n  d.Items[itemId] = (d.Items[itemId] or 0) + count\nend\nreturn Inventory\n`;
  const files = (check: string) => ({
    "src/shared/Data.luau": "local M = {}\nfunction M.get(p) return {} end\nreturn M\n",
    "src/shared/Inventory.luau": inventory(check),
    // a second module with a function of the same name must not confuse the resolver
    "src/shared/Quests.luau": "local Q = {}\nfunction Q.add(player, questId, n)\n  print(questId, n)\nend\nreturn Q\n",
    "src/server/Give.server.luau": 'local RS = game:GetService("ReplicatedStorage")\nlocal Inventory = require(RS.Inventory)\nRS:WaitForChild("Give").OnServerEvent:Connect(function(player, itemId, count)\n  Inventory.add(player, itemId, count)\nend)\n',
  });
  const fires = await findingsFor(files(""));
  const hit = fires.find((f) => f.rule === "integrity/unvalidated-remote-write");
  assert.ok(hit, JSON.stringify(fires.map((f) => f.title)));
  assert.match(hit!.title, /Inventory\.add\(\) -> Inventory\.store\(\)/);
  assert.ok(hit!.chain && hit!.chain.length >= 4, JSON.stringify(hit!.chain));
  assert.equal(hit!.chain!.at(-1)!.file, "src/shared/Inventory.luau");
  const quiet = await findingsFor(files('  if typeof(count) ~= "number" or count ~= count or count < 1 or count > 10 then return end\n'));
  assert.ok(!quiet.some((f) => f.rule === "integrity/unvalidated-remote-write"), JSON.stringify(quiet.map((f) => f.title)));
});

test("Knit service Client methods are read as remote handlers", async () => {
  const svc = (body: string) => ({ "src/server/ShopService.luau": `local ShopService = { Name = "ShopService", Client = {} }\nfunction ShopService.Client:Buy(player, amount)\n${body}\nend\nreturn ShopService\n` });
  const fires = await findingsFor(svc("  player.leaderstats.Coins.Value += amount"));
  assert.ok(fires.some((f) => f.rule === "integrity/unvalidated-remote-write" && /ShopService\.Client:Buy/.test(f.title)), JSON.stringify(fires.map((f) => f.title)));
  const quiet = await findingsFor(svc('  if typeof(amount) ~= "number" or amount ~= amount or amount < 1 or amount > 10 then return end\n  player.leaderstats.Coins.Value += amount'));
  assert.ok(!quiet.some((f) => f.rule === "integrity/unvalidated-remote-write"));
});

// Each case below is a false alarm (or a lost finding) seen on real games during the 0.5.0 benchmark,
// reduced to a few lines. They must stay quiet (or keep firing) from now on.
test("0.5.0 benchmark regressions: lookups, settings, admin gates and same-name functions", async () => {
  const data = "local Data = {}\ngame.Players.PlayerAdded:Connect(function(p) Data[p] = { Garage = {}, Settings = {} } end)\n";
  const quietCases: Record<string, Files> = {
    // local def = Config.VEHICLES[id]; if not def then return end
    "lookup tested before use": { "src/server/Garage.server.luau": REMOTE + data + "local VEHICLES = { Scooter = {} }\nRemote.OnServerEvent:Connect(function(player, vehicleId)\n  local v = VEHICLES[vehicleId]\n  if not v then return end\n  Data[player].Garage.Active = vehicleId\nend)\n" },
    // if Owns(player, id) then data.Active = id end
    "ownership call in the condition": { "src/server/Garage.server.luau": REMOTE + data + "local function owns(p, id) return false end\nRemote.OnServerEvent:Connect(function(player, vehicleId)\n  if owns(player, vehicleId) then\n    Data[player].Garage.Active = vehicleId\n  end\nend)\n" },
    // table.find(ALLOWED, amount) with a dotted list name (validator window)
    "allow-list with table.find": { "src/server/Donate.server.luau": REMOTE + data + "local Config = { Amounts = { 10, 50 } }\nRemote.OnServerEvent:Connect(function(player, amount)\n  if not table.find(Config.Amounts, amount) then return end\n  Data[player].Garage.Donated = amount\nend)\n" },
    // key == "Red": compared with a fixed value
    "equality with a constant": { "src/server/Paint.server.luau": REMOTE + data + "Remote.OnServerEvent:Connect(function(player, color)\n  if color == \"Red\" or color == \"Blue\" then\n    Data[player].Garage.Color = color\n  end\nend)\n" },
    // the player's own settings
    "settings the player picks": { "src/server/Settings.server.luau": REMOTE + data + "Remote.OnServerEvent:Connect(function(player, on)\n  Data[player].Settings.Music = on\nend)\n" },
    // per-frame input: facing direction
    "client input": { "src/server/Move.server.luau": REMOTE + "local state = {}\nRemote.OnServerEvent:Connect(function(player, facingDir)\n  state[player] = state[player] or {}\n  local data = state[player]\n  data.Stats = data.Stats or {}\n  data.Stats.Facing = facingDir\nend)\n" },
    // only admins get past the first check
    "admin-gated handler": { "src/server/Admin.server.luau": REMOTE + data + "local function isAdmin(p) return p.UserId == 1 end\nRemote.OnServerEvent:Connect(function(player, amount)\n  if not isAdmin(player) then return end\n  Data[player].Garage.Coins = amount\nend)\n" },
  };
  for (const [name, files] of Object.entries(quietCases)) {
    const f = await findingsFor(files);
    assert.ok(!f.some((x) => x.rule === "integrity/unvalidated-remote-write"), `${name}: ${JSON.stringify(f.map((x) => x.title))}`);
  }
  // a member compared with something is not a check of the client's value: Slot.Value == itemFolder.Name
  const member = await findingsFor({ "src/server/Equip.server.luau": REMOTE + "Remote.OnServerEvent:Connect(function(player, itemFolder)\n  local slot = player.Equipment.Weapon\n  if slot.Value == itemFolder.Name then return end\n  slot.Value = itemFolder\nend)\n" });
  assert.ok(member.some((x) => x.rule === "integrity/unvalidated-remote-write"), JSON.stringify(member.map((x) => x.title)));
  // one finding per parameter, not one per write
  const twice = await findingsFor({ "src/server/Garage.server.luau": REMOTE + data + "Remote.OnServerEvent:Connect(function(player, vehicleId)\n  Data[player].Garage.Active = vehicleId\n  Data[player].Garage.Last = vehicleId\nend)\n" });
  assert.equal(twice.filter((x) => x.rule === "integrity/unvalidated-remote-write").length, 1);
});

test("0.5.0 benchmark regressions: calls resolve to the right function", async () => {
  // a bare call to a local function of the same name as a module function elsewhere must not jump files
  const local = await findingsFor({
    "src/shared/Pets.luau": "local Pets = {}\nfunction Pets.placeEgg(data, egg)\n  data.Pets.Incubator = egg\nend\nreturn Pets\n",
    "src/server/Incubator.server.luau": REMOTE + "local function placeEgg(player, payload)\n  print(player, payload)\nend\nRemote.OnServerEvent:Connect(function(player, payload)\n  placeEgg(player, payload)\nend)\n",
  });
  assert.ok(!local.some((x) => x.rule === "integrity/unvalidated-remote-write"), JSON.stringify(local.map((x) => x.title)));
  // Service.settle defined in this file (not a sink) must not resolve to another file's settle
  const own = await findingsFor({
    "src/shared/Interrogation.luau": "local I = {}\nlocal sessions = {}\nfunction I.settle(player, id)\n  sessions[player] = { Data = {} }\n  sessions[player].Data.Target = id\nend\nreturn I\n",
    "src/server/Retaliation.server.luau": REMOTE + "local Retaliation = {}\nfunction Retaliation.settle(player, id)\n  if type(id) ~= \"string\" then return end\n  print(id)\nend\nRemote.OnServerEvent:Connect(function(player, id)\n  Retaliation.settle(player, id)\nend)\n",
  });
  assert.ok(!own.some((x) => x.rule === "integrity/unvalidated-remote-write"), JSON.stringify(own.map((x) => x.title)));
  // through a require alias, Module.f is the table member, not a global f() in that module
  const alias = await findingsFor({
    "src/server/Modules/Inv.luau": "local Inv = {}\nfunction Drop(item, quantity)\n  local drop = Instance.new(\"Folder\")\n  local q = Instance.new(\"IntValue\")\n  q.Value = quantity\nend\nfunction Inv.Drop(player, item, quantity)\n  Drop(item, quantity)\nend\nreturn Inv\n",
    "src/server/Main.server.luau": REMOTE + "local Inv = require(script.Parent.Modules.Inv)\nRemote.OnServerEvent:Connect(function(player, item, quantity)\n  Inv.Drop(player, item, quantity)\nend)\n",
  });
  const hit = alias.find((x) => x.rule === "integrity/unvalidated-remote-write");
  assert.ok(hit && /quantity/.test(hit.title) && /Inv\.Drop\(\)/.test(hit.title), JSON.stringify(alias.map((x) => x.title)));
});

test("0.5.0 benchmark regressions: receipts, limiters, InvokeClient grouping and admin checks", async () => {
  const mps = 'local MPS = game:GetService("MarketplaceService")\n';
  // PurchaseId inside an interpolated string still counts
  const interp = await rulesFor({ "src/server/R.server.luau": mps + "local seen = {}\nMPS.ProcessReceipt = function(info)\n  local key = `{info.PlayerId}_{info.PurchaseId}`\n  if seen[key] then return Enum.ProductPurchaseDecision.PurchaseGranted end\n  seen[key] = true\n  return Enum.ProductPurchaseDecision.PurchaseGranted\nend\n" });
  assert.ok(!interp.includes("monetization/receipt-not-idempotent"));
  // the whole receipt handed to a helper: the helper may deduplicate
  const delegated = await rulesFor({ "src/server/R.server.luau": mps + "local function complete(info) end\nMPS.ProcessReceipt = function(receiptInfo)\n  complete(receiptInfo)\n  return Enum.ProductPurchaseDecision.PurchaseGranted\nend\n" });
  assert.ok(!delegated.includes("monetization/receipt-not-idempotent"));
  // a callback that never grants anything
  const never = await rulesFor({ "src/server/R.server.luau": mps + "MPS.ProcessReceipt = function(info)\n  return Enum.ProductPurchaseDecision.NotProcessedYet\nend\n" });
  assert.ok(!never.includes("monetization/receipt-not-idempotent"));
  // limiter:allow(player) / sellLimiter:check(player) count as rate limits
  const limited = await rulesFor({ "src/server/S.server.luau": REMOTE + "local limiter = { allow = function() return true end }\nRemote.OnServerEvent:Connect(function(player)\n  if not limiter:allow(player) then return end\n  player.leaderstats.Coins.Value += 5\nend)\n" });
  assert.ok(!limited.includes("integrity/reward-remote-no-cooldown"));
  // several InvokeClient calls in one file: one finding
  const rf = 'local rf = game:GetService("ReplicatedStorage"):WaitForChild("Ask")\n';
  const many = await rulesFor({ "src/server/Ask.server.luau": rf + "game.Players.PlayerAdded:Connect(function(p)\n  rf:InvokeClient(p)\n  rf:InvokeClient(p)\n  rf:InvokeClient(p)\nend)\n" });
  assert.equal(many.filter((r) => r === "integrity/server-invokes-client").length, 1);
  // canAcceptDeveloperCommand(player) is a permission check
  const admin = 'local Remote = game:GetService("ReplicatedStorage"):WaitForChild("DevCommand")\n';
  const checked = await rulesFor({ "src/server/Dev.server.luau": admin + "local function canAcceptDeveloperCommand(p) return p.UserId == 1 end\nRemote.OnServerEvent:Connect(function(player, cmd)\n  if not canAcceptDeveloperCommand(player) then return end\n  print(cmd)\nend)\n" });
  assert.ok(!checked.includes("integrity/admin-remote-without-permission-check"));
});

test("the parser reads current Luau and resolves scopes, and gives up on code it can't read", () => {
  const s = parseLuau(`--!strict
export type Item<T = string> = { name: T, cost: number?, [string]: any } & Base.Other | "none"
type Fn = <T>(a: T, ...any) -> (T, ...string)
@native local function add<T>(a: number, b: number?): (number, string) return a + (b or 1), \`{a} and {hidden}\` end
local x: { [string]: number }, y = {}, if add(1) > 2 then 1 elseif add(2) == 1 then 2 else 3
for i, v: number in x do if v == 1 then continue end x[i] //= 2 end
repeat local done = true until done
function M.run(self: any, ...: number): () (self :: any).go(...) end
x.type, y = 1, #x :: number
missing = 1
return x`)!;
  assert.ok(s);
  assert.deepEqual(s.globals.map((g) => g.name + " " + g.use), ["M index", "missing write"]);
  assert.ok(s.loose.has("hidden"));
  assert.equal(parseLuau("local x = = 1"), null);
  assert.equal(parseLuau("local x = " + "(".repeat(5000)), null);
});

test("a global read before a write further down in the file is not called undefined", async () => {
  const quiet = await rulesFor({ "src/server/A.server.luau": "task.delay(1, function() ready() end)\nfunction ready() print(1) end\nif DEBUG then DEBUG() end\nlocal function other() local DEBUG = 1 return DEBUG end\nother()\n" });
  assert.deepEqual(quiet.filter((r) => r.startsWith("logic/")), []);
});
