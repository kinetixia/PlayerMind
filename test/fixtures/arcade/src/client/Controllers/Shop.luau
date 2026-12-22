--!strict
local MarketplaceService = game:GetService("MarketplaceService")
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local StarterGui = game:GetService("StarterGui")
local TweenService = game:GetService("TweenService")
local Items = require(ReplicatedStorage:WaitForChild("Shared"):WaitForChild("Items"))

local player = Players.LocalPlayer
local remotes = ReplicatedStorage:WaitForChild("Remotes")
local Shop = {}

function Shop.Start()
	local hud = player:WaitForChild("PlayerGui"):WaitForChild("Hud")
	local frame, template = hud.Shop, hud.Shop.Template
	local list = {}
	for _, item in Items do
		table.insert(list, item)
	end
	table.sort(list, function(a, b)
		return a.Price < b.Price
	end)
	for order, item in list do
		local button = template:Clone()
		button.Name = item.Id
		button.Text = string.format("%s (%d)", item.Name, item.Price)
		button.LayoutOrder = order
		button.Visible = true
		button.Parent = frame
		local busy = false
		button.Activated:Connect(function()
			if busy then
				return
			end
			busy = true
			local ok, bought, message = pcall(remotes.BuyItem.InvokeServer, remotes.BuyItem, item.Id)
			busy = false
			button.Text = if ok then message else "Try again"
			if ok and bought then
				TweenService:Create(button, TweenInfo.new(0.2), { BackgroundColor3 = Color3.fromRGB(80, 200, 120) }):Play()
			elseif ok then
				MarketplaceService:PromptProductPurchase(player, 1234567)
			end
		end)
	end
	frame.Layout.SortOrder = Enum.SortOrder.LayoutOrder
	hud.ShopButton.Activated:Connect(function()
		frame.Visible = not frame.Visible
	end)
	hud.DailyButton.MouseButton1Click:Connect(function()
		remotes.ClaimDaily:FireServer()
	end)
	remotes.Notify.OnClientEvent:Connect(function(text)
		pcall(StarterGui.SetCore, StarterGui, "SendNotification", { Title = "Arcade", Text = text, Duration = 4 })
	end)
	local coins = player:WaitForChild("leaderstats"):WaitForChild("Coins")
	local function show()
		hud.Coins.Text = tostring(coins.Value)
	end
	coins:GetPropertyChangedSignal("Value"):Connect(show)
	show()
end
return Shop
