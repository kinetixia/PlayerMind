// Requests that all go through one shared function or table, instead of one connection per remote.
import { test } from "node:test";
import assert from "node:assert/strict";
import { analyzeProject, type SourceFile } from "../src/analyze/project.js";
import { blockEnd } from "../src/analyze/fileAnalysis.js";
import { codeContracts, runStaticChecks } from "../src/checks/static.js";
import { tokenize } from "../src/luau/lexer.js";
import { sha256 } from "../src/util/hash.js";

const body = `
	local stats = player.leaderstats
	stats.Coins.Value += amount
`;
const give = `function(player, amount)${body}end`;
const SHAPES: Record<string, Record<string, string>> = {
 listenFn: { "src/server/Main.server.luau": `
local Remotes = game.ReplicatedStorage.Remotes
local function listen(name, fn)
	Remotes[name].OnServerEvent:Connect(function(player, ...)
		if not player.Parent then return end
		local ok, err = pcall(fn, player, ...)
		if not ok then warn(err) end
	end)
end
listen("GiveCoins", ${give})
` },
 direct: { "src/server/Main.server.luau": `
local function listen(remote: RemoteEvent, fn: (Player, number) -> ())
	remote.OnServerEvent:Connect(fn)
end
local function onGive(player: Player, amount: number)${body}end
listen(Remotes.GiveCoins, onGive)
` },
 module: { "src/server/Net.luau": `
local Net = {}
local handlers = {}
function Net.on(name, fn)
	assert(not handlers[name])
	handlers[name] = fn
end
Request.OnServerEvent:Connect(function(player, action, ...)
	if typeof(action) ~= "string" then return end
	local h = handlers[action]
	if not h then return end
	h(player, ...)
end)
return Net
`, "src/server/Main.server.luau": `
local Net = require(script.Parent.Net)
local x = if true then 1 else 2
Net.on("GiveCoins", ${give})
` },
 table: { "src/server/Main.server.luau": `
local Actions = {}
Actions.GiveCoins = ${give}
function Actions.Other(player, amount)${body}end
Request.OnServerInvoke = function(player, action, payload)
	local fn = Actions[action]
	return fn and fn(player, payload)
end
` },
 tableModule: { "src/server/Actions.luau": `
return {
	GiveCoins = ${give},
	Deep = { cooldown = 1, run = ${give} },
}
`, "src/server/Main.server.luau": `
local Actions = require(script.Parent.Actions)
local last = {}
Request.OnServerEvent:Connect(function(player, action, ...)
	if os.clock() - (last[player] or 0) < 0.1 then return end
	last[player] = os.clock()
	if Actions[action] then Actions[action](player, ...) end
end)
` },
 loop: { "src/server/Main.server.luau": `
local Handlers = { GiveCoins = ${give} }
for name, fn in pairs(Handlers) do
	Remotes[name].OnServerEvent:Connect(fn)
end
` },
 serviceRef: { "src/server/Net.luau": `
local Net = {}
function Net:Handle(name, callback)
	local remote = self:Get(name)
	remote.OnServerEvent:Connect(function(...) callback(...) end)
end
return Net`, "src/server/Shop.luau": `
local Shop = {}
function Shop.give(player, amount)${body}end
return Shop`, "src/server/Main.server.luau": `
local Net = require(script.Parent.Net)
local Shop = require(script.Parent.Shop)
Net:Handle("GiveCoins", Shop.give)
` },
 hof: { "src/server/Main.server.luau": `
Remotes.GiveCoins.OnServerEvent:Connect(guarded(${give}))
` },
 schema: { "src/server/Main.server.luau": `
local function listen(name, types, fn)
	Remotes[name].OnServerEvent:Connect(function(player, ...)
		local args = {...}
		for i, t in types do if typeof(args[i]) ~= t then return end end
		fn(player, ...)
	end)
end
listen("GiveCoins", {"number"}, ${give})
listen("Buy", {"number"}, function(player, price) player.leaderstats.Coins.Value -= price end)
` },
 selfTable: { "src/server/Net.luau": `
local Net = {}
Net.__index = Net
function Net:Register(name, cb) self._handlers[name] = { callback = cb, calls = 0 } end
function Net:Start()
	self.remote.OnServerEvent:Connect(function(player, name, ...)
		local entry = self._handlers[name]
		if entry then task.spawn(entry.callback, player, ...) end
	end)
end
return Net`, "src/server/Main.server.luau": `
local Net = require(script.Parent.Net)
Net:Register("GiveCoins", ${give})
` },
 walked: { "src/server/Net.luau": `
local Net = {}
function Net.on(name, fn) Remotes[name].OnServerEvent:Connect(fn) end
return Net`, "src/server/Actions.luau": `
local M = {}
function M.GiveCoins(player, amount)${body}end
return M`, "src/server/Main.server.luau": `
local Net = require(script.Parent.Net)
local Actions = require(script.Parent.Actions)
for name, fn in Actions do Net.on(name, fn) end
` },
 chain: { "src/server/Main.server.luau": `
local function give(player, amount)${body}end
Request.OnServerEvent:Connect(function(player, action, data)
	if action == "Give" then give(player, data.amount)
	elseif action == "Take" then print(data) end
end)
` },
 innocent: { "src/server/Main.server.luau": `
local function each(name, fn) for _, p in Players:GetPlayers() do fn(p, 1) end end
each("GiveCoins", ${give})
` },
};
const PROJECT = JSON.stringify({ name: "g", tree: { $className: "DataModel", ServerScriptService: { $path: "src/server" } } });
async function audit(files: Record<string, string>, cache = new Map()) {
  const list = Object.entries({ "default.project.json": PROJECT, ...files }).map(([path, text]): SourceFile => ({ path, text, kind: path.endsWith("json") ? "rojo-project" : "luau", size: text.length, sha256: sha256(text) }));
  const pa = await analyzeProject("/game", list, { cache });
  return { remotes: codeContracts(pa).remotes, findings: runStaticChecks(pa) };
}
const wrote = (r: Awaited<ReturnType<typeof audit>>) => r.findings.filter((f) => f.rule === "integrity/unvalidated-remote-write");

