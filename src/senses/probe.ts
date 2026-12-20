// Use plain Lua syntax so the exact probe can also run against a mock object tree.
// A bounded traversal covers the local PlayerGui, SoundService and nearby tree
// structure in Workspace. No names, text, paths or sound IDs leave the client.
export const CLIENT_PROBE = `-- PlayerMind Senses v1 | Client datamodel in Play mode | read-only
local player = game:GetService("Players").LocalPlayer
local gui = player and player:FindFirstChildOfClass("PlayerGui")
local camera = workspace.CurrentCamera
if not gui or not camera then error("Run on a ready Client in Play mode") end
local function round(x) return math.floor(x + 0.5) end
local out = {v=1, width=round(camera.ViewportSize.X), height=round(camera.ViewportSize.Y),
  ui={}, sounds={}, partial=false, skipped=0}
local function luma(rgb)
  local function lin(c)
    if c <= 0.04045 then return c / 12.92 end
    return ((c + 0.055) / 1.055)^2.4
  end
  return 0.2126*lin(rgb.R) + 0.7152*lin(rgb.G) + 0.0722*lin(rgb.B)
end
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
  local fits, size, contrast = -1, 0, 0
  if text then
    fits = o.TextFits and 1 or 0
    if not o.TextScaled then size = round(o.TextSize) end
    if o.BackgroundTransparency == 0 and o.TextTransparency == 0 and not o.RichText
        and not o:FindFirstChildOfClass("UIGradient") then
      local a, b = luma(o.TextColor3), luma(o.BackgroundColor3)
      contrast = round(100*(math.max(a,b)+0.05)/(math.min(a,b)+0.05))
    end
  end
  table.insert(out.ui, {button and 1 or (field and 2 or 0), parent, round(p.X), round(p.Y),
    round(s.X), round(s.Y), visible, scrolling and 1 or 0, fits, size, contrast})
end
local sources = {}
local function visit(root, limit)
  local queue = {{root}}
  local n = 1
  while n <= #queue do
    local row = queue[n]
    local o, clip, scrolling = row[1], row[2], row[3]
    if o:IsA("ScreenGui") and o.Enabled then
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
local function sample(o, i)
  local classic = o:IsA("Sound")
  local state = out.sounds[i] or {classic and 0 or 1, 0, 0, 0, classic and 0 or -1, classic and o.Looped and 1 or 0}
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
    end
    state[4] = math.max(state[4], math.min(1000000, math.ceil(volume*100)))
  end
  out.sounds[i] = state
end
out.samples = #sources > 0 and 5 or 0
for tick = 1, out.samples do
  if tick > 1 then task.wait(0.05) end
  for i, o in ipairs(sources) do
    if not pcall(sample, o, i) then
      out.partial = true
      out.sounds[i] = out.sounds[i] or {0,0,0,0,0,0}
    end
  end
end
return game:GetService("HttpService"):JSONEncode(out)`;
