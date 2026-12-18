// Fault-injection benchmark: how often does PlayerMind catch a known bug?
//
// For every project given on the command line, it makes a fresh copy per
// fault, adds ONE realistic bug (or one correct "control" version of the same
// code), runs the analysis, and checks whether the matching rule fires on the
// injected file. Real games have no ground-truth bug list, so this is how we
// measure recall: we know exactly what we planted.
//
//   node scripts/inject.mjs <project-dir> [...]   -> JSON on stdout
//
// The originals are never modified. Nothing runs project code.

import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { Engine } = await import(path.join(REPO, "dist", "engine.js"));

const WEBHOOK = "https://discord.com/api/webhooks/123456789012345678/" + "pM7kQ2xR9tLw4ZbN8cVd1FgH3jK6mYs0".repeat(2);

// side: where the new script goes. code: the script. expect: rule that must fire (or must not, for controls).
const FAULTS = [
  { id: "broken-require", side: "server", file: "PmProbe.server.luau", expect: "reference/unresolved-require",
    code: `local Missing = require(script.Parent.PmMissingModule)\nMissing.run()\n` },
  { id: "control-require-ok", side: "server", file: "PmProbe.server.luau", control: "reference/unresolved-require",
    extra: { file: "PmPresentModule.luau", code: "return { run = function() end }\n" },
    code: `local Present = require(script.Parent.PmPresentModule)\nPresent.run()\n` },
  { id: "unprotected-getasync", side: "server", file: "PmData.server.luau", expect: "data/unprotected-datastore-call",
    code: `local Players = game:GetService("Players")\nlocal DataStoreService = game:GetService("DataStoreService")\nlocal store = DataStoreService:GetDataStore("PmInjected")\nPlayers.PlayerAdded:Connect(function(player)\n\tlocal saved = store:GetAsync(player.UserId)\n\tprint(saved)\nend)\n` },
  { id: "control-pcall-getasync", side: "server", file: "PmData.server.luau", control: "data/unprotected-datastore-call",
    code: `local Players = game:GetService("Players")\nlocal DataStoreService = game:GetService("DataStoreService")\nlocal store = DataStoreService:GetDataStore("PmInjected")\nPlayers.PlayerAdded:Connect(function(player)\n\tlocal ok, saved = pcall(function()\n\t\treturn store:GetAsync(player.UserId)\n\tend)\n\tprint(ok, saved)\nend)\n` },
  { id: "unvalidated-remote-write", side: "server", file: "PmShop.server.luau", expect: "integrity/unvalidated-remote-write",
    code: `local ReplicatedStorage = game:GetService("ReplicatedStorage")\nlocal remote = Instance.new("RemoteEvent")\nremote.Name = "PmGiveCoins"\nremote.Parent = ReplicatedStorage\nremote.OnServerEvent:Connect(function(player, amount)\n\tplayer.leaderstats.Coins.Value += amount\nend)\n` },
  { id: "control-validated-remote", side: "server", file: "PmShop.server.luau", control: "integrity/unvalidated-remote-write",
    code: `local ReplicatedStorage = game:GetService("ReplicatedStorage")\nlocal remote = Instance.new("RemoteEvent")\nremote.Name = "PmGiveCoins"\nremote.Parent = ReplicatedStorage\nlocal last = {}\nremote.OnServerEvent:Connect(function(player, amount)\n\tif typeof(amount) ~= "number" or amount < 0 or amount > 10 then return end\n\tif last[player] and os.clock() - last[player] < 1 then return end\n\tlast[player] = os.clock()\n\tplayer.leaderstats.Coins.Value += math.floor(amount)\nend)\n` },
  { id: "reward-no-cooldown", side: "server", file: "PmClaim.server.luau", expect: "integrity/reward-remote-no-cooldown",
    code: `local ReplicatedStorage = game:GetService("ReplicatedStorage")\nlocal remote = Instance.new("RemoteEvent")\nremote.Name = "PmClaimReward"\nremote.Parent = ReplicatedStorage\nremote.OnServerEvent:Connect(function(player)\n\tplayer.leaderstats.Coins.Value += 50\nend)\n` },
  { id: "control-reward-cooldown", side: "server", file: "PmClaim.server.luau", control: "integrity/reward-remote-no-cooldown",
    code: `local ReplicatedStorage = game:GetService("ReplicatedStorage")\nlocal remote = Instance.new("RemoteEvent")\nremote.Name = "PmClaimReward"\nremote.Parent = ReplicatedStorage\nlocal lastClaim = {}\nremote.OnServerEvent:Connect(function(player)\n\tif lastClaim[player] and os.clock() - lastClaim[player] < 60 then return end\n\tlastClaim[player] = os.clock()\n\tplayer.leaderstats.Coins.Value += 50\nend)\n` },
  { id: "orphan-remote", side: "client", file: "PmOrphan.client.luau", expect: "reference/remote-never-handled",
    code: `local ReplicatedStorage = game:GetService("ReplicatedStorage")\nReplicatedStorage:WaitForChild("PmOrphanRemote"):FireServer()\n` },
  { id: "control-handled-remote", side: "client", file: "PmOrphan.client.luau", control: "reference/remote-never-handled",
    extra: { side: "server", file: "PmOrphanHandler.server.luau", code: `local ReplicatedStorage = game:GetService("ReplicatedStorage")\nlocal r = Instance.new("RemoteEvent")\nr.Name = "PmOrphanRemote"\nr.Parent = ReplicatedStorage\nr.OnServerEvent:Connect(function(player) print(player) end)\n` },
    code: `local ReplicatedStorage = game:GetService("ReplicatedStorage")\nReplicatedStorage:WaitForChild("PmOrphanRemote"):FireServer()\n` },
  { id: "client-webhook", side: "client", file: "PmLog.client.luau", expect: "integrity/hardcoded-secret", severity: "critical",
    code: `local WEBHOOK_URL = "${WEBHOOK}"\nreturn WEBHOOK_URL\n` },
  { id: "control-asset-id", side: "client", file: "PmLog.client.luau", control: "integrity/hardcoded-secret",
    code: `local Sounds = { RevealSecret = "rbxassetid://1845399641", TokenIcon = "rbxassetid://9876543210" }\nreturn Sounds\n` },
  // --- harder, real-world shaped variants (tier "hard"). Each mirrors a bug or a safe pattern seen in real games. ---
  { id: "hard-one-sided-bound", tier: "hard", side: "server", file: "PmHard.server.luau", expect: "integrity/client-number-out-of-range", severity: "critical",
    code: `local ReplicatedStorage = game:GetService("ReplicatedStorage")\nlocal remote = Instance.new("RemoteEvent")\nremote.Name = "PmHard"\nremote.Parent = ReplicatedStorage\nremote.OnServerEvent:Connect(function(player, amount)\n\tlocal coins = player.leaderstats.Coins\n\tif typeof(amount) ~= "number" or amount > coins.Value then return end\n\tcoins.Value -= amount\n\tplayer.leaderstats.Strength.Value += amount\nend)\n` },
  { id: "control-full-range", tier: "hard", side: "server", file: "PmHard.server.luau", control: "integrity/client-number-out-of-range",
    code: `local ReplicatedStorage = game:GetService("ReplicatedStorage")\nlocal remote = Instance.new("RemoteEvent")\nremote.Name = "PmHard"\nremote.Parent = ReplicatedStorage\nremote.OnServerEvent:Connect(function(player, amount)\n\tlocal coins = player.leaderstats.Coins\n\tif typeof(amount) ~= "number" or amount ~= amount or amount < 1 or amount > coins.Value then return end\n\tcoins.Value -= amount\n\tplayer.leaderstats.Strength.Value += amount\nend)\n` },
  { id: "hard-type-only", tier: "hard", side: "server", file: "PmHard.server.luau", expect: "integrity/client-number-out-of-range",
    code: `local ReplicatedStorage = game:GetService("ReplicatedStorage")\nlocal remote = Instance.new("RemoteEvent")\nremote.Name = "PmHard"\nremote.Parent = ReplicatedStorage\nremote.OnServerEvent:Connect(function(player, amount)\n\tamount = tonumber(amount)\n\tif not amount then return end\n\tplayer.leaderstats.Coins.Value += amount\nend)\n` },
  { id: "control-clamped", tier: "hard", side: "server", file: "PmHard.server.luau", control: "integrity/client-number-out-of-range",
    code: `local ReplicatedStorage = game:GetService("ReplicatedStorage")\nlocal remote = Instance.new("RemoteEvent")\nremote.Name = "PmHard"\nremote.Parent = ReplicatedStorage\nremote.OnServerEvent:Connect(function(player, amount)\n\tamount = math.clamp(tonumber(amount) or 0, 0, 10)\n\tplayer.leaderstats.Coins.Value += amount\nend)\n` },
  { id: "hard-client-target", tier: "hard", side: "server", file: "PmHard.server.luau", expect: "integrity/client-chosen-target",
    code: `local ReplicatedStorage = game:GetService("ReplicatedStorage")\nlocal remote = Instance.new("RemoteEvent")\nremote.Name = "PmHard"\nremote.Parent = ReplicatedStorage\nremote.OnServerEvent:Connect(function(player, target, amount)\n\tif typeof(amount) ~= "number" or amount ~= amount or amount < 1 or amount > 5 then return end\n\ttarget.leaderstats.Coins.Value += amount\nend)\n` },
  { id: "control-target-checked", tier: "hard", side: "server", file: "PmHard.server.luau", control: "integrity/client-chosen-target",
    code: `local ReplicatedStorage = game:GetService("ReplicatedStorage")\nlocal remote = Instance.new("RemoteEvent")\nremote.Name = "PmHard"\nremote.Parent = ReplicatedStorage\nlocal ALLOWED = { Coins = true, Gems = true }\nremote.OnServerEvent:Connect(function(player, stat)\n\tif not ALLOWED[stat] then return end\n\tplayer.leaderstats[stat].Value += 1\nend)\n` },
  { id: "hard-named-handler", tier: "hard", side: "server", file: "PmHard.server.luau", expect: "integrity/unvalidated-remote-write",
    code: `local ReplicatedStorage = game:GetService("ReplicatedStorage")\nlocal remote = Instance.new("RemoteEvent")\nremote.Name = "PmHard"\nremote.Parent = ReplicatedStorage\nlocal function onGive(player, amount)\n\tplayer.leaderstats.Coins.Value += amount\nend\nremote.OnServerEvent:Connect(onGive)\n` },
  { id: "control-named-handler", tier: "hard", side: "server", file: "PmHard.server.luau", control: "integrity/unvalidated-remote-write",
    code: `local ReplicatedStorage = game:GetService("ReplicatedStorage")\nlocal remote = Instance.new("RemoteEvent")\nremote.Name = "PmHard"\nremote.Parent = ReplicatedStorage\nlocal function onGive(player, amount)\n\tif typeof(amount) ~= "number" or amount ~= amount or amount < 1 or amount > 5 then return end\n\tplayer.leaderstats.Coins.Value += amount\nend\nremote.OnServerEvent:Connect(onGive)\n` },
  { id: "hard-helper-never-pcalled", tier: "hard", side: "server", file: "PmData.server.luau", expect: "data/unprotected-datastore-call",
    code: `local Players = game:GetService("Players")\nlocal DataStoreService = game:GetService("DataStoreService")\nlocal store = DataStoreService:GetDataStore("PmInjected")\nlocal function loadData(player)\n\treturn store:GetAsync("p_" .. player.UserId)\nend\nPlayers.PlayerAdded:Connect(function(player)\n\tlocal data = loadData(player)\n\tprint(data)\nend)\n` },
  { id: "control-helper-pcalled", tier: "hard", side: "server", file: "PmData.server.luau", control: "data/unprotected-datastore-call",
    code: `local Players = game:GetService("Players")\nlocal DataStoreService = game:GetService("DataStoreService")\nlocal store = DataStoreService:GetDataStore("PmInjected")\nlocal function loadData(player)\n\treturn store:GetAsync("p_" .. player.UserId)\nend\nPlayers.PlayerAdded:Connect(function(player)\n\tlocal ok, data = pcall(loadData, player)\n\tprint(ok, data)\nend)\n` },
  { id: "hard-memorystore", tier: "hard", side: "server", file: "PmData.server.luau", expect: "data/unprotected-datastore-call",
    code: `local MemoryStoreService = game:GetService("MemoryStoreService")\nlocal map = MemoryStoreService:GetSortedMap("PmQueue")\nlocal entry = map:GetAsync("next")\nprint(entry)\n` },
  { id: "control-http-getasync", tier: "hard", side: "server", file: "PmData.server.luau", control: "data/unprotected-datastore-call",
    code: `local HttpService = game:GetService("HttpService")\nlocal ok, body = pcall(function() return HttpService:GetAsync("https://example.com/config.json") end)\nlocal raw = HttpService:GetAsync("https://example.com/status")\nprint(ok, body, raw)\n` },
  { id: "hard-no-ceiling", tier: "hard", side: "server", file: "PmHard.server.luau", expect: "integrity/client-number-out-of-range",
    code: `local ReplicatedStorage = game:GetService("ReplicatedStorage")\nlocal remote = Instance.new("RemoteEvent")\nremote.Name = "PmHard"\nremote.Parent = ReplicatedStorage\nremote.OnServerEvent:Connect(function(player, amount)\n\tif typeof(amount) ~= "number" or amount <= 0 then return end\n\tplayer.leaderstats.Coins.Value += amount\nend)\n` },
  { id: "control-ceiling", tier: "hard", side: "server", file: "PmHard.server.luau", control: "integrity/client-number-out-of-range",
    code: `local ReplicatedStorage = game:GetService("ReplicatedStorage")\nlocal remote = Instance.new("RemoteEvent")\nremote.Name = "PmHard"\nremote.Parent = ReplicatedStorage\nremote.OnServerEvent:Connect(function(player, amount)\n\tif typeof(amount) ~= "number" or amount ~= amount or amount <= 0 then return end\n\tplayer.leaderstats.Coins.Value += math.min(amount, 5)\nend)\n` },
  { id: "hard-attribute-write", tier: "hard", side: "server", file: "PmHard.server.luau", expect: "integrity/unvalidated-remote-write",
    code: `local ReplicatedStorage = game:GetService("ReplicatedStorage")\nlocal remote = Instance.new("RemoteEvent")\nremote.Name = "PmHard"\nremote.Parent = ReplicatedStorage\nremote.OnServerEvent:Connect(function(player, amount)\n\tplayer:SetAttribute("Coins", (player:GetAttribute("Coins") or 0) + amount)\nend)\n` },
  { id: "control-custom-validator", tier: "hard", side: "server", file: "PmHard.server.luau", control: "integrity/unvalidated-remote-write",
    code: `local ReplicatedStorage = game:GetService("ReplicatedStorage")\nlocal remote = Instance.new("RemoteEvent")\nremote.Name = "PmHard"\nremote.Parent = ReplicatedStorage\nlocal function isValidAmount(n)\n\treturn typeof(n) == "number" and n == n and n >= 1 and n <= 5\nend\nremote.OnServerEvent:Connect(function(player, amount)\n\tif not isValidAmount(amount) then return end\n\tplayer.leaderstats.Coins.Value += amount\nend)\n` },
  // the write happens in another module: needs the cross-file call link
  { id: "hard-cross-module", tier: "hard", side: "server", file: "PmHard.server.luau", expect: "integrity/unvalidated-remote-write",
    extra: { file: "PmEconomy.luau", code: "local Economy = {}\nfunction Economy.add(player, amount)\n\tplayer.leaderstats.Coins.Value += amount\nend\nreturn Economy\n" },
    code: `local ReplicatedStorage = game:GetService("ReplicatedStorage")\nlocal remote = Instance.new("RemoteEvent")\nremote.Name = "PmHard"\nremote.Parent = ReplicatedStorage\nlocal Economy = require(script.Parent.PmEconomy)\nremote.OnServerEvent:Connect(function(player, amount)\n\tEconomy.add(player, amount)\nend)\n` },
  // --- v0.5 rules: data tables, chains across modules, receipts, InvokeClient, admin remotes, argument mix-ups, client-side writes, client prices ---
  { id: "v5-table-write", tier: "v0.5", side: "server", file: "PmV5.server.luau", expect: "integrity/unvalidated-remote-write", code: `local ReplicatedStorage = game:GetService("ReplicatedStorage")\nlocal remote = Instance.new("RemoteEvent")\nremote.Name = "PmAddCoins"\nremote.Parent = ReplicatedStorage\nlocal Players = game:GetService("Players")\nlocal Data = {}\nPlayers.PlayerAdded:Connect(function(p) Data[p] = { Coins = 0, Items = {} } end)\nremote.OnServerEvent:Connect(function(player, amount)\n\tlocal data = Data[player]\n\tdata.Coins += amount\nend)\n` },
  { id: "control-v5-table-write", tier: "v0.5", side: "server", file: "PmV5.server.luau", control: "integrity/unvalidated-remote-write", code: `local ReplicatedStorage = game:GetService("ReplicatedStorage")\nlocal remote = Instance.new("RemoteEvent")\nremote.Name = "PmAddCoins"\nremote.Parent = ReplicatedStorage\nlocal Players = game:GetService("Players")\nlocal Data = {}\nPlayers.PlayerAdded:Connect(function(p) Data[p] = { Coins = 0, Items = {} } end)\nremote.OnServerEvent:Connect(function(player, amount)\n\tif typeof(amount) ~= "number" or amount ~= amount or amount < 1 or amount > 10 then return end\n\tlocal data = Data[player]\n\tdata.Coins += amount\nend)\n` },
  { id: "v5-two-hop", tier: "v0.5", side: "server", file: "PmV5.server.luau", expect: "integrity/unvalidated-remote-write", extras: [{ file: "PmStoreA.luau", code: `local B = require(script.Parent.PmStoreB)\nlocal A = {}\nfunction A.add(player, amount)\n\tB.store(player, amount)\nend\nreturn A\n` }, { file: "PmStoreB.luau", code: `local B = {}\nlocal profiles = {}\nfunction B.store(player, amount)\n\tprofiles[player].Data.Coins += amount\nend\nreturn B\n` }], code: `local ReplicatedStorage = game:GetService("ReplicatedStorage")\nlocal remote = Instance.new("RemoteEvent")\nremote.Name = "PmGive"\nremote.Parent = ReplicatedStorage\nlocal A = require(script.Parent.PmStoreA)\nremote.OnServerEvent:Connect(function(player, amount)\n\tA.add(player, amount)\nend)\n` },
  { id: "control-v5-two-hop", tier: "v0.5", side: "server", file: "PmV5.server.luau", control: "integrity/unvalidated-remote-write", extras: [{ file: "PmStoreA.luau", code: `local B = require(script.Parent.PmStoreB)\nlocal A = {}\nfunction A.add(player, amount)\n\tB.store(player, amount)\nend\nreturn A\n` }, { file: "PmStoreB.luau", code: `local B = {}\nlocal profiles = {}\nfunction B.store(player, amount)\n\tif typeof(amount) ~= "number" or amount ~= amount or amount < 1 or amount > 10 then return end\n\tprofiles[player].Data.Coins += amount\nend\nreturn B\n` }], code: `local ReplicatedStorage = game:GetService("ReplicatedStorage")\nlocal remote = Instance.new("RemoteEvent")\nremote.Name = "PmGive"\nremote.Parent = ReplicatedStorage\nlocal A = require(script.Parent.PmStoreA)\nremote.OnServerEvent:Connect(function(player, amount)\n\tA.add(player, amount)\nend)\n` },
  { id: "v5-receipt-not-idempotent", tier: "v0.5", side: "server", file: "PmV5.server.luau", expect: "monetization/receipt-not-idempotent", code: `local MarketplaceService = game:GetService("MarketplaceService")\nlocal Players = game:GetService("Players")\nMarketplaceService.ProcessReceipt = function(receiptInfo)\n\tlocal player = Players:GetPlayerByUserId(receiptInfo.PlayerId)\n\tif not player then return Enum.ProductPurchaseDecision.NotProcessedYet end\n\tplayer.leaderstats.Coins.Value += 100\n\treturn Enum.ProductPurchaseDecision.PurchaseGranted\nend\n` },
  { id: "control-v5-receipt-idempotent", tier: "v0.5", side: "server", file: "PmV5.server.luau", control: "monetization/receipt-not-idempotent", code: `local MarketplaceService = game:GetService("MarketplaceService")\nlocal Players = game:GetService("Players")\nlocal granted = {}\nMarketplaceService.ProcessReceipt = function(receiptInfo)\n\tif granted[receiptInfo.PurchaseId] then return Enum.ProductPurchaseDecision.PurchaseGranted end\n\tlocal player = Players:GetPlayerByUserId(receiptInfo.PlayerId)\n\tif not player then return Enum.ProductPurchaseDecision.NotProcessedYet end\n\tplayer.leaderstats.Coins.Value += 100\n\tgranted[receiptInfo.PurchaseId] = true\n\treturn Enum.ProductPurchaseDecision.PurchaseGranted\nend\n` },
  { id: "v5-receipt-missing-player", tier: "v0.5", side: "server", file: "PmV5.server.luau", expect: "monetization/receipt-grants-missing-player", code: `local MarketplaceService = game:GetService("MarketplaceService")\nlocal Players = game:GetService("Players")\nMarketplaceService.ProcessReceipt = function(receiptInfo)\n\tlocal player = Players:GetPlayerByUserId(receiptInfo.PlayerId)\n\tif not player then return Enum.ProductPurchaseDecision.PurchaseGranted end\n\tprint(receiptInfo.PurchaseId)\n\treturn Enum.ProductPurchaseDecision.PurchaseGranted\nend\n` },
  { id: "control-v5-receipt-player-retry", tier: "v0.5", side: "server", file: "PmV5.server.luau", control: "monetization/receipt-grants-missing-player", code: `local MarketplaceService = game:GetService("MarketplaceService")\nlocal Players = game:GetService("Players")\nMarketplaceService.ProcessReceipt = function(receiptInfo)\n\tlocal player = Players:GetPlayerByUserId(receiptInfo.PlayerId)\n\tif not player then return Enum.ProductPurchaseDecision.NotProcessedYet end\n\tprint(receiptInfo.PurchaseId)\n\treturn Enum.ProductPurchaseDecision.PurchaseGranted\nend\n` },
  { id: "v5-invoke-client", tier: "v0.5", side: "server", file: "PmV5.server.luau", expect: "integrity/server-invokes-client", code: `local ReplicatedStorage = game:GetService("ReplicatedStorage")\nlocal rf = Instance.new("RemoteFunction")\nrf.Name = "PmAsk"\nrf.Parent = ReplicatedStorage\ngame:GetService("Players").PlayerAdded:Connect(function(player)\n\tlocal answer = rf:InvokeClient(player)\n\tprint(answer)\nend)\n` },
  { id: "control-v5-server-invoke", tier: "v0.5", side: "server", file: "PmV5.server.luau", control: "integrity/server-invokes-client", code: `local ReplicatedStorage = game:GetService("ReplicatedStorage")\nlocal rf = Instance.new("RemoteFunction")\nrf.Name = "PmAsk"\nrf.Parent = ReplicatedStorage\nrf.OnServerInvoke = function(player)\n\treturn player.Name\nend\n` },
  { id: "v5-admin-remote", tier: "v0.5", side: "server", file: "PmV5.server.luau", expect: "integrity/admin-remote-without-permission-check", code: `local ReplicatedStorage = game:GetService("ReplicatedStorage")\nlocal remote = Instance.new("RemoteEvent")\nremote.Name = "PmAdminGiveCash"\nremote.Parent = ReplicatedStorage\nremote.OnServerEvent:Connect(function(player, target, amount)\n\ttarget.leaderstats.Coins.Value += 1000\nend)\n` },
  { id: "control-v5-admin-checked", tier: "v0.5", side: "server", file: "PmV5.server.luau", control: "integrity/admin-remote-without-permission-check", code: `local ReplicatedStorage = game:GetService("ReplicatedStorage")\nlocal remote = Instance.new("RemoteEvent")\nremote.Name = "PmAdminGiveCash"\nremote.Parent = ReplicatedStorage\nlocal ADMINS = { [1] = true }\nremote.OnServerEvent:Connect(function(player, target, amount)\n\tif not ADMINS[player.UserId] then return end\n\ttarget.leaderstats.Coins.Value += 1000\nend)\n` },
  { id: "v5-first-param", tier: "v0.5", side: "server", file: "PmV5.server.luau", expect: "logic/handler-first-param-not-player", code: `local ReplicatedStorage = game:GetService("ReplicatedStorage")\nlocal remote = Instance.new("RemoteEvent")\nremote.Name = "PmBuy"\nremote.Parent = ReplicatedStorage\nremote.OnServerEvent:Connect(function(itemId)\n\tlocal price = itemId.Price\n\tprint(price)\nend)\n` },
  { id: "control-v5-first-param", tier: "v0.5", side: "server", file: "PmV5.server.luau", control: "logic/handler-first-param-not-player", code: `local ReplicatedStorage = game:GetService("ReplicatedStorage")\nlocal remote = Instance.new("RemoteEvent")\nremote.Name = "PmBuy"\nremote.Parent = ReplicatedStorage\nremote.OnServerEvent:Connect(function(player, itemId)\n\tprint(player.UserId, itemId)\nend)\n` },
  { id: "v5-fireserver-player", tier: "v0.5", side: "client", file: "PmV5.client.luau", expect: "logic/fireserver-sends-local-player", code: `local Players = game:GetService("Players")\nlocal ReplicatedStorage = game:GetService("ReplicatedStorage")\nReplicatedStorage:WaitForChild("PmBuy"):FireServer(Players.LocalPlayer, "Sword")\n` },
  { id: "control-v5-fireserver", tier: "v0.5", side: "client", file: "PmV5.client.luau", control: "logic/fireserver-sends-local-player", code: `local ReplicatedStorage = game:GetService("ReplicatedStorage")\nReplicatedStorage:WaitForChild("PmBuy"):FireServer("Sword")\n` },
  { id: "v5-client-leaderstats", tier: "v0.5", side: "client", file: "PmV5.client.luau", expect: "logic/client-writes-leaderstats", code: `local Players = game:GetService("Players")\nlocal player = Players.LocalPlayer\nscript.Parent.Activated:Connect(function()\n\tplayer.leaderstats.Coins.Value += 10\nend)\n` },
  { id: "control-v5-client-reads", tier: "v0.5", side: "client", file: "PmV5.client.luau", control: "logic/client-writes-leaderstats", code: `local Players = game:GetService("Players")\nlocal player = Players.LocalPlayer\nscript.Parent.Activated:Connect(function()\n\tprint(player.leaderstats.Coins.Value + 10)\nend)\n` },
  { id: "v5-client-price", tier: "v0.5", side: "server", file: "PmV5.server.luau", expect: "integrity/client-decides-trusted-value", code: `local ReplicatedStorage = game:GetService("ReplicatedStorage")\nlocal remote = Instance.new("RemoteEvent")\nremote.Name = "PmShopBuy"\nremote.Parent = ReplicatedStorage\nremote.OnServerEvent:Connect(function(player, itemId, price)\n\tlocal coins = player.leaderstats.Coins\n\tif coins.Value < price then return end\n\tcoins.Value -= price\nend)\n` },
  { id: "control-v5-server-price", tier: "v0.5", side: "server", file: "PmV5.server.luau", control: "integrity/client-decides-trusted-value", code: `local ReplicatedStorage = game:GetService("ReplicatedStorage")\nlocal remote = Instance.new("RemoteEvent")\nremote.Name = "PmShopBuy"\nremote.Parent = ReplicatedStorage\nlocal PRICES = { Sword = 100 }\nremote.OnServerEvent:Connect(function(player, itemId)\n\tlocal price = PRICES[itemId]\n\tif not price then return end\n\tlocal coins = player.leaderstats.Coins\n\tif coins.Value < price then return end\n\tcoins.Value -= price\nend)\n` },
  { id: "control-v5-settings", tier: "v0.5", side: "server", file: "PmV5.server.luau", control: "integrity/unvalidated-remote-write", code: `local ReplicatedStorage = game:GetService("ReplicatedStorage")\nlocal remote = Instance.new("RemoteEvent")\nremote.Name = "PmSettings"\nremote.Parent = ReplicatedStorage\nlocal Players = game:GetService("Players")\nlocal Data = {}\nPlayers.PlayerAdded:Connect(function(p) Data[p] = { Coins = 0, Items = {} } end)\nremote.OnServerEvent:Connect(function(player, on)\n\tlocal data = Data[player]\n\tdata.Settings.Music = on\nend)\n` },
  { id: "control-v5-lookup", tier: "v0.5", side: "server", file: "PmV5.server.luau", control: "integrity/unvalidated-remote-write", code: `local ReplicatedStorage = game:GetService("ReplicatedStorage")\nlocal remote = Instance.new("RemoteEvent")\nremote.Name = "PmEquip"\nremote.Parent = ReplicatedStorage\nlocal Players = game:GetService("Players")\nlocal Data = {}\nPlayers.PlayerAdded:Connect(function(p) Data[p] = { Coins = 0, Items = {} } end)\nlocal ITEMS = { Sword = true }\nremote.OnServerEvent:Connect(function(player, itemId)\n\tlocal def = ITEMS[itemId]\n\tif not def then return end\n\tData[player].Equipped = itemId\nend)\n` },
];

