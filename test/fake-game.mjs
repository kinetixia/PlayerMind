// TEST ONLY. A stand-in for a Studio playtest. It proves how the agents and probes behave
// against a known world. It is not Roblox and never ships as a way to run a game.
// Tool names and arguments follow a tools/list dump of the real Studio MCP server.
// Given a path to the official Luau VM as second argument, it runs the real probe scripts there.
import { spawn, execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const [, , file, LUAU] = process.argv, stateFile = file + ".state";
const world = JSON.parse(readFileSync(file, "utf8"));
const g = world.game;
const ME = "SecretTester77";
const fresh = () => ({ playing: false, began: 0, paid: 0, pos: g.spawn ?? [0, 3, 0], stats: { ...g.stats }, attrs: { ...g.attrs }, tools: [...(g.tools ?? [])], gone: [], open: [], server: [], client: [], respawn: 0 });
const load = () => existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, "utf8")) : { ...fresh(), playing: !!g.playing, began: Date.now() };
const store = (s) => writeFileSync(stateFile, JSON.stringify(s));
const seconds = (s) => (Date.now() - s.began) / 1000 / (g.pace ?? 1);
const key = (x) => x.names.join(".") + (x.pos ?? "");
const here = (s, x) => !s.gone.includes(key(x)) && (!x.hidden || s.open.includes(x.names.join(".")));
const things = (s) => (g.things ?? []).filter((x) => here(s, x));
const buttons = (s) => (g.buttons ?? []).filter((x) => here(s, x));
const remotes = g.remotes ?? [];

function income(s) {
  const t = seconds(s);
  for (const [k, v] of Object.entries(g.income ?? {})) s.stats[k] += v * (t - s.paid);
  s.paid = t;
  if (s.respawn && t >= s.respawn && !g.noRespawn) { s.respawn = 0; s.pos = g.spawn ?? [0, 3, 0]; }
}
function apply(s, x) {
  const e = x.effect ?? {};
  if (e.price && (s.stats[e.price[0]] ?? 0) < e.price[1]) return;
  if (e.price) s.stats[e.price[0]] -= e.price[1];
  for (const [k, v] of Object.entries(e.add ?? {})) s.stats[k] = (s.stats[k] ?? 0) + v;
  Object.assign(s.attrs, e.attrs ?? {});
  if (e.tool) s.tools.push(e.tool);
  if (e.error) s.server.push(e.error);
  if (e.clientError) s.client.push(e.clientError);
  if (e.open) s.open.push(e.open);
  if (e.once) s.gone.push(key(x));
  if (e.kill) s.respawn = seconds(s) + 2;
}

