local Players = game:GetService("Players")
local player = Players.LocalPlayer
local cash = player:WaitForChild("leaderstats"):WaitForChild("Cash")
local ding = script:WaitForChild("Ding")
local last = cash.Value
cash.Changed:Connect(function(v)
	if v > last then ding:Play() end
	last = v
end)
