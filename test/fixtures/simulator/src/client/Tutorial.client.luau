-- First-session hint: point new players at the click button, then the egg shop.
local Players = game:GetService("Players")
local player = Players.LocalPlayer
local hint = player:WaitForChild("PlayerGui"):WaitForChild("HUD"):WaitForChild("TutorialHint")

local beam = Instance.new("Beam")
beam.Name = "GuideArrow"
hint.Text = "Click the big button to earn coins!"
task.delay(10, function()
	hint.Text = "Buy your first egg at the shop"
end)
