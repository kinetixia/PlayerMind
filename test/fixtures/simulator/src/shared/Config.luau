--!strict
-- Tuning for Pet Clicker Simulator. Designers edit this file.
local Config = {}

Config.StartingCoins = 0
Config.ClickReward = 1 -- coins per click
Config.ClickCooldown = 0.15

Config.Upgrades = {
	{ Name = "Double Click", Price = 50, Multiplier = 2 },
	{ Name = "Auto Clicker", Price = 250, Multiplier = 1 },
	{ Name = "Golden Hand", Price = 600, Multiplier = 3 },
}

Config.Eggs = {
	Basic = { Price = 100, Pets = { "Dog", "Cat" } },
	Rare = { Price = 5_000, Pets = { "Dragon", "Phoenix" } },
}

Config.Islands = {
	{ Name = "Candy Island", Price = 2500 },
}

return Config
