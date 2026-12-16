local Inventory = {}
local owned: { [Player]: { string } } = {}

function Inventory.add(player: Player, pet: string)
	owned[player] = owned[player] or {}
	table.insert(owned[player], pet)
end

function Inventory.equip(player: Player, pet: string): boolean
	return table.find(owned[player] or {}, pet) ~= nil
end

function Inventory.get(player: Player)
	return owned[player] or {}
end

return Inventory
