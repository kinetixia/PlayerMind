local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local DataStoreService = game:GetService("DataStoreService")
local MarketplaceService = game:GetService("MarketplaceService")

local ShopItems = require(ReplicatedStorage.Shared.ShopItems)
local Utils = require(ReplicatedStorage.Shared.Utils) -- file was deleted
local Economy = require(script.Parent.Economy) -- never created

local store = DataStoreService:GetDataStore("Gems")

Players.PlayerAdded:Connect(function(player)
	local leaderstats = Instance.new("Folder")
	leaderstats.Name = "leaderstats"
	leaderstats.Parent = player
	local gems = Instance.new("IntValue")
	gems.Name = "Gems"
	gems.Parent = leaderstats
	gems.Value = store:GetAsync(player.UserId) or 0
end)

local function promptVip(player)
	MarketplaceService:PromptProductPurchase(player, 123456)
end