for (const [name, files] of Object.entries(SHAPES).filter(([n]) => !["innocent", "schema", "hof"].includes(n))) test(`shared requests are followed to the real handler: ${name}`, async () => {
  const r = await audit(files);
  assert.deepEqual(r.remotes.unfollowed, []);
  assert.ok(wrote(r).length > 0);
  // The finding points at the handler, not at the shared function.
  const { file, lineStart } = wrote(r)[0]!.provenance.sources[0]!;
  if (name !== "chain") assert.match(files[file]!.split("\n")[lineStart - 1]!, /function.*\(player/);
});

test("a function that never touches a remote adds nothing", async () => {
  const r = await audit(SHAPES.innocent!);
  assert.equal(r.remotes.handlers, 0);
  assert.deepEqual(wrote(r), []);
});

test("checks inside the shared function count for every request behind it", async () => {
  const typed = await audit(SHAPES.schema!);
  assert.equal(typed.remotes.followed, 2);
  assert.deepEqual(wrote(typed), []);
  // A type check doesn't make a price from the client honest.
  assert.ok(typed.findings.some((f) => f.rule === "integrity/client-decides-trusted-value" && f.title.includes("Buy")));
  // The dispatcher in this one has a time limit for each player.
  assert.ok(!(await audit(SHAPES.tableModule!)).findings.some((f) => f.rule === "integrity/reward-remote-no-cooldown"));
  // Connect(guarded(function ... end)): what guarded does is not known, so nothing is claimed about it.
  const wrapped = await audit(SHAPES.hof!);
  assert.equal(wrapped.remotes.followed, 1);
  assert.deepEqual(wrote(wrapped), []);
});

test("a request whose handler can't be found stays on the list of what was not checked", async () => {
  const r = await audit({ "src/server/Main.server.luau": SHAPES.direct!["src/server/Main.server.luau"] + "listen(Remotes.Trade, makeHandler())\n" });
  assert.equal(r.remotes.handlers, 2);
  assert.match(r.remotes.unfollowed.join(), /^Trade \(src\/server\/Main\.server\.luau:\d+\)$/);
});

test("results from the cache are joined again without doubling", async () => {
  const cache = new Map(), files = SHAPES.module!;
  const first = await audit(files, cache);
  const again = await audit(files, new Map(JSON.parse(JSON.stringify([...cache]))));
  assert.deepEqual(again.remotes, first.remotes);
  assert.deepEqual(again.findings.map((f) => f.id), first.findings.map((f) => f.id));
  // Without the registration the handler has to disappear as well.
  const gone = await audit({ ...files, "src/server/Main.server.luau": "print(1)" }, cache);
  assert.equal(gone.remotes.followed, 0);
});

test("an if used as a value doesn't move the end of a function", () => {
  for (const body of ["local x = if a then b else c", "return if a then b elseif c then d else e", "local x = if a then if b then 1 else 2 else 3", "if a then f() else if b then g() end end", "f(if a then 1 else 2) while a do repeat until b end"]) {
    const toks = tokenize(`function f() ${body} end last()`);
    assert.equal(toks[blockEnd(toks, 0) + 1]?.value, "last", body);
  }
});
