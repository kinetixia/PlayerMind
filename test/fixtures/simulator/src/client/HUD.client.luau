local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local TweenService = game:GetService("TweenService")

local player = Players.LocalPlayer
local gui = player:WaitForChild("PlayerGui"):WaitForChild("HUD")
local clickButton = gui:WaitForChild("ClickButton")
local remotes = ReplicatedStorage:WaitForChild("Remotes")
local click = remotes:WaitForChild("Click")
local rewardPopup = remotes:WaitForChild("RewardPopup")
local pop = gui:WaitForChild("PopSound")

clickButton.MouseButton1Click:Connect(function()
	click:FireServer()
end)

rewardPopup.OnClientEvent:Connect(function(amount)
	pop:Play()
	local label = gui.CoinLabel
	TweenService:Create(label, TweenInfo.new(0.15), { TextSize = 32 }):Play()
	label.Text = "+" .. tostring(amount)
end)

local shopButton = gui:WaitForChild("ShopButton")
shopButton.Activated:Connect(function()
	gui.ShopFrame.Visible = not gui.ShopFrame.Visible
end)
