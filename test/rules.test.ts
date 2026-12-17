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
