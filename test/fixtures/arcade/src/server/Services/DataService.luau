--!strict
local DataStoreService = game:GetService("DataStoreService")
local Players = game:GetService("Players")
local HttpService = game:GetService("HttpService")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Signal = require(ReplicatedStorage.Shared.Signal)

local AUTOSAVE = 60
local DEFAULTS = { Coins = 0, Items = {} :: { string }, LastDaily = 0, Receipts = {} :: { string }, Settings = { Music = true } }
local store = DataStoreService:GetDataStore("Player", "v2")

local DataService = { Loaded = Signal.new() }
local profiles: { [Player]: typeof(DEFAULTS) } = {}

local function copy<T>(value: T): T
	if type(value) ~= "table" then
		return value
	end
	local out = {}
	for k, v in value :: any do
		out[k] = copy(v)
	end
	return out :: any
end
local function reconcile(data: any, template: any)
	for k, v in template do
		if data[k] == nil then
			data[k] = copy(v)
		elseif type(v) == "table" and type(data[k]) == "table" then
			reconcile(data[k], v)
		end
	end
	return data
end
local function retry(times: number, fn: () -> any): (boolean, any)
	local ok, result
	for i = 1, times do
		ok, result = pcall(fn)
		if ok then
			return true, result
		end
		task.wait(2 ^ i * 0.25)
	end
	return false, result
end
local function key(player: Player)
	return "u" .. player.UserId
end

function DataService.Get(player: Player)
	return profiles[player]
end
function DataService.Save(player: Player): boolean
	local data = profiles[player]
	if not data then
		return false
	end
	local ok, problem = retry(3, function()
		return store:UpdateAsync(key(player), function(_old)
			return data, { player.UserId }
		end)
	end)
	if not ok then
		warn("Not saved", HttpService:JSONEncode({ user = player.UserId, problem = tostring(problem) }))
	end
	return ok
end

local function leaderstats(player: Player, data: typeof(DEFAULTS))
	local folder = Instance.new("Folder")
	folder.Name = "leaderstats"
	local coins = Instance.new("IntValue")
	coins.Name = "Coins"
	coins.Value = data.Coins
	coins.Parent = folder
	-- The profile is the truth. Whatever changes the number goes through it.
	coins.Changed:Connect(function(value)
		data.Coins = value
	end)
	folder.Parent = player
end
local function added(player: Player)
	local ok, saved = retry(3, function()
		return store:GetAsync(key(player))
	end)
	if not player:IsDescendantOf(Players) then
		return
	end
	if not ok then
		player:Kick("Your data could not be loaded. Please join again.")
		return
	end
	local data = reconcile(if type(saved) == "table" then saved else {}, DEFAULTS)
	profiles[player] = data
	leaderstats(player, data)
	DataService.Loaded:Fire(player, data)
end

function DataService.Start()
	Players.PlayerAdded:Connect(added)
	for _, player in Players:GetPlayers() do
		task.spawn(added, player)
	end
	Players.PlayerRemoving:Connect(function(player)
		DataService.Save(player)
		profiles[player] = nil
	end)
	game:BindToClose(function()
		local waiting = 0
		for player in profiles do
			waiting += 1
			task.spawn(function()
				DataService.Save(player)
				waiting -= 1
			end)
		end
		while waiting > 0 do
			task.wait()
		end
	end)
	task.spawn(function()
		while true do
			task.wait(AUTOSAVE)
			for player in table.clone(profiles) do
				DataService.Save(player)
			end
		end
	end)
end
return DataService
