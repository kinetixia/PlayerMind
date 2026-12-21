-- TEST ONLY. The parts of a Roblox client that the Senses probe reads, for the official Luau VM.
-- Unknown members raise an error, as in Roblox. SCENE is a table with view, touch, players and tree.
local KINDS = {
  Frame = {"GuiObject"}, ScrollingFrame = {"GuiObject"}, CanvasGroup = {"GuiObject"}, ImageLabel = {"GuiObject"}, TextLabel = {"GuiObject"},
  TextButton = {"GuiButton", "GuiObject"}, ImageButton = {"GuiButton", "GuiObject"}, TextBox = {"GuiObject"},
  ScreenGui = {"LayerCollector"}, Part = {"BasePart"},
}
local function v2(x, y) return {X = x, Y = y} end
local V3 = {}
V3.__index = function(v, k) if k == "Magnitude" then return math.sqrt(v.X^2 + v.Y^2 + v.Z^2) end return nil end
V3.__sub = function(a, b) return setmetatable({X = a.X - b.X, Y = a.Y - b.Y, Z = a.Z - b.Z}, V3) end
local function v3(t) return setmetatable({X = t[1], Y = t[2], Z = t[3]}, V3) end
local function color(n) return {R = n // 65536 / 255, G = n // 256 % 256 / 255, B = n % 256 / 255} end

local methods = {}
local meta = {__index = function(self, k)
  if methods[k] then return methods[k] end
  if self.props[k] ~= nil then return self.props[k] end
  if k == "Parent" then return nil end
  error(tostring(k) .. " is not a valid member of " .. self.ClassName, 2)
end}
function methods.IsA(self, name) return name == self.ClassName or table.find(KINDS[self.ClassName] or {}, name) ~= nil end
function methods.GetChildren(self) return table.clone(self.children) end
function methods.FindFirstChildOfClass(self, name) for _, c in self.children do if c.ClassName == name then return c end end return nil end
function methods.FindFirstChild(self, name, deep)
  for _, c in self.children do
    if c.Name == name then return c end
    local found = deep and c:FindFirstChild(name, true)
    if found then return found end
  end
  return nil
end
function methods.IsDescendantOf(self, other)
  local p = rawget(self, "Parent")
  while p do if p == other then return true end p = rawget(p, "Parent") end
  return false
end

-- Roblox reports positions below the top bar inset. Boxes here are given the same way.
local drawn = {}
local function build(t, parent, order)
  local props = {}
  local self = setmetatable({ClassName = t.class, Name = t.name or t.class, Parent = parent, props = props, children = {}}, meta)
  if parent then table.insert(parent.children, self) end
  if KINDS[t.class] and t.box then
    props.AbsolutePosition, props.AbsoluteSize = v2(t.box[1], t.box[2]), v2(t.box[3], t.box[4])
    props.AbsoluteRotation = t.rotation or 0
    props.Visible = t.visible ~= false
    props.ClipsDescendants = t.clips == true
    props.BackgroundTransparency = if t.bg then 0 else 1
    props.BackgroundColor3 = color(t.bg or 0)
    local press = self:IsA("GuiButton") or t.class == "TextBox"
    props.Active = if t.active == nil then press else t.active
    props.InputSink = {Name = if t.sink then t.sink elseif props.Active then "Activate" else "None"}
    if t.class == "CanvasGroup" then props.GroupTransparency = t.fade or 0 end
    if string.sub(t.class, 1, 4) == "Text" then
      props.Text, props.TextTransparency, props.RichText = t.text or "", 0, t.rich == true
      props.TextColor3, props.TextSize, props.TextScaled = color(t.ink or 0), t.size or 18, t.scaled == true
      props.TextFits, props.TextBounds = t.fits ~= false, v2(10, t.lines or t.size or 18)
    end
    table.insert(drawn, {item = self, layer = order.layer, z = t.z or 1, n = #drawn})
  elseif t.class == "ScreenGui" then
    props.Enabled = t.enabled ~= false
    props.AbsolutePosition, props.AbsoluteSize = v2(0, -(t.under or 0)), v2(SCENE.view[1], SCENE.view[2] - SCENE.inset[2] + (t.under or 0))
    order = {layer = t.order or 0}
  elseif t.class == "Part" then
    props.Position, props.Size = v3(t.at), v3(t.extent or {1, 1, 1})
  elseif t.class == "Attachment" then
    props.WorldPosition = v3(t.at)
  elseif t.class == "Sound" then
    props.Looped, props.IsLoaded, props.IsPlaying = t.loop == true, t.loaded ~= false, t.playing ~= false
    props.Volume, props.PlaybackLoudness, props.RollOffMaxDistance = t.volume or 0.5, t.loud or 0, t.reach or 10000
  elseif t.class == "SoundGroup" then
    props.Volume = t.volume or 1
  end
  for _, c in t.children or {} do build(c, self, order) end
  if t.class == "Sound" then props.SoundGroup = if t.group then self.Parent:FindFirstChild(t.group) else false end
  return self
end
local gui = build({class = "PlayerGui", children = SCENE.gui}, nil, {layer = 0})
gui.props.GetGuiObjectsAtPosition = function(_, x, y)
  assert(x == math.floor(x) and y == math.floor(y), "int expected")
  local hits = {}
  for _, d in drawn do
    local p, s = d.item.AbsolutePosition, d.item.AbsoluteSize
    if x >= p.X and y >= p.Y and x < p.X + s.X and y < p.Y + s.Y then table.insert(hits, d) end
  end
  table.sort(hits, function(a, b)
    if a.layer ~= b.layer then return a.layer > b.layer end
    if a.z ~= b.z then return a.z > b.z end
    return a.n > b.n
  end)
  local out = {}
  for i, d in hits do out[i] = d.item end
  return out
end
local camera = {ViewportSize = v2(SCENE.view[1], SCENE.view[2]), CFrame = {Position = v3({0, 0, 0})}}
local workspace = build({class = "Workspace", children = SCENE.world}, nil, {})
workspace.props.CurrentCamera = camera
local sounds = build({class = "SoundService", children = SCENE.sounds}, nil, {})
sounds.props.GetListener = function() return {Name = "Camera"}, nil end
local me = setmetatable({ClassName = "Player", Name = SCENE.player[1], props = {DisplayName = SCENE.player[2]}, children = {gui}}, meta)
local function encode(v)
  if type(v) == "table" then
    if next(v) == nil then return "[]" end
    local out = {}
    if #v > 0 then for i, x in v do out[i] = encode(x) end return "[" .. table.concat(out, ",") .. "]" end
    for k, x in v do table.insert(out, encode(k) .. ":" .. encode(x)) end
    return "{" .. table.concat(out, ",") .. "}"
  elseif type(v) == "string" then return '"' .. string.gsub(v, '[%c"\\]', function(c) return string.format("\\u%04x", string.byte(c)) end) .. '"'
  elseif type(v) == "number" then assert(v == v and math.abs(v) ~= math.huge, "Can't convert to JSON") return string.format("%.17g", v) end
  return tostring(v)
end
local free = SCENE.topbar
local services = {
  Players = {LocalPlayer = me, GetPlayers = function() return {me} end}, SoundService = sounds,
  GuiService = {GetGuiInset = function() return v2(SCENE.inset[1], SCENE.inset[2]), v2(0, 0) end, TopbarInset = {Min = v2(free[1], 0), Max = v2(free[2], free[3])}},
  HttpService = {JSONEncode = function(_, v) return encode(v) end},
}
local game = {GetService = function(_, name) return services[name] or error("no service " .. name) end}
local task = {wait = function() end}
local typeof = function(v) return if getmetatable(v) == meta then "Instance" else type(v) end
