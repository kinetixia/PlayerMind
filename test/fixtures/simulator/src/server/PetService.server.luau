local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Config = require(ReplicatedStorage.Shared.Config)
local Inventory = require(script.Parent.Inventory)

local hatch = Instance.new("RemoteFunction")
hatch.Name = "HatchEgg"
hatch.Parent = ReplicatedStorage:WaitForChild("Remotes")

hatch.OnServerInvoke = function(player, eggName)
	if typeof(eggName) ~= "string" then return nil end
	local egg = Config.Eggs[eggName]
	if not egg then return nil end
	local coins = player.leaderstats.Coins
	if coins.Value < egg.Price then
		return { ok = false, reason = "Not enough coins" }
	end
	coins.Value -= egg.Price
	local pet = egg.Pets[math.random(1, #egg.Pets)]
	Inventory.add(player, pet)
	return { ok = true, pet = pet }
end
