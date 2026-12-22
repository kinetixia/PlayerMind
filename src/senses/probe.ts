// Use plain Lua syntax so the exact probe can also run against a mock object tree.
// A bounded traversal covers the local PlayerGui, SoundService and nearby tree
// structure in Workspace. Short instance names leave the client so that a flag can
// be found again. Player names in them are replaced. No text, sound IDs or user IDs.
// Row order is the wire format, see client.ts.
export const CLIENT_PROBE = `-- playermind Senses v2 | Client datamodel in Play mode | read-only
local player = game:GetService("Players").LocalPlayer
local gui = player and player:FindFirstChildOfClass("PlayerGui")
local camera = workspace.CurrentCamera
if not gui or not camera then error("Run on a ready Client in Play mode") end
local function round(x) return math.floor(x + 0.5) end
local out = {v=2, width=round(camera.ViewportSize.X), height=round(camera.ViewportSize.Y),
  ui={}, sounds={}, partial=false, skipped=0, names={}, soundNames={}, blockers={}}
local guiService = game:GetService("GuiService")
pcall(function()
  local corner = guiService:GetGuiInset()
  out.inset = {round(corner.X), round(corner.Y)}
end)
pcall(function()
  local free = guiService.TopbarInset
  out.topbar = {round(free.Min.X), round(free.Max.X), round(free.Max.Y)}
end)
local private = {}
for _, someone in ipairs(game:GetService("Players"):GetPlayers()) do
  table.insert(private, string.lower(someone.Name))
  table.insert(private, string.lower(someone.DisplayName))
end
local function label(o, root)
  local parts = {}
  while o and o ~= root and #parts < 3 do
    local name = string.lower(o.Name)
    local own = false
    for _, word in ipairs(private) do
      if #word > 2 and string.find(name, word, 1, true) then own = true end
    end
    name = own and "(player)" or string.gsub(string.gsub(o.Name, "[^%w _-]+", "?"), "%d%d%d%d%d+", "#")
    table.insert(parts, 1, string.sub(name, 1, 40))
    o = o.Parent
  end
  return table.concat(parts, ".")
end
local function luma(rgb)
  local function lin(c)
    if c <= 0.04045 then return c / 12.92 end
    return ((c + 0.055) / 1.055)^2.4
  end
  return 0.2126*lin(rgb.R) + 0.7152*lin(rgb.G) + 0.0722*lin(rgb.B)
end
local function pack(rgb)
  return round(rgb.R*255)*65536 + round(rgb.G*255)*256 + round(rgb.B*255)
end
local touch = gui:FindFirstChild("TouchGui")
local objects = {}
local function control(o, parent, clip, scrolling)
  local button = o:IsA("GuiButton")
  local field = o:IsA("TextBox")
  local text = (field or o:IsA("TextLabel") or o:IsA("TextButton")) and o.Text ~= "" and o.TextTransparency < 1
  if not (button or text or field) then return end
  if #out.ui >= 192 then out.partial = true return end
  local p, s = o.AbsolutePosition, o.AbsoluteSize
  local w = math.max(0, math.min(clip[3], p.X+s.X) - math.max(clip[1], p.X))
  local h = math.max(0, math.min(clip[4], p.Y+s.Y) - math.max(clip[2], p.Y))
  if scrolling and w*h == 0 then return end
  local visible = 0
  if s.X*s.Y > 0 then visible = round(100*w*h/(s.X*s.Y)) end
  local fits, size, contrast, ink, paper = -1, 0, 0, -1, -1
  local plain = not o:FindFirstChildOfClass("UIGradient")
  if plain and o.BackgroundTransparency == 0 then paper = pack(o.BackgroundColor3) end
  if text then
    fits = o.TextFits and 1 or 0
    if o.TextScaled then
      -- The bounds of all lines together, so this can only overstate the size.
      size = math.min(23, round(o.TextBounds.Y))
    else
      size = round(o.TextSize)
    end
    if o.TextTransparency == 0 and not o.RichText and plain then ink = pack(o.TextColor3) end
    if ink >= 0 and paper >= 0 then
      local a, b = luma(o.TextColor3), luma(o.BackgroundColor3)
      contrast = round(100*(math.max(a,b)+0.05)/(math.min(a,b)+0.05))
    end
  end
  table.insert(out.ui, {button and 1 or (field and 2 or 0), parent, round(p.X), round(p.Y),
    round(s.X), round(s.Y), visible, scrolling and 1 or 0, fits, size, contrast, -1, ink, paper})
  out.names[#out.ui] = label(o, gui)
  if (button or field) and w*h > 0 and o.Active then
    objects[#out.ui] = {o, math.max(clip[1], p.X), math.max(clip[2], p.Y), w, h}
  end
end
local sources = {}
local function visit(root, limit)
  local queue = {{root}}
  local n = 1
  while n <= #queue do
    local row = queue[n]
    local o, clip, scrolling = row[1], row[2], row[3]
    if o:IsA("ScreenGui") and o.Enabled and o ~= touch then
      local p, s = o.AbsolutePosition, o.AbsoluteSize
      clip = {p.X, p.Y, p.X+s.X, p.Y+s.Y}
    elseif clip and o:IsA("GuiObject") then
      if not o.Visible or (o:IsA("CanvasGroup") and o.GroupTransparency == 1) then
        clip = nil
      elseif o.AbsoluteRotation % 360 ~= 0 then
        out.skipped = out.skipped + 1
        clip = nil
      else
        control(o, row[4], clip, scrolling)
        if o:IsA("ScrollingFrame") then scrolling = true end
        if o.ClipsDescendants or o:IsA("ScrollingFrame") then
          local p, s = o.AbsolutePosition, o.AbsoluteSize
          clip = {math.max(clip[1],p.X), math.max(clip[2],p.Y),
            math.min(clip[3],p.X+s.X), math.min(clip[4],p.Y+s.Y)}
        end
      end
    end
    if o:IsA("Sound") or o:IsA("AudioPlayer") then
      if #sources < 64 then table.insert(sources, o) else out.partial = true end
    end
    for _, child in ipairs(o:GetChildren()) do
      if #queue >= limit then out.partial = true break end
      queue[#queue+1] = {child, clip, scrolling, n}
    end
    n = n + 1
  end
end
visit(gui, 1200)
visit(game:GetService("SoundService"), 400)
visit(workspace, 1600)
local function shown(o)
  while o and o ~= gui do
    if o:IsA("GuiObject") and not o.Visible then return false end
    if o:IsA("LayerCollector") and not o.Enabled then return false end
    o = o.Parent
  end
  return true
end
if touch and touch:IsA("LayerCollector") then
  local jump = touch:FindFirstChild("JumpButton", true)
  if jump and jump:IsA("GuiObject") and shown(jump) then
    local p, s = jump.AbsolutePosition, jump.AbsoluteSize
    out.jump = {round(p.X), round(p.Y), round(s.X), round(s.Y)}
  end
end
local function sinks(o)
  if o.Active then return true end
  local ok, mode = pcall(function() return o.InputSink.Name end)
  return ok and mode ~= "None"
end
-- Who receives a press here? Ask the engine for the objects from top to bottom.
local function pressed(o, x, y)
  for _, item in ipairs(gui:GetGuiObjectsAtPosition(round(x), round(y))) do
    if item == o or item:IsDescendantOf(o) then return true end
    if not o:IsDescendantOf(item) and not (touch and item:IsDescendantOf(touch)) and sinks(item) and shown(item) then
      return false, item
    end
  end
  return nil
end
for i = 1, #out.ui do
  local row = objects[i]
  if row then
    local ok = pcall(function()
      local seen, blocked, blocker = 0, 0, nil
      for _, at in ipairs({{0.5,0.5},{0.2,0.2},{0.8,0.2},{0.2,0.8},{0.8,0.8}}) do
        local free, item = pressed(row[1], row[2]+at[1]*row[4], row[3]+at[2]*row[5])
        if free ~= nil then seen = seen + 1 end
        if free == false then blocked = blocked + 1 blocker = blocker or item end
      end
      if seen == 5 then out.ui[i][12] = blocked*20 end
      if seen == 5 and blocker then 
        local p, s = blocker.AbsolutePosition, blocker.AbsoluteSize
        local clear = blocker.BackgroundTransparency >= 1 and not blocker:IsA("ImageLabel") and not blocker:IsA("ImageButton")
        table.insert(out.blockers, {i, label(blocker, gui), round(p.X), round(p.Y), round(s.X), round(s.Y), clear and 1 or 0})
      end
    end)
    if not ok then out.partial = true end
  end
end
local ears = camera.CFrame.Position
pcall(function()
  local kind, object = game:GetService("SoundService"):GetListener()
  if kind.Name ~= "Camera" then
    ears = nil
    if typeof(object) == "Instance" and object:IsA("BasePart") then ears = object.Position end
  end
end)
-- Studs from the listener to the nearest side of the emitter. Global sounds return -1.
local function distance(o)
  local host = o.Parent
  if not ears or not host then return -1 end
  if host:IsA("BasePart") then return math.max(0, (host.Position - ears).Magnitude - host.Size.Magnitude/2) end
  if host:IsA("Attachment") then return (host.WorldPosition - ears).Magnitude end
  return -1
end
local function sample(o, i)
  local classic = o:IsA("Sound")
  local state = out.sounds[i] or {classic and 0 or 1, 0, 0, 0, classic and 0 or -1, classic and o.Looped and 1 or 0, -1, -1}
  local ready = (classic and o.IsLoaded) or (not classic and o.IsReady)
  if ready then state[3] = 1 end
  if o.IsPlaying then
    state[2] = state[2] + 1
    local volume = o.Volume
    if classic then
      local g = o.SoundGroup
      for _ = 1, 8 do
        if not g or not g:IsA("SoundGroup") then break end
        volume = volume * g.Volume
        g = g.Parent
      end
      state[5] = math.max(state[5], round(o.PlaybackLoudness))
      local far = distance(o)
      if far >= 0 then
        far = math.min(1000000, round(far))
        state[7] = state[7] < 0 and far or math.min(state[7], far)
        state[8] = math.min(1000000, round(o.RollOffMaxDistance))
      end
    end
    state[4] = math.max(state[4], math.min(1000000, math.ceil(volume*100)))
  end
  out.sounds[i] = state
end
for i, o in ipairs(sources) do out.soundNames[i] = label(o, game) end
out.samples = #sources > 0 and 5 or 0
for tick = 1, out.samples do
  if tick > 1 then task.wait(0.05) end
  for i, o in ipairs(sources) do
    if not pcall(sample, o, i) then
      out.partial = true
      out.sounds[i] = out.sounds[i] or {0,0,0,0,0,0,-1,-1}
    end
  end
end
return game:GetService("HttpService"):JSONEncode(out)`;
