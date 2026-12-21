-- TEST ONLY. The few Roblox APIs the play probes use, for the official Luau VM.
-- A property or method that is missing here is an error, as it is in Roblox.
local BASES = {
  Part = {"BasePart"}, NumberValue = {"ValueBase"}, BoolValue = {"ValueBase"}, TextButton = {"GuiButton", "GuiObject"}, Frame = {"GuiObject"}, TextLabel = {"GuiObject"}, ScreenGui = {"LayerCollector"},
}
local methods = {}
local meta = {__index = function(self, k)
  if methods[k] then return methods[k] end
  local v = self.props[k]
  if v ~= nil then return v end
  if k == "Parent" then return nil end
  for _, c in self.children do if c.Name == k then return c end end
  error(k .. " is not a valid member of " .. self.ClassName, 2)
end}
function new(class, name, parent, props)
  local self = setmetatable({ClassName = class, Name = name, Parent = parent, props = props or {}, children = {}, attributes = {}}, meta)
  if parent then table.insert(parent.children, self) end
  return self
end
function methods.IsA(self, name)
  return name == "Instance" or name == self.ClassName or table.find(BASES[self.ClassName] or {}, name) ~= nil
end
function methods.GetChildren(self) return table.clone(self.children) end
function methods.GetDescendants(self)
  local out = {}
  local function walk(i) for _, c in i.children do table.insert(out, c) walk(c) end end
  walk(self)
  return out
end
function methods.FindFirstChild(self, name) for _, c in self.children do if c.Name == name then return c end end return nil end
function methods.FindFirstChildOfClass(self, name) for _, c in self.children do if c.ClassName == name then return c end end return nil end
function methods.FindFirstChildWhichIsA(self, name, deep) for _, c in (if deep then self:GetDescendants() else self.children) do if c:IsA(name) then return c end end return nil end
function methods.FindFirstAncestorOfClass(self, name)
  local p = rawget(self, "Parent")
  while p do if p.ClassName == name then return p end p = rawget(p, "Parent") end
  return nil
end
function methods.IsDescendantOf(self, other)
  local p = rawget(self, "Parent")
  while p do if p == other then return true end p = rawget(p, "Parent") end
  return false
end
function methods.GetAttributes(self) return table.clone(self.attributes) end
function methods.FireServer(self) assert(self.ClassName == "RemoteEvent" or self.ClassName == "UnreliableRemoteEvent") end
function methods.InvokeServer(self) assert(self.ClassName == "RemoteFunction") end

-- Like HttpService: an empty table becomes [], NaN and infinity are errors.
local function encode(v)
  if type(v) == "table" then
    if next(v) == nil then return "[]" end
    local out = {}
    if #v > 0 then for i, x in v do out[i] = encode(x) end return "[" .. table.concat(out, ",") .. "]" end
    for k, x in v do assert(type(k) == "string") table.insert(out, encode(k) .. ":" .. encode(x)) end
    return "{" .. table.concat(out, ",") .. "}"
  elseif type(v) == "string" then
    assert(utf8.len(v), "Can't convert to JSON")
    return '"' .. string.gsub(v, '[%c"\\]', function(c) return string.format("\\u%04x", string.byte(c)) end) .. '"'
  elseif type(v) == "number" then
    assert(v == v and math.abs(v) ~= math.huge, "Can't convert to JSON")
    return string.format("%.17g", v)
  end
  return tostring(v)
end

function V(x, y, z) return {X = x, Y = y, Z = z} end
Enum = {MessageType = {MessageError = "MessageError"}}
SIDE, history, player = "Server", {}, nil
game = new("DataModel", "Game", nil)
workspace = new("Workspace", "Workspace", game)
players = new("Players", "Players", game)
local replicated = new("ReplicatedStorage", "ReplicatedStorage", game)
function methods.GetPlayers(self) local out = {} for _, c in self.children do if c.ClassName == "Player" then table.insert(out, c) end end return out end
local services = {
  Workspace = workspace, Players = setmetatable({}, {__index = function(_, k)
    if k == "LocalPlayer" then return if SIDE == "Client" then player else nil end
    if k == "GetPlayers" then return function() return players:GetPlayers() end end
    return players[k]
  end}),
  ReplicatedStorage = replicated,
  HttpService = {JSONEncode = function(_, v) return encode(v) end},
  LogService = {GetLogHistory = function() return history end},
  RunService = {IsStudio = function() return true end, IsRunning = function() return true end, IsServer = function() return SIDE == "Server" end, IsClient = function() return SIDE == "Client" end},
}
function methods.GetService(_, name) return services[name] or error("'" .. name .. "' is not a valid Service name", 2) end
task = {spawn = function(f) f() end, wait = function() end}

local function folder(names, root, upTo, class)
  local node = root
  for i = 1, upTo do node = node:FindFirstChild(names[i]) or new(class, names[i], node, {Visible = true}) end
  return node
end
function at(names, class, position, props)
  local own = class == "ProximityPrompt" or class == "ClickDetector"
  local parent = folder(names, game, #names - (if own then 2 else 1), "Folder")
  local part = new("Part", names[if own then #names - 1 else #names], parent, {Position = position})
  if own then new(class, names[#names], part, props) elseif class ~= "" then new(class, "TouchInterest", part) end
end
function button(names, gui, text)
  local screen = gui:FindFirstChild(names[1]) or new("ScreenGui", names[1], gui, {Enabled = true})
  local parent = screen
  for i = 2, #names - 1 do parent = parent:FindFirstChild(names[i]) or new("Frame", names[i], parent, {Visible = true, AbsoluteSize = {X = 100, Y = 40}}) end
  new("TextButton", names[#names], parent, {Visible = true, Active = true, Text = text, AbsoluteSize = {X = 100, Y = 40}})
end
function remote(names, class) new(class, names[#names], folder(names, game, #names - 1, "Folder")) end
