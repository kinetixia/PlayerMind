local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Config = require(ReplicatedStorage.Shared.Config)

local remotes = Instance.new("Folder")
remotes.Name = "Remotes"
remotes.Parent = ReplicatedStorage

local click = Instance.new("RemoteEvent")
click.Name = "Click"
click.Parent = remotes

local reward = Instance.new("RemoteEvent")
reward.Name = "RewardPopup"
reward.Parent = remotes

local lastClick: { [Player]: number } = {}

click.OnServerEvent:Connect(function(player)
	local now = os.clock()
	if lastClick[player] and now - lastClick[player] < Config.ClickCooldown then
		return
	end
	lastClick[player] = now
	local coins = player.leaderstats.Coins
	coins.Value += Config.ClickReward
	reward:FireClient(player, Config.ClickReward)
end)
