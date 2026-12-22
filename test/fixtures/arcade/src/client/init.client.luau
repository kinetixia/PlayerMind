--!strict
for _, module in script.Controllers:GetChildren() do
	task.spawn(function()
		(require(module) :: any).Start()
	end)
end
