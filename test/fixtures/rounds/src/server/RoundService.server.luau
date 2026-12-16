local Players = game:GetService("Players")
local Teams = game:GetService("Teams")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local RoundConfig = require(ReplicatedStorage.Shared.RoundConfig)

local roundState = Instance.new("RemoteEvent")
roundState.Name = "RoundState"
roundState.Parent = ReplicatedStorage

local awardWin = Instance.new("RemoteEvent")
awardWin.Name = "AwardWin"
awardWin.Parent = ReplicatedStorage

local damage = Instance.new("RemoteEvent")
damage.Name = "Damage"
damage.Parent = ReplicatedStorage

Players.PlayerAdded:Connect(function(player)
	local leaderstats = Instance.new("Folder")
	leaderstats.Name = "leaderstats"
	leaderstats.Parent = player
	local wins = Instance.new("IntValue")
	wins.Name = "Wins"
	wins.Parent = leaderstats
end)

-- BUG on purpose for the fixture: trusts the client
awardWin.OnServerEvent:Connect(function(player, amount)
	player.leaderstats.Wins.Value += amount
end)

damage.OnServerEvent:Connect(function(player, target, amount)
	local humanoid = target and target:FindFirstChildOfClass("Humanoid")
	if humanoid then
		humanoid:TakeDamage(amount)
	end
end)

while true do
	roundState:FireAllClients("Intermission", RoundConfig.IntermissionTime)
	task.wait(RoundConfig.IntermissionTime)
	if #Players:GetPlayers() >= RoundConfig.MinPlayers then
		roundState:FireAllClients("Round", RoundConfig.RoundTime)
		for _, p in Players:GetPlayers() do
			p.Team = Teams.Fighters
			p:LoadCharacter()
		end
		task.wait(RoundConfig.RoundTime)
	end
end
