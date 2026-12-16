local Players = game:GetService("Players")
local DataStoreService = game:GetService("DataStoreService")
local store = DataStoreService:GetDataStore("PlayerData_v1")

local function save(player)
	local stats = player:FindFirstChild("leaderstats")
	if not stats then return end
	local ok, err = pcall(function()
		store:UpdateAsync(tostring(player.UserId), function()
			return { Coins = stats.Coins.Value }
		end)
	end)
	if not ok then warn("save failed", err) end
end

Players.PlayerAdded:Connect(function(player)
	local ok, data = pcall(function()
		return store:GetAsync(tostring(player.UserId))
	end)
	if ok and data then
		player:WaitForChild("leaderstats").Coins.Value = data.Coins
	end
end)

Players.PlayerRemoving:Connect(save)
game:BindToClose(function()
	for _, p in Players:GetPlayers() do save(p) end
end)
