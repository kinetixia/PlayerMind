local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local DataStoreService = game:GetService("DataStoreService")
local Config = require(ReplicatedStorage.Shared.TycoonConfig)

local cashStore = DataStoreService:GetDataStore("Cash")
local plots = workspace:WaitForChild("Plots")

Players.PlayerAdded:Connect(function(player)
	local leaderstats = Instance.new("Folder")
	leaderstats.Name = "leaderstats"
	leaderstats.Parent = player
	local cash = Instance.new("IntValue")
	cash.Name = "Cash"
	cash.Value = 10
	cash.Parent = leaderstats

	local saved = cashStore:GetAsync(player.UserId)
	if saved then cash.Value = saved end
end)

Players.PlayerRemoving:Connect(function(player)
	cashStore:SetAsync(player.UserId, player.leaderstats.Cash.Value)
end)

for _, plot in plots:GetChildren() do
	local claimPad = plot.ClaimPad
	claimPad.Touched:Connect(function(hit)
		local player = Players:GetPlayerFromCharacter(hit.Parent)
		if player and plot:GetAttribute("Owner") == nil then
			plot:SetAttribute("Owner", player.UserId)
		end
	end)

	for _, button in plot.Buttons:GetChildren() do
		button.Touched:Connect(function(hit)
			local player = Players:GetPlayerFromCharacter(hit.Parent)
			if not player or plot:GetAttribute("Owner") ~= player.UserId then return end
			local price = button:GetAttribute("Price")
			local cash = player.leaderstats.Cash
			if cash.Value >= price then
				cash.Value -= price
				button:Destroy()
			end
		end)
	end
end

-- droppers pay out on a loop
task.spawn(function()
	while true do
		task.wait(1)
		for _, player in Players:GetPlayers() do
			local cash = player.leaderstats.Cash
			cash.Value = cash.Value + 2
		end
	end
end)