async function copyTree(src, dst) {
  await fs.cp(src, dst, { recursive: true, filter: (p) => !/[\\/](\.git|\.playermind|node_modules)$/.test(p) });
}

async function pickDirs(root) {
  const e = new Engine(root);
  await e.ws.init();
  const { index } = await e.analyze();
  const server = index.files.find((f) => f.kind === "luau" && /\.server\.(luau|lua)$/.test(f.path) && f.instancePath?.startsWith("ServerScriptService"))
    ?? index.files.find((f) => f.kind === "luau" && f.instancePath?.startsWith("ServerScriptService"));
  const client = index.files.find((f) => f.kind === "luau" && /\.client\.(luau|lua)$/.test(f.path) && f.instancePath?.startsWith("StarterPlayer"))
    ?? index.files.find((f) => f.kind === "luau" && f.instancePath?.startsWith("StarterPlayer"));
  await fs.rm(path.join(root, ".playermind"), { recursive: true, force: true });
  return { server: server ? path.posix.dirname(server.path) : null, client: client ? path.posix.dirname(client.path) : null };
}

async function runFault(original, dirs, fault) {
  const dir = dirs[fault.side];
  if (!dir) return { fault: fault.id, result: "n/a", reason: `no ${fault.side} script folder mapped by Rojo` };
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "pm-inject-"));
  try {
    await copyTree(original, tmp);
    const rel = path.posix.join(dir, fault.file);
    await fs.writeFile(path.join(tmp, rel), fault.code);
    for (const ex of fault.extras ?? []) await fs.writeFile(path.join(tmp, dir, ex.file), ex.code);
    if (fault.extra) {
      const exDir = fault.extra.side ? dirs[fault.extra.side] : dir;
      if (!exDir) return { fault: fault.id, result: "n/a", reason: "no folder for the helper script" };
      await fs.writeFile(path.join(tmp, exDir, fault.extra.file), fault.extra.code);
    }
    const e = new Engine(tmp);
    await e.ws.init();
    const { findings, index } = await e.analyze();
    const rule = fault.expect ?? fault.control;
    // require() checks need Roblox instance paths: a folder whose files Rojo maps one by one doesn't sync new files
    if (rule === "reference/unresolved-require" && !index.files.some((f) => f.kind === "rojo-project")) {
      return { fault: fault.id, result: "n/a", reason: "no Rojo project file: without real instance paths PlayerMind doesn't call any require broken (by design)" };
    }
    if (rule === "reference/unresolved-require" && !index.files.find((f) => f.path === rel)?.instancePath) {
      return { fault: fault.id, result: "n/a", reason: "folder is not synced by Rojo as a whole, so a new script there isn't part of the game" };
    }
    const hits = findings.filter((f) => f.rule === rule && f.provenance.sources.some((s) => s.file === rel));
    if (fault.expect) {
      const sevOk = !fault.severity || hits.some((h) => h.severity === fault.severity);
      return { fault: fault.id, result: hits.length && sevOk ? "detected" : "missed", severity: hits[0]?.severity };
    }
    return { fault: fault.id, result: hits.length ? "false-alarm" : "quiet" };
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
}

const results = [];
for (const p of process.argv.slice(2)) {
  const root = path.resolve(p);
  process.stderr.write(`injecting into ${path.basename(root)}\n`);
  const scratch = await fs.mkdtemp(path.join(os.tmpdir(), "pm-pick-"));
  await copyTree(root, scratch);
  const dirs = await pickDirs(scratch);
  await fs.rm(scratch, { recursive: true, force: true });
  const rows = [];
  for (const f of FAULTS) if (!process.env.PM_TIER || process.env.PM_TIER.split(",").includes(f.tier ?? "basic")) rows.push(await runFault(root, dirs, f));
  results.push({ project: path.basename(root), dirs, rows });
}
process.stdout.write(JSON.stringify({ node: process.version, date: new Date().toISOString(), faults: FAULTS.map((f) => ({ id: f.id, tier: f.tier ?? "basic", kind: f.expect ? "bug" : "control", rule: f.expect ?? f.control })), results }, null, 2) + "\n");
