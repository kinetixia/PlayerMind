local Players = game:GetService("Players")
local DataStoreService = game:GetService("DataStoreService")
local stageStore = DataStoreService:GetDataStore("ObbyStage")
local checkpoints = workspace:WaitForChild("Checkpoints")

Players.PlayerAdded:Connect(function(player)
	local leaderstats = Instance.new("Folder")
	leaderstats.Name = "leaderstats"
	leaderstats.Parent = player
	local stage = Instance.new("IntValue")
	stage.Name = "Stage"
	stage.Value = 1
	stage.Parent = leaderstats

	local ok, saved = pcall(function()
		return stageStore:GetAsync("stage_" .. player.UserId)
	end)
	if ok and saved then stage.Value = saved end

	player.CharacterAdded:Connect(function(character)
		local cp = checkpoints:FindFirstChild(tostring(stage.Value))
		if cp then
			task.wait()
			character:PivotTo(cp.CFrame + Vector3.new(0, 3, 0))
		end
	end)
end)

for _, checkpoint in checkpoints:GetChildren() do
	checkpoint.Touched:Connect(function(hit)
		local player = Players:GetPlayerFromCharacter(hit.Parent)
		if not player then return end
		local n = tonumber(checkpoint.Name)
		local stage = player.leaderstats.Stage
		if n and n == stage.Value + 1 then
			stage.Value = n
			player.RespawnLocation = checkpoint
		end
	end)
end

local function save(player)
	pcall(function()
		stageStore:SetAsync("stage_" .. player.UserId, player.leaderstats.Stage.Value)
	end)
end
Players.PlayerRemoving:Connect(save)
game:BindToClose(function()
	for _, p in Players:GetPlayers() do save(p) end
end)
