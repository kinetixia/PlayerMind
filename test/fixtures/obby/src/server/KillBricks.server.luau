for _, part in workspace:GetDescendants() do
	if part:IsA("BasePart") and (part.Name == "KillBrick" or part.Name == "Lava") then
		part.Touched:Connect(function(hit)
			local humanoid = hit.Parent:FindFirstChildOfClass("Humanoid")
			if humanoid then humanoid.Health = 0 end
		end)
	end
end
