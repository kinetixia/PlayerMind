--!strict
local CollectionService = game:GetService("CollectionService")
local ContextActionService = game:GetService("ContextActionService")
local Players = game:GetService("Players")
local RunService = game:GetService("RunService")
local UserInputService = game:GetService("UserInputService")
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local player = Players.LocalPlayer
local Camera = {}

function Camera.Start()
	local coins: { [BasePart]: number } = {}
	local function add(coin: Instance)
		if coin:IsA("BasePart") then
			coins[coin] = math.random() * math.pi * 2
		end
	end
	CollectionService:GetInstanceAddedSignal("Coin"):Connect(add)
	CollectionService:GetInstanceRemovedSignal("Coin"):Connect(function(coin)
		coins[coin :: BasePart] = nil
	end)
	for _, coin in CollectionService:GetTagged("Coin") do
		add(coin)
	end
	RunService.RenderStepped:Connect(function(dt)
		for coin, phase in coins do
			coins[coin] = phase + dt
			coin.CFrame = CFrame.new(coin.Position) * CFrame.Angles(0, phase + dt, 0)
		end
	end)
	local running = false
	local function sprint(_, state: Enum.UserInputState)
		running = state == Enum.UserInputState.Begin
		local character = player.Character
		local humanoid = character and character:FindFirstChildOfClass("Humanoid")
		if humanoid then
			humanoid.WalkSpeed = if running then 28 else 16
		end
		return Enum.ContextActionResult.Pass
	end
	ContextActionService:BindAction("Sprint", sprint, true, Enum.KeyCode.LeftShift, Enum.KeyCode.ButtonL3)
	UserInputService.InputBegan:Connect(function(input, typing)
		if typing then
			return
		end
		if input.KeyCode == Enum.KeyCode.M then
			ReplicatedStorage.Remotes.SetSetting:FireServer("Music", false)
		elseif input.KeyCode == Enum.KeyCode.R then
			local camera = workspace.CurrentCamera
			local result = workspace:Raycast(camera.CFrame.Position, camera.CFrame.LookVector * 200)
			if result then
				print("Looking at", result.Instance.Name, result.Position)
			end
		end
	end)
end
return Camera
