--!strict
local Signal = {}
Signal.__index = Signal

function Signal.new()
	return setmetatable({ _handlers = {} :: { [number]: (...any) -> () }, _next = 0 }, Signal)
end
function Signal.Connect(self, fn: (...any) -> ())
	self._next += 1
	local id = self._next
	self._handlers[id] = fn
	return function()
		self._handlers[id] = nil
	end
end
function Signal.Fire(self, ...)
	for _, fn in table.clone(self._handlers) do
		task.spawn(fn, ...)
	end
end
return Signal
