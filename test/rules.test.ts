// Rule catalogue: for every static rule, one project where it must fire and one
// close variant where it must stay quiet. When a rule changes, its pair here says
// what it is supposed to catch and what it must leave alone.
import { test } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Engine } from "../src/engine.js";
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
