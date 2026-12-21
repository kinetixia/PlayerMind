// A stand-in for Roblox Studio's MCP server. Shared by PlayerMind and RoCore tests.
// It answers the fixed scripts from src/studio/luau.ts from a JSON world file. With
// path to a Luau binary as the last argument it runs those scripts in that VM against a
// small mock. The Studio client passes no other environment variables to its child.
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createInterface } from "node:readline";
import { tmpdir } from "node:os";
import { join } from "node:path";

const [, , file, LUAU] = process.argv;
const world = () => JSON.parse(readFileSync(file, "utf8"));
const seal = (v) => { const b = Buffer.isBuffer(v) ? v : Buffer.from(JSON.stringify(v)); return `RBXDATA[${b.length}:${b.toString("base64")}]RBXEND`; };
const services = ["Workspace", "Lighting", "MaterialService", "ReplicatedFirst", "ReplicatedStorage", "ServerScriptService", "ServerStorage", "StarterGui", "StarterPack", "StarterPlayer", "Teams", "SoundService", "TextChatService"];
const ordered = (s) => services.flatMap((n) => (s.scripts ?? []).filter((x) => x.names[0] === n));
function sums(text) {
  let a = 0, b = 0;
  for (const v of Buffer.from(text)) { a = (Math.imul(a, 31) + v) >>> 0; b = (b * 131 + v) % 4294967291; }
  return [a, b];
}

