--!strict
-- Keeps what has to be cleaned up together.
local Trove = {}
Trove.__index = Trove

function Trove.new()
	return setmetatable({ _items = {} :: { any } }, Trove)
end
function Trove:Add(item: any): any
	table.insert(self._items, item)
	return item
end
function Trove:Clean()
	for i = #self._items, 1, -1 do
		local item = self._items[i]
		if typeof(item) == "RBXScriptConnection" then
			item:Disconnect()
		elseif typeof(item) == "Instance" then
			item:Destroy()
		elseif type(item) == "thread" then
			pcall(task.cancel, item)
		elseif type(item) == "function" then
			item()
		end
	end
	table.clear(self._items)
end
return Trove
