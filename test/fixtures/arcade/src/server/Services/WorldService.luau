--!strict
local CollectionService = game:GetService("CollectionService")
local Debris = game:GetService("Debris")
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local TweenService = game:GetService("TweenService")
local Trove = require(ReplicatedStorage.Shared.Trove)
local DataService = require(script.Parent.DataService)

local MOST_COINS = 12
local random = Random.new(7)
local WorldService = {}

local function playerOf(hit: BasePart): (Player?, Humanoid?)
	local model = hit:FindFirstAncestorOfClass("Model")
	local humanoid = model and model:FindFirstChildOfClass("Humanoid")
	return model and Players:GetPlayerFromCharacter(model), humanoid
end
local function pay(player: Player, amount: number)
	local stats = DataService.Get(player) and player:FindFirstChild("leaderstats")
	if stats then
		(stats :: any).Coins.Value += amount
	end
end
local function spawnCoin()
	local coin = ReplicatedStorage.Assets.Coin:Clone()
	coin.CFrame = CFrame.new(random:NextInteger(-40, 40), 3, random:NextInteger(-40, 40)) * CFrame.Angles(0, math.rad(random:NextNumber(0, 360)), 0)
	local taken = false
	coin.Touched:Connect(function(hit)
		local player = playerOf(hit)
		if player and not taken then
			taken = true
			coin:Destroy()
			pay(player, 1)
		end
	end)
	CollectionService:AddTag(coin, "Coin")
	coin.Parent = workspace.Coins
	Debris:AddItem(coin, 30)
end
local function watchCharacter(player: Player)
	local trove = Trove.new()
	player.CharacterAdded:Connect(function(character)
		trove:Clean()
		local humanoid = character:WaitForChild("Humanoid", 10) :: Humanoid?
		if not humanoid then
			return
		end
		trove:Add(humanoid.HealthChanged:Connect(function(health)
			character:SetAttribute("Hurt", health < humanoid.MaxHealth)
		end))
		trove:Add(task.spawn(function()
			while humanoid.Health > 0 and character.Parent do
				task.wait(5)
				pay(player, 1)
			end
		end))
	end)
	player.AncestryChanged:Connect(function(_, parent)
		if not parent then
			trove:Clean()
		end
	end)
end

function WorldService.Start()
	local lastBurn: { [Model]: number } = setmetatable({}, { __mode = "k" }) :: any
	workspace.Lava.Touched:Connect(function(hit)
		local _, humanoid = playerOf(hit)
		local model = humanoid and humanoid.Parent :: Model
		if humanoid and model and os.clock() - (lastBurn[model] or 0) > 0.5 then
			lastBurn[model] = os.clock()
			humanoid:TakeDamage(20)
		end
	end)
	local chest = workspace.Chest
	local opened: { [Player]: number } = {}
	chest.Open.Triggered:Connect(function(player)
		if os.clock() - (opened[player] or -60) < 60 then
			return
		end
		opened[player] = os.clock()
		local tween = TweenService:Create(chest, TweenInfo.new(0.3, Enum.EasingStyle.Back, Enum.EasingDirection.Out, 0, true), { Size = Vector3.new(5, 5, 5) })
		tween:Play()
		tween.Completed:Wait()
		pay(player, 10)
	end)
	Players.PlayerRemoving:Connect(function(player)
		opened[player] = nil
	end)
	Players.PlayerAdded:Connect(watchCharacter)
	for _, player in Players:GetPlayers() do
		watchCharacter(player)
	end
	while true do
		if #workspace.Coins:GetChildren() < MOST_COINS then
			spawnCoin()
		end
		task.wait(1)
	end
end
return WorldService
