// Fixed, read-only Luau. No text from a project, a tool argument or a model is
// inserted here except the bounded integers below. Shared by PlayerMind and RoCore.

/** Services that hold a game's own scripts. Plugins, CoreGui and settings are never visited. */
export const SERVICES = ["Workspace", "Lighting", "MaterialService", "ReplicatedFirst", "ReplicatedStorage", "ServerScriptService", "ServerStorage",
  "StarterGui", "StarterPack", "StarterPlayer", "Teams", "SoundService", "TextChatService"];

// Replies travel as Base64 between markers. Studio can wrap, quote or escape a
// string result, and a missing end marker shows that it cut the text short.
const SEAL = `local function seal(text)
  local map = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
  local code = {}
  for i = 1, 64 do code[i - 1] = string.byte(map, i) end
  local input, size = buffer.fromstring(text), #text
  local out = buffer.create(math.ceil(size / 3) * 4)
  local at = 0
  for i = 0, size - 1, 3 do
    local a = buffer.readu8(input, i)
    local b = if i + 1 < size then buffer.readu8(input, i + 1) else 0
    local c = if i + 2 < size then buffer.readu8(input, i + 2) else 0
    buffer.writeu8(out, at, code[a // 4])
    buffer.writeu8(out, at + 1, code[a % 4 * 16 + b // 16])
    buffer.writeu8(out, at + 2, if i + 1 < size then code[b % 16 * 4 + c // 64] else 61)
    buffer.writeu8(out, at + 3, if i + 2 < size then code[c % 64] else 61)
    at += 4
  end
  return "RBXDATA[" .. size .. ":" .. buffer.tostring(out) .. "]RBXEND"
end
`;
const WALK = `local scripts = {}
for _, name in {${SERVICES.map((s) => `"${s}"`).join(", ")}} do
  local ok, service = pcall(function() return game:GetService(name) end)
  if ok and service then
    for _, item in service:GetDescendants() do
      if item:IsA("LuaSourceContainer") then scripts[#scripts + 1] = item end
    end
  end
end
local function read(item)
  local ok, text = pcall(function() return item.Source end)
  return if ok and type(text) == "string" then text else nil
end
`;

/** List scripts from a position: instance names, class, run context, size and two checksums. */
export function listScripts(from: number, rows: number, bytes: number): string {
  return `-- Read-only script list | Edit datamodel
${SEAL}${WALK}
local out = {total = #scripts, rows = {}, next = 0}
local spent = 0
for i = ${int(from)}, #scripts do
  if #out.rows >= ${int(rows)} or spent >= ${int(bytes)} then out.next = i break end
  local item = scripts[i]
  local text = read(item)
  local names, node = {}, item
  while node and node ~= game do table.insert(names, 1, node.Name) node = node.Parent end
  local size, a, b = -1, 0, 0
  if text then
    size = #text
    if size <= ${MAX_SCRIPT} then
      local raw = buffer.fromstring(text)
      for k = 0, size - 1 do
        local v = buffer.readu8(raw, k)
        a = (a * 31 + v) % 4294967296
        b = (b * 131 + v) % 4294967291
      end
      spent += size
    end
  end
  local context, off = "Legacy", false
  pcall(function() context = item.RunContext.Name end)
  pcall(function() off = item.Disabled end)
  out.rows[#out.rows + 1] = {names, item.ClassName, context, if off then 1 else 0, size, a, b}
end
return seal(game:GetService("HttpService"):JSONEncode(out))`;
}

/** Read byte ranges as one block. The caller checks each script against the list. */
export function readScripts(ranges: [index: number, from: number, to: number][]): string {
  return `-- Read-only script text | Edit datamodel
${SEAL}${WALK}
local parts = {}
for i, want in {${ranges.map((r) => `{${r.map(int).join(",")}}`).join(",")}} do
  local item = scripts[want[1]]
  local text = item and read(item) or ""
  parts[i] = string.sub(text, want[2], want[3])
end
return seal(table.concat(parts))`;
}

/** Session facts without names or ids of players. */
export const SERVER_FACTS = `-- Read-only session facts | Server datamodel
${SEAL}local run = game:GetService("RunService")
if not run:IsStudio() or not run:IsRunning() or not run:IsServer() then error("Run on a playing Studio server") end
return seal(game:GetService("HttpService"):JSONEncode({
  players = #game:GetService("Players"):GetPlayers(),
  instances = #workspace:GetDescendants(),
}))`;
export const CLIENT_FACTS = `-- Read-only session facts | Client datamodel
${SEAL}local run = game:GetService("RunService")
if not run:IsStudio() or not run:IsRunning() or not run:IsClient() then error("Run on a playing Studio client") end
local input = game:GetService("UserInputService")
local camera = workspace.CurrentCamera
if not camera then error("Wait for the camera") end
local quality = 0
pcall(function() quality = UserSettings():GetService("UserGameSettings").SavedQualityLevel.Value end)
return seal(game:GetService("HttpService"):JSONEncode({
  width = math.floor(camera.ViewportSize.X + 0.5), height = math.floor(camera.ViewportSize.Y + 0.5),
  touch = input.TouchEnabled, keyboard = input.KeyboardEnabled, mouse = input.MouseEnabled, gamepad = input.GamepadEnabled,
  quality = quality, players = #game:GetService("Players"):GetPlayers(),
}))`;

export const MAX_SCRIPT = 1_000_000;
function int(n: number): string {
  if (!Number.isSafeInteger(n) || n < 0) throw new Error("Expected a position");
  return String(n);
}

/** Undo seal(). Returns null when Studio shortened the reply. */
export function unseal(text: string): Buffer | null {
  const start = text.indexOf("RBXDATA[");
  if (start < 0) return null;
  const m = /^(\d{1,9}):([A-Za-z0-9+/]*={0,2})\]RBXEND/.exec(text.slice(start + 8));
  if (!m) return null;
  const data = Buffer.from(m[2]!, "base64");
  return data.length === Number(m[1]) ? data : null;
}
/** Studio started a sealed reply, so a missing end means that it was cut. */
export const wasCut = (text: string) => text.includes("RBXDATA[");
