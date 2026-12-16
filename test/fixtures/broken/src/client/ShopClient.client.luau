local ReplicatedStorage = game:GetService("ReplicatedStorage")
local buyItem = ReplicatedStorage:WaitForChild("BuyItem")
-- TODO: hook up to a button
local function tryBuy(name)
	buyItem:FireServer(name)
end
