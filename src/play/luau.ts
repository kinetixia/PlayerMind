// Luau for gameplay agents. Three fixed scripts read the running game. A fourth calls one
// remote from the test client and is used only by the Exploit Tester after consent.
// Instance names are the only outside text in them. Each byte outside [A-Za-z0-9 _] is
// written as a decimal escape, so a name can't end its string.

export function literal(s: string): string {
  return `"${[...Buffer.from(s, "utf8")].map((b) => /[A-Za-z0-9 _]/.test(String.fromCharCode(b)) && b < 128 ? String.fromCharCode(b) : "\\" + String(b).padStart(3, "0")).join("")}"`;
}
const paths = (list: string[][]) => `{${list.map((names) => `{${names.map(literal).join(",")}}`).join(",")}}`;

const HEAD = (side: "Server" | "Client") => `local run = game:GetService("RunService")
if not run:IsStudio() or not run:IsRunning() or not run:Is${side}() then error("Run on a playing Studio ${side.toLowerCase()}") end
local players = game:GetService("Players")
local function value(v)
  if type(v) == "number" then return if v ~= v then "nan" elseif v == math.huge then "inf" elseif v == -math.huge then "-inf" else v end
  if type(v) == "string" then return string.sub(v, 1, 64) end
  return if type(v) == "boolean" then v else nil
end
local function names(item, root)
  local out = {}
  while item and item ~= root and item ~= game do table.insert(out, 1, item.Name) item = item.Parent end
  return out
end
local function send(v) return game:GetService("HttpService"):JSONEncode(v) end
`;

/** State of the only test player, plus prompts, click detectors and touch pads in Workspace. */
export const serverProbe = (targets: string[][]) => `-- PlayerMind play probe | Server datamodel | read-only
${HEAD("Server")}local TARGETS = ${paths(targets)}
local MAX = 80
local list = players:GetPlayers()
local player = list[1]
local character = player and player.Character
local out = {players = #list, published = game.GameId ~= 0, t = workspace.DistributedGameTime, stats = {}, attrs = {}, tools = {}, things = {}, targets = {}, more = false}
local function position(item)
  while item and item ~= game and item ~= workspace do
    local p = if item:IsA("BasePart") then item.Position elseif item:IsA("Attachment") then item.WorldPosition elseif item:IsA("Model") then item:GetPivot().Position else nil
    if p then return {math.round(p.X * 10) / 10, math.round(p.Y * 10) / 10, math.round(p.Z * 10) / 10} end
    item = item.Parent
  end
  return nil
end
local function describe(item)
  local prompt = if item:IsA("ProximityPrompt") then item else item:FindFirstChildWhichIsA("ProximityPrompt", true)
  if prompt then
    return {n = names(prompt), k = "prompt", p = position(prompt), r = prompt.MaxActivationDistance, key = prompt.KeyboardKeyCode.Name, hold = prompt.HoldDuration, off = not prompt.Enabled, text = string.sub(prompt.ActionText .. " " .. prompt.ObjectText, 1, 80)}
  end
  local click = if item:IsA("ClickDetector") then item else item:FindFirstChildWhichIsA("ClickDetector", true)
  if click then return {n = names(click), k = "click", p = position(click), r = click.MaxActivationDistance} end
  if item:IsA("TouchTransmitter") then return {n = names(item.Parent), k = "touch", p = position(item.Parent)} end
  return {n = names(item), k = if item:FindFirstChildOfClass("TouchTransmitter") then "touch" else "place", p = position(item)}
end
if player then
  local board = player:FindFirstChild("leaderstats")
  if board then
    for _, v in board:GetChildren() do
      if v:IsA("ValueBase") then out.stats[string.sub(v.Name, 1, 80)] = value(v.Value) end
    end
  end
  local n = 0
  for k, v in player:GetAttributes() do
    n += 1
    if n <= 60 then out.attrs[string.sub(k, 1, 80)] = value(v) end
  end
  for _, box in {player:FindFirstChildOfClass("Backpack") or false, character or false} do
    if box then
      for _, tool in box:GetChildren() do
        if tool:IsA("Tool") and #out.tools < 50 then table.insert(out.tools, string.sub(tool.Name, 1, 80)) end
      end
    end
  end
  local human = character and character:FindFirstChildOfClass("Humanoid")
  local root = character and character:FindFirstChild("HumanoidRootPart")
  out.alive = human ~= nil and root ~= nil and human.Health > 0
  out.pos = root and position(root) or nil
end
local first, second = {}, {}
for _, item in workspace:GetDescendants() do
  if character and item:IsDescendantOf(character) then continue end
  if item:IsA("ProximityPrompt") or item:IsA("ClickDetector") then table.insert(first, item)
  elseif item:IsA("TouchTransmitter") and not item:FindFirstAncestorOfClass("Tool") then table.insert(second, item) end
end
for _, group in {first, second} do
  for _, item in group do
    if #out.things < MAX then table.insert(out.things, describe(item)) else out.more = true end
  end
end
for i, path in TARGETS do
  local ok, item = pcall(function() return game:GetService(path[1]) end)
  if not ok then item = nil end
  for k = 2, #path do item = item and item:FindFirstChild(path[k]) end
  out.targets[i] = if item then describe(item) else false
end
return send(out)`;

