local Players = game:GetService("Players")
local DataStoreService = game:GetService("DataStoreService")
local store = DataStoreService:GetDataStore("PlayerData_v1")
-- Saving for a player whose data never loaded would wipe it.
local loaded = {}

local function save(player)
	local stats = player:FindFirstChild("leaderstats")
	if not stats or not loaded[player] then return end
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
	loaded[player] = ok or nil
	if ok and data then
		player:WaitForChild("leaderstats").Coins.Value = data.Coins
	end
end)

Players.PlayerRemoving:Connect(function(player)
	save(player)
	loaded[player] = nil
end)
game:BindToClose(function()
	for _, p in Players:GetPlayers() do save(p) end
end)