function answer(studio, side, code) {
  if (code.startsWith("-- Read-only script list")) {
    const from = Number(/for i = (\d+), #scripts/.exec(code)[1]);
    const [, rows, bytes] = /#out\.rows >= (\d+) or spent >= (\d+)/.exec(code).map(Number);
    const all = ordered(studio), out = { total: all.length, rows: [], next: 0 };
    let spent = 0;
    for (let i = from; i <= all.length; i++) {
      if (out.rows.length >= rows || spent >= bytes) { out.next = i; break; }
      const s = all[i - 1];
      const size = s.source === null ? -1 : Buffer.byteLength(s.source);
      spent += Math.max(0, size);
      out.rows.push([s.names, s.className, s.context ?? "Legacy", s.disabled ? 1 : 0, size, ...(size < 0 || size > 1_000_000 ? [0, 0] : sums(s.source))]);
    }
    return seal(out);
  }
  if (code.startsWith("-- Read-only script text")) {
    const all = ordered(studio);
    const ranges = JSON.parse("[" + /for i, want in \{(.*)\} do/.exec(code)[1].replace(/\{/g, "[").replace(/\}/g, "]") + "]");
    return seal(Buffer.concat(ranges.map(([i, from, to]) => Buffer.from(all[i - 1]?.source ?? "").subarray(from - 1, to))));
  }
  if (code.startsWith("-- Read-only session facts | Server")) return seal(studio.server ?? { players: 1, instances: 120 });
  if (code.startsWith("-- Read-only session facts | Client")) return seal(studio.client ?? { width: 1280, height: 720, touch: false, keyboard: true, mouse: true, gamepad: false, quality: 0, players: 1 });
  if (code.includes("leaderstats snapshot")) return JSON.stringify(studio.stats ?? [{ Coins: 5 }]);
  if (code.includes("inventory counts")) return JSON.stringify(studio.tools ?? [{ stored: 1, equipped: 0 }]);
  if (code.startsWith("-- PlayerMind Senses")) return JSON.stringify(studio.screen ?? { v: 1, width: 1280, height: 720, ui: [], sounds: [], partial: false, skipped: 0, samples: 0 });
  if (code.startsWith("-- RoCore")) return JSON.stringify(studio.timing?.[side.toLowerCase()] ?? { v: 1, side: side.toLowerCase(), ms: Array(60).fill(16.6), ...(side === "Client" ? { width: 1280, height: 720 } : {}) });
  throw new Error("Unknown script");
}

const lua = (v) => typeof v === "string" ? `buffer.tostring((function() local t = {${[...Buffer.from(v)].join(",")}} local b = buffer.create(#t) for i, x in t do buffer.writeu8(b, i - 1, x) end return b end)())` : String(v);
function vm(studio, side, code) {
  const dir = mkdtempSync(join(tmpdir(), "fake-luau-"));
  try {
    const nodes = ordered(studio).map((s) => `add({${s.names.map(lua).join(",")}}, "${s.className}", "${s.context ?? "Legacy"}", ${!!s.disabled}, ${s.source === null ? "nil" : lua(s.source)})`).join("\n");
    const c = { width: 1280, height: 720, touch: false, keyboard: true, mouse: true, gamepad: false, quality: 0, players: 1, ...studio.client };
    const server = { players: 1, instances: 3, ...studio.server };
    writeFileSync(join(dir, "run.luau"), `
local function encode(v)
  if type(v) == "table" then
    local out = {}
    if #v > 0 or next(v) == nil then for i, x in ipairs(v) do out[i] = encode(x) end return "[" .. table.concat(out, ",") .. "]" end
    for k, x in pairs(v) do out[#out + 1] = encode(tostring(k)) .. ":" .. encode(x) end
    return "{" .. table.concat(out, ",") .. "}"
  elseif type(v) == "string" then
    return '"' .. string.gsub(v, '[%c"\\\\]', function(c) return string.format("\\\\u%04x", string.byte(c)) end) .. '"'
  elseif type(v) == "number" then return string.format("%.17g", v) end
  return tostring(v)
end
local roots, listed = {}, {}
local game = {}
local function add(names, class, context, off, source)
  local node = roots[names[1]]
  for i = 2, #names do node = {Name = names[i], Parent = node} end
  local item = setmetatable({Name = node.Name, Parent = node.Parent, ClassName = class, RunContext = {Name = context}, Disabled = off}, {__index = function(_, k)
    if k == "Source" then if source == nil then error("no access") end return source end
    error(k .. " is not a member")
  end})
  item.IsA = function(_, name) return name == "LuaSourceContainer" or name == class end
  table.insert(listed[names[1]], {Name = "Folder", IsA = function() return false end})
  table.insert(listed[names[1]], item)
end
for _, name in {${services.map((s) => `"${s}"`).join(",")}} do
  listed[name] = {}
  roots[name] = {Name = name, Parent = game, GetDescendants = function() return listed[name] end}
end
${nodes}
local many = {}
for i = 1, ${side === "Server" ? server.players : c.players} do many[i] = {} end
local things = {}
for i = 1, ${server.instances ?? 3} do things[i] = {} end
local workspace = {GetDescendants = function() return things end, CurrentCamera = {ViewportSize = {X = ${c.width}, Y = ${c.height}}}}
local services = {
  HttpService = {JSONEncode = function(_, v) return encode(v) end},
  Players = {GetPlayers = function() return many end},
  RunService = {IsStudio = function() return true end, IsRunning = function() return ${!!studio.playing} end, IsClient = function() return ${side === "Client"} end, IsServer = function() return ${side !== "Client"} end},
  UserInputService = {TouchEnabled = ${c.touch}, KeyboardEnabled = ${c.keyboard}, MouseEnabled = ${c.mouse}, GamepadEnabled = ${c.gamepad}},
}
local UserSettings = function() return {GetService = function() return {SavedQualityLevel = {Value = ${c.quality}}} end} end
game.GetService = function(_, name) return services[name] or roots[name] or error("no service") end
print((function()
${code}
end)())
`);
    return execFileSync(LUAU, [join(dir, "run.luau")], { encoding: "utf8", maxBuffer: 64e6 }).trim();
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

const id = { type: "string" };
let looks = 0;
const tools = (w) => [
  { name: "list_roblox_studios", inputSchema: { type: "object", properties: {} } },
  { name: "get_studio_state", inputSchema: { type: "object", properties: { studio_id: id }, required: ["studio_id"] } },
  { name: "execute_luau", inputSchema: { type: "object", properties: { ...(w.old ? {} : { studio_id: id }), code: { type: "string" }, datamodel_type: { type: "string", enum: ["Edit", "Client", "Server"] } }, required: ["code", "datamodel_type"] } },
  ...(w.shot === undefined ? [] : [{ name: "screen_capture", inputSchema: { type: "object", properties: { studio_id: id, camera_position: { type: "string" } }, required: ["studio_id"] } }]),
];
function call(name, a) {
  const w = world();
  if (w.log) appendFileSync(w.log, JSON.stringify({ name, side: a.datamodel_type, studio: a.studio_id, code: a.code?.split("\n")[0] }) + "\n");
  if (name === "list_roblox_studios") {
    looks++;
    if (w.list !== undefined) return w.list;
    // "late" windows show up from the second look on, as in Studio.
    return JSON.stringify({ studios: w.studios.filter((s) => !s.late || looks > 1).map(({ id, name, placeId, active }) => ({ studio_id: id, name, place_id: placeId, active })) });
  }
  const studio = w.studios.find((s) => s.id === a.studio_id);
  if (!studio) throw new Error("Unknown studio_id");
  if (name === "get_studio_state" && w.text) return `Current Studio Mode: ${studio.playing ? "Play" : "Edit"}`;
  if (name === "get_studio_state") return JSON.stringify({ play_state: studio.playing ? "Playing" : "Stopped", available_datamodels: studio.playing ? ["Edit", "Client", "Server"] : ["Edit"] });
  // "shot" is the path of an image file, or null for a reply without an image.
  if (name === "screen_capture") return w.shot ? { type: "image", mimeType: w.shot.endsWith("png") ? "image/png" : "image/jpeg", data: readFileSync(w.shot).toString("base64") } : "no viewport";
  if (name !== "execute_luau") throw new Error("Unknown tool");
  const side = a.datamodel_type;
  if (side !== "Edit" && !studio.playing) throw new Error(`${side} datamodel is not available`);
  if (studio.missing?.includes(side)) throw new Error(`${side} datamodel is not available`);
  const real = !!LUAU && a.code.startsWith("-- Read-only");
  if (real && w.log) appendFileSync(w.log + ".vm", side + "\n");
  const text = real ? vm(studio, side, a.code) : answer(studio, side, a.code);
  const shown = w.wrap ? JSON.stringify({ success: true, result: text }) : text;
  return w.limit && shown.length > w.limit ? shown.slice(0, w.limit) + "... (truncated)" : shown;
}

if (world().banner) process.stdout.write(world().banner + "\n");
createInterface({ input: process.stdin }).on("line", (line) => {
  const m = JSON.parse(line);
  if (m.id === undefined || !m.method) return;
  const send = (body) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, ...body }) + "\n");
  if (m.method === "initialize") return send({ result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "fake", version: "1" } } });
  if (m.method === "tools/list") return send({ result: { tools: tools(world()) } });
  if (m.method !== "tools/call") return send({ error: { code: -32601, message: "no" } });
  try {
    const r = call(m.params.name, m.params.arguments);
    send({ result: { content: [typeof r === "string" ? { type: "text", text: r } : r] } });
  }
  catch (e) { send({ result: { isError: true, content: [{ type: "text", text: e.message }] } }); }
}).on("close", () => process.exit(0));