/** Visible buttons of the test client. */
export const clientProbe = (targets: string[][]) => `-- PlayerMind play probe | Client datamodel | read-only
${HEAD("Client")}local TARGETS = ${paths(targets)}
local MAX = 60
local gui = players.LocalPlayer:FindFirstChildOfClass("PlayerGui")
local out = {me = players.LocalPlayer.Name, buttons = {}, targets = {}, more = false}
local function shown(item)
  if item.AbsoluteSize.X < 1 or item.AbsoluteSize.Y < 1 then return false end
  while item and item ~= gui do
    if item:IsA("GuiObject") and not item.Visible then return false end
    if item:IsA("LayerCollector") and not item.Enabled then return false end
    item = item.Parent
  end
  return item == gui
end
local function describe(item)
  local text = if item:IsA("TextButton") then item.Text else ""
  if text == "" then
    local label = item:FindFirstChildWhichIsA("TextLabel", true)
    text = if label then label.Text else ""
  end
  return {n = names(item, gui), k = "button", text = string.sub(text, 1, 80)}
end
if gui then
  for _, item in gui:GetDescendants() do
    if item:IsA("GuiButton") and item.Active and shown(item) then
      if #out.buttons < MAX then table.insert(out.buttons, describe(item)) else out.more = true end
    end
  end
  for i, path in TARGETS do
    local item = gui
    for k = 2, #path do item = item and item:FindFirstChild(path[k]) end
    out.targets[i] = if item and item:IsA("GuiObject") and shown(item) then describe(item) else false
  end
end
return send(out)`;

/** Errors in the output of one side since the playtest started. */
export const errorProbe = (side: "Server" | "Client") => `-- PlayerMind play errors | ${side} datamodel | read-only
${HEAD(side)}local out = {}
for _, line in game:GetService("LogService"):GetLogHistory() do
  if line.messageType == Enum.MessageType.MessageError then
    table.insert(out, string.sub(line.message, 1, 400))
    if #out > 60 then table.remove(out, 1) end
  end
end
return send({me = if players.LocalPlayer then players.LocalPlayer.Name elseif players:GetPlayers()[1] then players:GetPlayers()[1].Name else "", errors = out})`;

/** Remotes a client can reach. */
export const REMOTE_LIST = `-- PlayerMind play remotes | Server datamodel | read-only
${HEAD("Server")}local out = {}
for _, item in game:GetService("ReplicatedStorage"):GetDescendants() do
  if #out < 200 and (item:IsA("RemoteEvent") or item:IsA("UnreliableRemoteEvent") or item:IsA("RemoteFunction")) then table.insert(out, names(item)) end
end
return send(out)`;

/** The only values the Exploit Tester sends. "nothing" comes first: it shows what a plain call does. */
export const PAYLOADS = {
  nothing: ["nil", "no value"],
  negative: ["-1e9", "-1000000000"],
  huge: ["1e15", "1e15"],
  text: ['"999999"', 'the text "999999"'],
  table: ["{Amount = 1e9}", "a table"],
  infinity: ["math.huge", "infinity"],
  nan: ["0/0", "NaN"],
} as const;
export type Payload = keyof typeof PAYLOADS;

export const remoteCall = (remote: string[], payload: Payload) => `-- PlayerMind exploit check | Client datamodel | calls one remote
${HEAD("Client")}local PATH = (${paths([remote])})[1]
local item = game:GetService(PATH[1])
for k = 2, #PATH do item = item and item:FindFirstChild(PATH[k]) end
if not item then return send({sent = false, why = "not found"}) end
if item:IsA("RemoteFunction") then
  local done = false
  task.spawn(function() pcall(function() item:InvokeServer(${PAYLOADS[payload][0]}) end) done = true end)
  local limit = os.clock() + 3
  while not done and os.clock() < limit do task.wait(0.05) end
  return send({sent = true, answered = done})
elseif item:IsA("RemoteEvent") or item:IsA("UnreliableRemoteEvent") then
  item:FireServer(${PAYLOADS[payload][0]})
  return send({sent = true})
end
return send({sent = false, why = "not a remote"})`;
