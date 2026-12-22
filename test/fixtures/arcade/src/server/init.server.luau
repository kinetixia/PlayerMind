--!strict
local services = {}
for _, module in script.Services:GetChildren() do
	if module:IsA("ModuleScript") then
		services[module.Name] = require(module) :: any
	end
end
for name, service in services do
	if type(service.Start) == "function" then
		task.spawn(service.Start)
	else
		warn(`{name} has no Start`)
	end
end