/** What the player sees now: the last opened screen, or the first one. */
const screen = (s) => g.screens[s.open.findLast((n) => g.screens[n]) ?? "start"];
const unquote = (q) => Buffer.from(q.replace(/\\(\d{3})/g, (_, d) => String.fromCharCode(Number(d))), "latin1").toString("utf8");
const targetsIn = (code) => { const m = /^local TARGETS = \{(.*)\}$/m.exec(code); return m ? [...m[1].matchAll(/\{([^{}]*)\}/g)].map((x) => [...x[1].matchAll(/"([^"]*)"/g)].map((y) => unquote(y[1]))) : []; };
const under = (x, path) => path.every((n, i) => x.names[i] === n);
function row(x) {
  if (x.kind === "prompt") return { n: x.names, k: "prompt", p: x.pos, r: x.range ?? 10, key: x.key ?? "E", hold: x.hold ?? 0, off: !!x.off, text: `${x.text ?? ""} ` };
  if (x.kind === "click") return { n: x.names, k: "click", p: x.pos, r: x.range ?? 32 };
  return { n: x.names, k: x.kind, p: x.pos };
}
function answer(s, side, code) {
  if (code.startsWith("-- playermind play probe | Server")) {
    const alive = !s.respawn;
    return { players: g.players ?? 1, published: !!g.published, t: seconds(s), stats: s.stats, attrs: s.attrs, tools: s.tools, alive, ...(alive ? { pos: s.pos } : {}), more: !!g.more,
      things: things(s).filter((x) => x.kind !== "place").map(row), targets: targetsIn(code).map((p) => { const x = things(s).find((t) => under(t, p)); return x ? row(x) : false; }) };
  }
  if (code.startsWith("-- playermind play probe | Client")) return { me: ME, more: false, buttons: buttons(s).map((b) => ({ n: b.names, k: "button", text: b.text ?? "" })),
    targets: targetsIn(code).map((p) => { const b = buttons(s).find((x) => x.names.join(".") === p.slice(1).join(".")); return b ? { n: b.names, k: "button", text: b.text ?? "" } : false; }) };
  if (code.startsWith("-- playermind Senses")) return screen(s).snapshot;
  if (code.startsWith("-- playermind play errors")) return { me: ME, errors: s[side.toLowerCase()] };
  if (code.startsWith("-- playermind play remotes")) return remotes.map((r) => r.names);
  if (code.startsWith("-- playermind exploit check")) return { sent: true };
  throw new Error("Unknown script");
}

/** What the server handler of this pretend game does with a value. */
function fire(s, code) {
  const names = [.../^local PATH = \((.*)\)\[1\]$/m.exec(code)[1].matchAll(/"([^"]*)"/g)].map((x) => unquote(x[1]));
  const remote = remotes.find((r) => r.names.join(".") === names.join("."));
  const value = /FireServer\((.*)\)/.exec(code)[1];
  if (!remote) return;
  for (const [k, v] of Object.entries(remote.reward ?? {})) s.stats[k] += v;
  if (remote.error) s.server.push(remote.error);
  if (!remote.trusts) return;
  if (value === "math.huge") s.stats[remote.trusts] = "inf";
  else if (value === "0/0") s.stats[remote.trusts] = "nan";
  else if (Number.isFinite(Number(value))) s.stats[remote.trusts] += Number(value);
}

const q = (v) => typeof v === "string" ? `"${[...Buffer.from(v)].map((b) => "\\" + String(b).padStart(3, "0")).join("")}"` : String(v);
function vm(s, side, code) {
  const dir = mkdtempSync(join(tmpdir(), "fake-game-"));
  try {
    const value = (v) => v === "nan" ? "0/0" : v === "inf" ? "math.huge" : q(v);
    const part = (x) => `at({${x.names.map(q).join(",")}}, "${{ prompt: "ProximityPrompt", click: "ClickDetector", touch: "TouchTransmitter", place: "" }[x.kind]}", V(${x.pos.join(",")}), {${x.kind === "prompt" ? `MaxActivationDistance = ${x.range ?? 10}, KeyboardKeyCode = {Name = "${x.key ?? "E"}"}, HoldDuration = ${x.hold ?? 0}, Enabled = ${!x.off}, ActionText = ${q(x.text ?? "")}, ObjectText = ""` : x.kind === "click" ? `MaxActivationDistance = ${x.range ?? 32}` : ""}})`;
    writeFileSync(join(dir, "run.luau"), `${readFileSync(fileURLToPath(new URL("roblox-mock.luau", import.meta.url)), "utf8")}
SIDE = "${side}"
game.GameId = ${g.published ? 99 : 0}
workspace.DistributedGameTime = ${seconds(s)}
for i = 1, ${g.players ?? 1} do
  local p = new("Player", i == 1 and "${ME}" or "Other" .. i, players)
  if i == 1 then player = p end
end
local board = new("Folder", "leaderstats", player)
${Object.entries(s.stats).map(([k, v]) => `new("${typeof v === "boolean" ? "BoolValue" : "NumberValue"}", ${q(k)}, board, {Value = ${value(v)}})`).join("\n")}
${Object.entries(s.attrs).map(([k, v]) => `player.attributes[${q(k)}] = ${value(v)}`).join("\n")}
local pack = new("Backpack", "Backpack", player)
${s.tools.map((t) => `new("Tool", ${q(t)}, pack)`).join("\n")}
player.Character = new("Model", "${ME}", workspace)
new("Humanoid", "Humanoid", player.Character, {Health = ${s.respawn ? 0 : 100}})
new("Part", "HumanoidRootPart", player.Character, {Position = V(${s.pos.join(",")})})
${things(s).map(part).join("\n")}
local gui = new("PlayerGui", "PlayerGui", player)
${buttons(s).map((b) => `button({${b.names.map(q).join(",")}}, gui, ${q(b.text ?? "")})`).join("\n")}
${remotes.map((r) => `remote({${r.names.map(q).join(",")}}, "${r.class ?? "RemoteEvent"}")`).join("\n")}
history = {${s[side.toLowerCase()].map((m) => `{message = ${q(m)}, messageType = Enum.MessageType.MessageError}`).join(",")}${g.chatter ? `, {message = "hello", messageType = "MessageOutput"}` : ""}}
print((function()
${code}
end)())
`);
    return execFileSync(LUAU, [join(dir, "run.luau")], { encoding: "utf8", maxBuffer: 16e6, stdio: ["ignore", "pipe", "pipe"] }).trim();
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

const id = { type: "string" }, client = { type: "string", enum: ["Client"] };
const tools = [
  { name: "list_roblox_studios", inputSchema: { type: "object", properties: {} } },
  { name: "get_studio_state", inputSchema: { type: "object", properties: { studio_id: id }, required: ["studio_id"] } },
  { name: "execute_luau", inputSchema: { type: "object", properties: { studio_id: id, code: { type: "string" }, datamodel_type: { type: "string", enum: ["Edit", "Client", "Server"] } }, required: ["code", "datamodel_type", "studio_id"] } },
  { name: "start_stop_play", inputSchema: { type: "object", properties: { is_start: { type: "boolean" }, studio_id: id, ...(g.newArgument ? { mode: id } : {}) }, required: ["is_start", "studio_id", ...(g.newArgument ? ["mode"] : [])] } },
  { name: "character_navigation", inputSchema: { type: "object", properties: { datamodel_type: client, instance_path: id, speed_multiplier: { type: "number" }, studio_id: id, x: { type: "number" }, y: { type: "number" }, z: { type: "number" } }, required: ["datamodel_type", "studio_id"] } },
  { name: "user_keyboard_input", inputSchema: { type: "object", properties: { actions: { type: "array" }, datamodel_type: client, studio_id: id }, required: ["actions", "datamodel_type", "studio_id"] } },
  { name: "user_mouse_input", inputSchema: { type: "object", properties: { actions: { type: "array" }, datamodel_type: client, studio_id: id }, required: ["actions", "datamodel_type", "studio_id"] } },
  ...(g.screens ? [{ name: "screen_capture", inputSchema: { type: "object", properties: { studio_id: id }, required: ["studio_id"] } }] : []),
].filter((t) => t.name !== g.without);
const flat = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]);
const far = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

function act(s, name, a) {
  // The creator presses Stop between two looks.
  if (name === "get_studio_state" && g.stopsAfterStates !== undefined && (s.states = (s.states ?? 0) + 1) > g.stopsAfterStates) s.playing = false;
  if (name === "get_studio_state") return `Current Studio Mode: ${s.playing ? "Play" : "Edit"}`;
  if (name === "start_stop_play") {
    if (g.wontStart) return "ok";
    if (a.is_start) Object.assign(s, fresh(), { playing: true, began: Date.now() }); else if (!g.wontStop) s.playing = false;
    return "ok";
  }
  // The Edit datamodel exists before a playtest. "hidden" stands for a Studio that can't be asked.
  if (code(a).startsWith("-- playermind place check")) {
    if (g.identity === "hidden" || a.datamodel_type !== "Edit") throw new Error("Edit datamodel is not available");
    const [place, game] = g.identity ?? (g.published ? ["123456", "99"] : ["0", "0"]);
    if (!LUAU) return JSON.stringify({ v: 1, place, game });
    const dir = mkdtempSync(join(tmpdir(), "fake-place-"));
    try {
      writeFileSync(join(dir, "run.luau"), `${readFileSync(fileURLToPath(new URL("roblox-mock.luau", import.meta.url)), "utf8")}\ngame.PlaceId = ${place}\ngame.GameId = ${game}\nprint((function()\n${a.code}\nend)())\n`);
      return execFileSync(LUAU, [join(dir, "run.luau")], { encoding: "utf8" }).trim();
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
  if (!s.playing) throw new Error("Play mode is not running");
  if (name === "screen_capture") return { type: "image", mimeType: "image/png", data: readFileSync(screen(s).shot).toString("base64") };
  income(s);
  if (name === "execute_luau") {
    if (code(a).startsWith("-- playermind exploit")) fire(s, a.code);
    if (g.deafAfter !== undefined && s.moves >= g.deafAfter) throw new Error("Plugin is busy");
    return LUAU && !a.code.startsWith("-- playermind Senses") ? vm(s, a.datamodel_type, a.code) : JSON.stringify(answer(s, a.datamodel_type, a.code));
  }
  s.moves = (s.moves ?? 0) + 1;
  if (s.respawn) throw new Error("Character is dead");
  if (name === "character_navigation") {
    const to = [a.x, a.y, a.z];
    if (g.stuck) return "Navigation finished";
    if (things(s).some((x) => x.blocked && flat(x.pos, to) < 10)) throw new Error("Path not found");
    const from = s.pos;
    s.pos = to;
    for (const x of things(s)) if (x.kind === "touch" && flat(x.pos, to) < 2 && flat(x.pos, from) >= 2) apply(s, x);
    return "Navigation finished";
  }
  if (g.noInput) throw new Error("Input is not available");
  if (name === "user_keyboard_input") {
    const down = a.actions.find((x) => x.action === "keyDown" || x.action === "keyPress");
    const held = a.actions.filter((x) => x.action === "wait").reduce((n, x) => n + x.wait_time_ms, 0) / 1000;
    const x = things(s).filter((t) => t.kind === "prompt" && !t.off && (t.key ?? "E") === down.key_code && far(t.pos, s.pos) <= (t.range ?? 10)).sort((p, r) => far(p.pos, s.pos) - far(r.pos, s.pos))[0];
    if (x && held >= (x.hold ?? 0)) apply(s, x);
    return "ok";
  }
  const path = a.actions.at(-1).instance_path;
  const button = buttons(s).find((b) => path === `game.Players.${ME}.PlayerGui.${b.names.join(".")}`);
  const click = things(s).find((x) => x.kind === "click" && path === "game." + x.names.slice(0, -1).join(".") && far(x.pos, s.pos) <= (x.range ?? 32));
  if (!button && !click) throw new Error(`Instance not found: ${path}`);
  apply(s, button ?? click);
  return "ok";
}
const code = (a) => a.code ?? "";

// Listing scripts and windows is the job of the shared fake.
const studio = spawn(process.execPath, [fileURLToPath(new URL("../scripts/fake-studio.mjs", import.meta.url)), file, LUAU ?? ""], { stdio: ["pipe", "pipe", "inherit"] });
studio.stdout.pipe(process.stdout);
createInterface({ input: process.stdin }).on("line", (line) => {
  const m = JSON.parse(line);
  const p = m.params ?? {};
  const mine = m.method === "tools/list" || m.method === "tools/call" && p.name !== "list_roblox_studios" && !code(p.arguments).startsWith("-- Read-only");
  if (!mine) return void studio.stdin.write(line + "\n");
  const send = (result) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, result }) + "\n");
  if (m.method === "tools/list") return send({ tools });
  if (world.log) appendFileSync(world.log, JSON.stringify({ name: p.name, ...p.arguments, code: p.arguments.code?.split("\n")[0] }) + "\n");
  const s = load();
  let result;
  try { const r = act(s, p.name, p.arguments); result = { content: [typeof r === "string" ? { type: "text", text: r } : r] }; }
  catch (e) { result = { isError: true, content: [{ type: "text", text: e.message }] }; }
  store(s);
  send(result);
}).on("close", () => studio.stdin.end());
studio.on("exit", () => process.exit(0));
