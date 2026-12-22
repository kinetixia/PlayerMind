--!strict
local MarketplaceService = game:GetService("MarketplaceService")
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Items = require(ReplicatedStorage.Shared.Items)
local DataService = require(script.Parent.DataService)

local Remotes = ReplicatedStorage.Remotes
local COINS_PRODUCT = 1234567
local DAY = 24 * 60 * 60
local ShopService = {}

local function coinsOf(player: Player): IntValue?
	local stats = player:FindFirstChild("leaderstats")
	return stats and stats:FindFirstChild("Coins") :: IntValue?
end
local function give(player: Player, id: string)
	local item = Items[id]
	if item.Tool and player:FindFirstChildOfClass("Backpack") then
		local source = ReplicatedStorage.Assets:FindFirstChild(item.Tool)
		if source then
			source:Clone().Parent = player:FindFirstChildOfClass("Backpack")
		end
	elseif id == "Speed" and player.Character then
		local humanoid = player.Character:FindFirstChildOfClass("Humanoid")
		if humanoid then
			humanoid.WalkSpeed = 24
		end
	end
end
local function buy(player: Player, id: unknown): (boolean, string)
	if type(id) ~= "string" or not Items[id] then
		return false, "Unknown item"
	end
	local data, coins = DataService.Get(player), coinsOf(player)
	if not data or not coins then
		return false, "Still loading"
	elseif table.find(data.Items, id) then
		return false, "Already owned"
	elseif coins.Value < Items[id].Price then
		return false, "Not enough coins"
	end
	coins.Value -= Items[id].Price
	table.insert(data.Items, id)
	give(player, id)
	return true, "Bought " .. Items[id].Name
end

function ShopService.Start()
	Remotes.BuyItem.OnServerInvoke = buy
	Remotes.ClaimDaily.OnServerEvent:Connect(function(player)
		local data, coins = DataService.Get(player), coinsOf(player)
		if data and coins and os.time() - data.LastDaily >= DAY then
			data.LastDaily = os.time()
			coins.Value += 50
			Remotes.Notify:FireClient(player, "Daily reward: 50 coins")
		end
	end)
	Remotes.SetSetting.OnServerEvent:Connect(function(player, name: unknown, value: unknown)
		local data = DataService.Get(player)
		if data and name == "Music" and type(value) == "boolean" then
			data.Settings.Music = value
		end
	end)
	MarketplaceService.ProcessReceipt = function(receipt)
		local player = Players:GetPlayerByUserId(receipt.PlayerId)
		local data = player and DataService.Get(player)
		local coins = player and coinsOf(player)
		if not player or not data or not coins or receipt.ProductId ~= COINS_PRODUCT then
			return Enum.ProductPurchaseDecision.NotProcessedYet
		end
		if not table.find(data.Receipts, receipt.PurchaseId) then
			table.insert(data.Receipts, receipt.PurchaseId)
			coins.Value += 500
		end
		return if DataService.Save(player) then Enum.ProductPurchaseDecision.PurchaseGranted else Enum.ProductPurchaseDecision.NotProcessedYet
	end
	DataService.Loaded:Connect(function(player, data)
		local function spawned()
			for _, id in data.Items do
				give(player, id)
			end
		end
		player.CharacterAdded:Connect(spawned)
		if player.Character then
			spawned()
		end
	end)
end
return ShopService
