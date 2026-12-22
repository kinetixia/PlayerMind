--!strict
export type Item = { Id: string, Name: string, Price: number, Tool: string? }

local Items: { [string]: Item } = {
	Sword = { Id = "Sword", Name = "Pixel Sword", Price = 40, Tool = "Sword" },
	Speed = { Id = "Speed", Name = "Speed Coil", Price = 25 },
}
return table.freeze(Items)
