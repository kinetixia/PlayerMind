local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Players = game:GetService("Players")
local status = Players.LocalPlayer:WaitForChild("PlayerGui"):WaitForChild("Status"):WaitForChild("Label")
local roundState = ReplicatedStorage:WaitForChild("RoundState")

roundState.OnClientEvent:Connect(function(phase, seconds)
	status.Text = phase .. " - " .. seconds .. "s"
end)
