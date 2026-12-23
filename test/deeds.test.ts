// What every action does: the experiments behind it, the contradictions they show, the comparison
// around an edit and the creator's own rules. Every mistake comes with the same code done right.
import { test } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { tmpdir } from "node:os";
import { afterEdit, beforeEdit } from "../src/autopilot/hook.js";
import { opInit } from "../src/ops.js";
import { opRehearse, opRules } from "../src/rehearse.js";
import { checkRule, checkRules } from "../src/rules.js";
import { acts, behaviour, growth, prices, shifts, times } from "../src/sim/deeds.js";
import { judge, type ProblemKind } from "../src/sim/judge.js";
import { looseWorld } from "../src/sim/place.js";
import { runWorld, type Phase, type Raw } from "../src/sim/run.js";
import { write } from "./helpers.js";

/** A shop with one remote. The server keeps the money in a table and shows it on the leaderboard. */
const shop = (actions: string, buttons: string, data = "") => looseWorld([
  { path: "ServerScriptService.Shop", side: "server", text: `
local Players = game:GetService("Players")
local Remote = Instance.new("RemoteEvent")
Remote.Name = "Act"
Remote.Parent = game:GetService("ReplicatedStorage")
local data = {}
local function show(player)
	player.leaderstats.Coins.Value = data[player].Coins
end
Players.PlayerAdded:Connect(function(player)
	local stats = Instance.new("Folder")
	stats.Name = "leaderstats"
	local coins = Instance.new("IntValue")
	coins.Name = "Coins"
	coins.Parent = stats
	stats.Parent = player
	data[player] = { Coins = 100, ${data} }
	show(player)
end)
Players.PlayerRemoving:Connect(function(player)
	data[player] = nil
end)
local Actions = {}
${actions}
Remote.OnServerEvent:Connect(function(player, name)
	if data[player] and type(name) == "string" and Actions[name] then
		Actions[name](player, data[player])
		show(player)
	end
end)` },
  { path: "StarterPlayer.StarterPlayerScripts.Ui", side: "client", text: `
local Remote = game:GetService("ReplicatedStorage"):WaitForChild("Act")
local gui = Instance.new("ScreenGui")
gui.Parent = game:GetService("Players").LocalPlayer:WaitForChild("PlayerGui")
local function button(name, text)
	local b = Instance.new("TextButton")
	b.Name, b.Text, b.Size = name, text, UDim2.fromOffset(200, 44)
	b.Parent = gui
	b.Activated:Connect(function() Remote:FireServer(name) end)
end
${buttons}` },
]);
const PHASES: Phase[] = ["play", "deeds"];
const NEW = new Set<ProblemKind>(["wrong-way", "price-differs", "exact-price", "unpaid", "never-taken", "amount-differs", "time-differs", "never-ends", "opposite", "level-ignored", "too-early", "over-limit", "still-used", "one-way", "not-yours", "other-name", "not-owned", "sell-profit", "still-reserved", "away-unlimited", "below-zero", "used-up", "claims-again", "shared-data", "not-kept", "over-full", "grows", "not-shown"]);
const run = async (w: ReturnType<typeof shop>, phases: Phase[] | "all" = PHASES) => { const raw = await runWorld(w, { ...(phases === "all" ? {} : { phases }), seconds: 40 }); assert.equal(raw.broken, undefined); assert.equal(raw.timeout, undefined); return raw; };
const kinds = (raw: Raw, w: ReturnType<typeof shop>, more?: ProblemKind) => judge(raw, w).filter((p) => NEW.has(p.kind) || p.kind === more).map((p) => p.kind).sort();
const buy = (cost: number, then: string, check = "<") => `function Actions.Buy(player, d)\n\tif d.Coins ${check} ${cost} then return end\n\td.Coins -= ${cost}\n\t${then}\nend\n`;
const speed = (body: string) => buy(40, `local h = player.Character.Humanoid\n\t${body}`);

const pairs: [ProblemKind, string, [string, string, string?], [string, string, string?]][] = [
  ["wrong-way", "only the poor can buy", [buy(50, "d.Hat = true", ">"), `button("Buy", "Hat: 50 coins")`, "Hat = false"], [buy(50, "d.Hat = true"), `button("Buy", "Hat: 50 coins")`, "Hat = false"]],
  ["exact-price", "exactly enough is refused", [buy(50, "d.Hats += 1", "<="), `button("Buy", "Hat: 50 coins")`, "Hats = 0"], [buy(50, "d.Hats += 1"), `button("Buy", "Hat: 50 coins")`, "Hats = 0"]],
  ["price-differs", "the button shows another price", [buy(1500, "d.Hats += 1"), `button("Buy", "Hat: 1,250 coins")`, "Hats = 0"], [buy(1250, "d.Hats += 1"), `button("Buy", "Hat: 1.25K coins")`, "Hats = 0"]],
  ["never-taken", "the price is only checked", ["function Actions.Buy(player, d)\n\tif d.Coins < 80 then return end\n\td.Hats += 1\nend", `button("Buy", "Hat for $80")`, "Hats = 0"], [buy(80, "d.Hats += 1"), `button("Buy", "Hat for $80")`, "Hats = 0"]],
  ["amount-differs", "the upgrade adds less than it says", [buy(20, "d.Power += 3"), `button("Buy", "+5 power for 20 coins")`, "Power = 1"], [buy(20, "d.Power += 5"), `button("Buy", "+5 power for 20 coins")`, "Power = 1"]],
  ["time-differs", "the potion is over too early", [speed("h.WalkSpeed = 24\n\ttask.delay(10, function() h.WalkSpeed = 16 end)"), `button("Buy", "Fast for 30 seconds, 40 coins")`], [speed("h.WalkSpeed = 24\n\ttask.delay(30, function() h.WalkSpeed = 16 end)"), `button("Buy", "Fast for 30 seconds, 40 coins")`]],
  ["never-ends", "the potion never wears off", [speed("h.WalkSpeed = 24\n\ttask.delay(30, function() h.WalkSpeed = 24 end)"), `button("Buy", "Fast for 30 seconds, 40 coins")`], [speed("h.WalkSpeed = 24\n\ttask.delay(30, function() h.WalkSpeed = 16 end)"), `button("Buy", "Fast for 30 seconds, 40 coins")`]],
  ["never-ends", "two potions in a row last forever", [speed("local before = h.WalkSpeed\n\th.WalkSpeed = 24\n\ttask.delay(20, function() h.WalkSpeed = before end)"), `button("Buy", "Fast for 20 s, 40 coins")`], [speed("d.Potions += 1\n\th.WalkSpeed = 24\n\ttask.delay(20, function() d.Potions -= 1 if d.Potions == 0 then h.WalkSpeed = 16 end end)"), `button("Buy", "Fast for 20 s, 40 coins")`, "Potions = 0"]],
  ["opposite", "healing hurts", ["function Actions.Heal(player, d)\n\tif d.Kits < 1 then return end\n\td.Kits -= 1\n\tplayer.Character.Humanoid.Health = 50\nend", `button("Heal", "Heal 50")`, "Kits = 3"], ["function Actions.Heal(player, d)\n\tif d.Kits < 1 then return end\n\td.Kits -= 1\n\tlocal h = player.Character.Humanoid\n\th.Health = math.min(h.Health + 50, h.MaxHealth)\nend", `button("Heal", "Heal 50")`, "Kits = 3"]],
  ["too-early", "the goal is lower than the text", ["function Actions.Mine(player, d)\n\td.Stones += 1\nend\nfunction Actions.Quest(player, d)\n\tif d.Done or d.Stones < 7 then return end\n\td.Done = true\n\td.Coins += 40\nend", `button("Mine", "Mine")\nbutton("Quest", "Mine 9 stones")`, "Stones = 0, Done = false"], ["function Actions.Mine(player, d)\n\td.Stones += 1\nend\nfunction Actions.Quest(player, d)\n\tif d.Done or d.Stones < 9 then return end\n\td.Done = true\n\td.Coins += 40\nend", `button("Mine", "Mine")\nbutton("Quest", "Mine 9 stones")`, "Stones = 0, Done = false"]],
  ["over-limit", "the bag holds one too many", ["function Actions.Pick(player, d)\n\tif #d.Bag > d.BagSize then return end\n\ttable.insert(d.Bag, \"Apple\")\nend", `button("Pick", "Pick")`, "Bag = {}, BagSize = 6"], ["function Actions.Pick(player, d)\n\tif #d.Bag >= d.BagSize then return end\n\ttable.insert(d.Bag, \"Apple\")\nend", `button("Pick", "Pick")`, "Bag = {}, BagSize = 6"]],
  ["one-way", "one switch never goes back", ["function Actions.Music(player, d)\n\td.Music = false\nend\nfunction Actions.Trails(player, d)\n\td.Trails = not d.Trails\nend", `button("Music", "Music")\nbutton("Trails", "Trails")`, "Music = true, Trails = true"], ["function Actions.Music(player, d)\n\td.Music = not d.Music\nend\nfunction Actions.Trails(player, d)\n\td.Trails = not d.Trails\nend", `button("Music", "Music")\nbutton("Trails", "Trails")`, "Music = true, Trails = true"]],
  ["other-name", "the purchase lands under another name", [buy(10, "d.Arows = (d.Arows or 0) + 5"), `button("Buy", "5 arrows, 10 coins")`, "Arrows = 0"], [buy(10, "d.Arrows += 5"), `button("Buy", "5 arrows, 10 coins")`, "Arrows = 0"]],
  ["not-owned", "used without buying it", [buy(30, "d.Owned.Sword = true") + "function Actions.Use(player, d)\n\td.Weapon = \"Sword\"\nend", `button("Buy", "Sword, 30 coins")\nbutton("Use", "Use sword")`, "Owned = { Stick = true }, Weapon = \"Stick\""], [buy(30, "d.Owned.Sword = true") + "function Actions.Use(player, d)\n\tif d.Owned.Sword then d.Weapon = \"Sword\" end\nend", `button("Buy", "Sword, 30 coins")\nbutton("Use", "Use sword")`, "Owned = { Stick = true }, Weapon = \"Stick\""]],
  ["sell-profit", "selling pays more than buying", [buy(30, "d.Eggs += 1") + "function Actions.Sell(player, d)\n\tif d.Eggs < 1 then return end\n\td.Eggs -= 1\n\td.Coins += 45\nend", `button("Buy", "Egg, 30 coins")\nbutton("Sell", "Sell egg")`, "Eggs = 0"], [buy(30, "d.Eggs += 1") + "function Actions.Sell(player, d)\n\tif d.Eggs < 1 then return end\n\td.Eggs -= 1\n\td.Coins += 15\nend", `button("Buy", "Egg, 30 coins")\nbutton("Sell", "Sell egg")`, "Eggs = 0"]],
  ["still-used", "sold and still in the hand", [buy(30, "d.Owned.Sword = true") + "function Actions.Use(player, d)\n\tif d.Owned.Sword then d.Weapon = \"Sword\" end\nend\nfunction Actions.Sell(player, d)\n\tif not d.Owned.Sword then return end\n\td.Owned.Sword = nil\n\td.Coins += 10\nend", `button("Buy", "Sword, 30 coins")\nbutton("Use", "Use sword")\nbutton("Sell", "Sell sword")`, "Owned = { Stick = true }, Weapon = \"Stick\""], [buy(30, "d.Owned.Sword = true") + "function Actions.Use(player, d)\n\tif d.Owned.Sword then d.Weapon = \"Sword\" end\nend\nfunction Actions.Sell(player, d)\n\tif not d.Owned.Sword then return end\n\td.Owned.Sword = nil\n\tif d.Weapon == \"Sword\" then d.Weapon = \"Stick\" end\n\td.Coins += 10\nend", `button("Buy", "Sword, 30 coins")\nbutton("Use", "Use sword")\nbutton("Sell", "Sell sword")`, "Owned = { Stick = true }, Weapon = \"Stick\""]],
  ["wrong-way", "a high level is refused", ["function Actions.Buy(player, d)\n\tif d.Level > 5 or d.Coins < 60 then return end\n\td.Coins -= 60\n\td.Hats += 1\nend", `button("Buy", "Hat, 60 coins, level 5")`, "Hats = 0, Level = 1"], ["function Actions.Buy(player, d)\n\tif d.Level < 5 or d.Coins < 60 then return end\n\td.Coins -= 60\n\td.Hats += 1\nend", `button("Buy", "Hat, 60 coins, level 5")`, "Hats = 0, Level = 1"]],
  // Situations a newcomer isn't in: a full bag, a high level, something in the hand.
  ["used-up", "a full bag eats the material", [`function Actions.Make(player, d)\n\tif (d.Items.Wood or 0) < 3 then return end\n\td.Items.Wood -= 3\n\tlocal n = 0\n\tfor _, x in d.Items do n += x end\n\tif n < 20 then d.Items.Plank = (d.Items.Plank or 0) + 1 end\nend`, `button("Make", "Plank (3 wood)")`, "Items = { Wood = 0 }"], [`function Actions.Make(player, d)\n\tlocal n = 0\n\tfor _, x in d.Items do n += x end\n\tif (d.Items.Wood or 0) < 3 or n > 22 then return end\n\td.Items.Wood -= 3\n\td.Items.Plank = (d.Items.Plank or 0) + 1\nend`, `button("Make", "Plank (3 wood)")`, "Items = { Wood = 0 }"]],
  ["price-differs", "the recipe takes more than it says", [`function Actions.Make(player, d)\n\tif d.Items.Wood < 4 then return end\n\td.Items.Wood -= 4\n\td.Items.Plank += 1\nend`, `button("Make", "Plank (3 wood)")`, "Items = { Wood = 0, Plank = 0 }"], [`function Actions.Make(player, d)\n\tif d.Items.Wood < 3 then return end\n\td.Items.Wood -= 3\n\td.Items.Plank += 1\nend`, `button("Make", "Plank (3 wood)")`, "Items = { Wood = 0, Plank = 0 }"]],
  ["price-differs", "a price behind a level", ["function Actions.Buy(player, d)\n\tif d.Level < 5 or d.Coins < 75 then return end\n\td.Coins -= 75\n\td.Hats += 1\nend", `button("Buy", "Hat, 60 coins")`, "Hats = 0, Level = 1"], ["function Actions.Buy(player, d)\n\tif d.Level < 5 or d.Coins < 60 then return end\n\td.Coins -= 60\n\td.Hats += 1\nend", `button("Buy", "Hat, 60 coins")`, "Hats = 0, Level = 1"]],
  ["price-differs", "the second one costs more than the button says", ["function Actions.Buy(player, d)\n\tlocal price = 50 * (d.Hats + 1)\n\tif d.Coins < price then return end\n\td.Coins -= price\n\td.Hats += 1\nend", `button("Buy", "Hat: 50 coins")`, "Hats = 0"], [buy(50, "d.Hats += 1"), `button("Buy", "Hat: 50 coins")`, "Hats = 0"]],
  ["claims-again", "the prize can be taken again", ["function Actions.Mine(player, d)\n\td.Stones += 1\nend\nfunction Actions.Quest(player, d)\n\tif d.Stones < 9 then return end\n\td.Stars += 1\nend", `button("Mine", "Mine")\nbutton("Quest", "Star for 9 stones")`, "Stones = 0, Stars = 0"], ["function Actions.Mine(player, d)\n\td.Stones += 1\nend\nfunction Actions.Quest(player, d)\n\tif d.Stones < 9 then return end\n\td.Stones -= 9\n\td.Stars += 1\nend", `button("Mine", "Mine")\nbutton("Quest", "Star for 9 stones")`, "Stones = 0, Stars = 0"]],
  ["paid-again", "the second upgrade gives nothing", [buy(30, "d.Space = 40"), `button("Buy", "Bigger bag, 30 coins")`, "Space = 20"], [buy(30, "d.Space += 20"), `button("Buy", "Bigger bag, 30 coins")`, "Space = 20"]],
  ["paid-again", "a second boost adds no time", [buy(30, "d.BoostUntil = os.time() + 60"), `button("Buy", "Boost for 60 seconds, 30 coins")`, "BoostUntil = 0"], [buy(30, "d.BoostUntil = math.max(d.BoostUntil, os.time()) + 60"), `button("Buy", "Boost for 60 seconds, 30 coins")`, "BoostUntil = 0"]],
  ["not-owned", "used by name, and it isn't in the list", [`local NAMES = { "Cat", "Dog", "Owl" }\nfunction Actions.Egg(player, d)\n\tif d.Coins < 20 then return end\n\td.Coins -= 20\n\td.Pet = NAMES[math.random(2)]\n\ttable.insert(d.Pets, d.Pet)\nend\nfunction Actions.Use(player, d)\n\td.Pet = "Owl"\nend`, `button("Egg", "Egg, 20 coins")\nbutton("Use", "Use owl")`, "Pet = \"\", Pets = {}"], [`local NAMES = { "Cat", "Dog", "Owl" }\nfunction Actions.Egg(player, d)\n\tif d.Coins < 20 then return end\n\td.Coins -= 20\n\td.Pet = NAMES[math.random(2)]\n\ttable.insert(d.Pets, d.Pet)\nend\nfunction Actions.Use(player, d)\n\tif table.find(d.Pets, "Owl") then d.Pet = "Owl" end\nend`, `button("Egg", "Egg, 20 coins")\nbutton("Use", "Use owl")`, "Pet = \"\", Pets = {}"]],
  ["sell-profit", "one is taken and all are paid", ["function Actions.Pick(player, d)\n\td.Fish += 1\nend\nfunction Actions.Sell(player, d)\n\tif d.Fish < 1 then return end\n\td.Coins += 5 * d.Fish\n\td.Fish -= 1\nend", `button("Pick", "Pick")\nbutton("Sell", "Sell one fish")`, "Fish = 0"], ["function Actions.Pick(player, d)\n\td.Fish += 1\nend\nfunction Actions.Sell(player, d)\n\tif d.Fish < 1 then return end\n\td.Coins += 5\n\td.Fish -= 1\nend", `button("Pick", "Pick")\nbutton("Sell", "Sell one fish")`, "Fish = 0"]],
  ["amount-differs", "a promised multiplier that nobody uses", ["function Actions.Chop(player, d)\n\td.Wood += 2\nend\n" + buy(60, "d.Axe = true"), `button("Chop", "Chop")\nbutton("Buy", "Axe: double wood, 60 coins")`, "Wood = 0, Axe = false"], ["function Actions.Chop(player, d)\n\td.Wood += if d.Axe then 4 else 2\nend\nfunction Actions.Buy(player, d)\n\tif d.Axe or d.Coins < 60 then return end\n\td.Coins -= 60\n\td.Axe = true\nend", `button("Chop", "Chop")\nbutton("Buy", "Axe: double wood, 60 coins")`, "Wood = 0, Axe = false"]],
  ["other-name", "one switch turns the other one", ["function Actions.Shake(player, d)\n\td.Set.Sound = not d.Set.Sound\nend", `button("Shake", "Shake")`, "Set = { Sound = true, Shake = true }"], ["function Actions.Shake(player, d)\n\td.Set.Shake = not d.Set.Shake\nend", `button("Shake", "Shake")`, "Set = { Sound = true, Shake = true }"]],
];
for (const [kind, name, wrong, right] of pairs) test(`found by trying: ${name}`, { concurrency: 2 }, async () => {
  const bad = shop(...wrong), good = shop(...right), [a, b] = await Promise.all([run(bad), run(good)]);
  assert.ok(kinds(a, bad, kind).includes(kind), `${kind} is missing in ${kinds(a, bad, kind).join(", ")}`);
  assert.deepEqual(kinds(b, good, kind), []);
  const p = judge(a, bad).find((x) => x.kind === kind)!;
  assert.equal(p.at?.script, "ServerScriptService.Shop");
});

test("prizes by chance, free gifts and prices that grow are no contradictions", async () => {
  const w = shop(`local cost = {}
function Actions.Spin(player, d)
	if d.Coins < 20 then return end
	d.Coins += math.random(1, 100) - 20
end
function Actions.Up(player, d)
	local price = 10 * 2 ^ d.Up
	if d.Coins < price then return end
	d.Coins -= price
	d.Up += 1
end
function Actions.Help(player, d)
	if d.Coins > 10 then return end
	d.Coins += 50
end`, `button("Spin", "Spin for 20 coins")
button("Up", "Upgrade")
button("Help", "Broke? Get 50 coins")`, "Up = 0");
  assert.deepEqual(kinds(await run(w), w), []);
});

test("places of a tycoon: used by strangers and kept by those who left", async () => {
  const plots = (own: string, leave: string) => looseWorld([{ path: "ServerScriptService.Plots", side: "server", text: `
local Players = game:GetService("Players")
local cash = {}
for i = 1, 4 do
	local plot = Instance.new("Model")
	plot.Name = "Plot" .. i
	local pad = Instance.new("Part")
	pad.Name = "Pad"
	pad.Anchored = true
	pad.Position = Vector3.new(i * 40, 1, 0)
	pad.Parent = plot
	plot.Parent = workspace
	pad.Touched:Connect(function(hit)
		local player = Players:GetPlayerFromCharacter(hit.Parent)
		if not player or not cash[player] or cash[player].Walls ${own} then return end
		if cash[player].Cash < 60 then return end
		cash[player].Cash -= 60
		cash[player].Walls = true
	end)
end
Players.PlayerAdded:Connect(function(player)
	cash[player] = { Cash = 100, Walls = false }
	for _, plot in workspace:GetChildren() do
		if plot:IsA("Model") and plot:FindFirstChild("Pad") and not plot:GetAttribute("Owner") then
			plot:SetAttribute("Owner", player.UserId)
			break
		end
	end
end)
Players.PlayerRemoving:Connect(function(player)
	cash[player] = nil
	${leave}
end)` }]);
  const bad = plots("", ""), good = plots(`or plot:GetAttribute("Owner") ~= player.UserId`, `for _, plot in workspace:GetChildren() do
		if plot:GetAttribute("Owner") == player.UserId then plot:SetAttribute("Owner", nil) end
	end`);
  const phases: Phase[] = ["play", "second", "deeds"], [a, b] = await Promise.all([run(bad, phases), run(good, phases)]);
  assert.deepEqual(kinds(a, bad), ["not-yours", "still-reserved"]);
  assert.deepEqual(kinds(b, good), []);
});

test("newcomers with one table, and what was bought is gone at the next visit", async () => {
  const game = (start: string, saved: string) => looseWorld([{ path: "ServerScriptService.Save", side: "server", text: `
local store = game:GetService("DataStoreService"):GetDataStore("Goods")
local START = { Rope = 1 }
local data = {}
local remote = Instance.new("RemoteEvent")
remote.Name = "Buy"
remote.Parent = game:GetService("ReplicatedStorage")
game.Players.PlayerAdded:Connect(function(player)
	local saved = store:GetAsync(player.UserId) or {}
	data[player] = { Gems = saved.Gems or 90, Goods = saved.Goods or ${start}, Doors = saved.Doors or {} }
end)
remote.OnServerEvent:Connect(function(player, what)
	local d = data[player]
	if not d or d.Gems < 40 then return end
	if what == "Rope" then
		d.Gems -= 40
		d.Goods.Rope += 1
	elseif what == "Door" and not d.Doors.Red then
		d.Gems -= 40
		d.Doors.Red = true
	end
end)
game.Players.PlayerRemoving:Connect(function(player)
	local d = data[player]
	store:SetAsync(player.UserId, { Gems = d.Gems, Goods = d.Goods${saved} })
	data[player] = nil
end)` }, { path: "StarterPlayer.StarterPlayerScripts.Ui", side: "client", text: `
local gui = Instance.new("ScreenGui")
gui.Parent = game:GetService("Players").LocalPlayer:WaitForChild("PlayerGui")
for _, what in { "Rope", "Door" } do
	local b = Instance.new("TextButton")
	b.Name, b.Text, b.Size = what, what .. ", 40 gems", UDim2.fromOffset(200, 44)
	b.Parent = gui
	b.Activated:Connect(function() game.ReplicatedStorage.Buy:FireServer(what) end)
end` }]);
  const phases: Phase[] = ["play", "second", "deeds"], bad = game("START", ""), good = game("table.clone(START)", ", Doors = d.Doors");
  const [a, b] = await Promise.all([run(bad, phases), run(good, phases)]);
  assert.deepEqual(kinds(a, bad), ["not-kept", "shared-data"]);
  assert.deepEqual(kinds(b, good), []);
});

test("a world that fills up, and one that clears up after itself", async () => {
  const w = (end: string) => looseWorld([{ path: "ServerScriptService.Rain", side: "server", text: `
while task.wait(3) do
	local drop = Instance.new("Part")
	drop.Name = "Drop"
	drop.Anchored = true
	drop.Parent = workspace
	${end}
end` }]);
  const phases = "all", bad = w(""), good = w("task.delay(100, function() drop:Destroy() end)");
  assert.deepEqual(kinds(await run(bad, phases), bad), ["grows"]);
  assert.deepEqual(kinds(await run(good, phases), good), []);
});

test("a timer on the screen says nothing about a purchase, and a condition is no price", async () => {
  const w = shop(buy(50, "d.Hats += 1") + "function Actions.Go(player, d)\n\tif d.Coins < 60 then return end\n\td.Zone = \"Desert\"\nend", `button("Buy", "Hat: 50 coins")
button("Go", "Desert (60 coins)")
local clock = Instance.new("TextLabel")
clock.Name, clock.Size = "Clock", UDim2.fromOffset(200, 30)
clock.Parent = gui
task.spawn(function()
	for i = 9000, 0, -1 do
		clock.Text = i .. " s left"
		task.wait(1)
	end
end)`, "Hats = 0, Zone = \"Meadow\"");
  assert.deepEqual(kinds(await run(w), w), []);
});

test("time away pays without a limit, or up to one", async () => {
  const idle = (gain: string) => looseWorld([{ path: "ServerScriptService.Idle", side: "server", text: `
local store = game:GetService("DataStoreService"):GetDataStore("Idle")
local data = {}
game.Players.PlayerAdded:Connect(function(player)
	local d = store:GetAsync(player.UserId) or { Coins = 5, Seen = os.time() }
	local away = os.time() - d.Seen
	d.Coins += ${gain}
	data[player] = d
	player:SetAttribute("Coins", d.Coins)
end)
game.Players.PlayerRemoving:Connect(function(player)
	data[player].Seen = os.time()
	store:SetAsync(player.UserId, data[player])
end)` }]);
  const phases: Phase[] = ["away"], bad = idle("away // 60"), good = idle("math.min(away, 8 * 3600) // 60");
  assert.deepEqual(kinds(await run(bad, phases), bad), ["away-unlimited"]);
  assert.deepEqual(kinds(await run(good, phases), good), []);
});

test("the experiments leave the game as it was, and two runs say the same", async () => {
  const w = shop(buy(50, "d.Hats += 1") + speed("h.WalkSpeed = 24").replace("Actions.Buy", "Actions.Run"), `button("Buy", "Hat: 50 coins")\nbutton("Run", "Run faster, 40 coins")`, "Hats = 0");
  const [a, b] = await Promise.all([run(w), run(w)]);
  assert.deepEqual(acts(a), acts(b));
  assert.equal(a.deeds!.length, 2);
  assert.match(behaviour(a.deeds![0]!).join("; "), /Coins −50, .*Hats \+1; works with exactly its price and not with less/);
  assert.equal(a.errors.length, 0);
});

test("prices and times in texts", () => {
  assert.deepEqual(prices("Gold rod - 1,200 coins").map((p) => p.n), [1200]);
  assert.deepEqual(prices("$2.5K").map((p) => p.n), [2500]);
  assert.deepEqual(prices("Sword for 90").map((p) => p.n), [90]);
  assert.deepEqual(prices("Boost for 30 seconds").map((p) => p.n), []);
  assert.deepEqual(prices("R$ 99"), []);
  assert.deepEqual(prices("99 Robux"), []);
  assert.deepEqual(prices("Level 5"), []);
  assert.deepEqual(times("x2 for 5 min"), [300]);
  assert.deepEqual(times("Come back in 24 hours"), [86400]);
  assert.deepEqual(times("5 swords"), []);
});

test("growth needs a quiet control and never blames players for what grew by itself", () => {
  const c = (players: number, steps: number) => ({ players, seconds: 1, traffic: {}, cost: { "S:1": { steps, runs: 30, side: "server", kind: "event Heartbeat" } } });
  assert.ok(growth([c(2, 400), c(6, 3600), c(2, 400)])[0]!.power > 1.9);
  assert.ok(Math.abs(growth([c(2, 400), c(6, 1200), c(2, 400)])[0]!.power - 1) < 0.01);
  assert.deepEqual(growth([c(2, 400), c(6, 3600), c(2, 3000)]), []);
  assert.deepEqual(growth(undefined), []);
});

/** Found in the wrong version, silent in the right one. */
const both = (name: string, kind: ProblemKind, title: RegExp, wrong: [string, string, string?], right: [string, string, string?]) => test(`${kind}: ${name}`, async () => {
  const [bad, good] = [shop(...wrong), shop(...right)];
  const [a, b] = await Promise.all([run(bad), run(good)]);
  assert.match(judge(a, bad).filter((p) => p.kind === kind).map((p) => p.title).join("\n"), title);
  assert.deepEqual(kinds(b, good), []);
});
const mine = (body: string) => `function Actions.Dig(player, d)\n\td.bag.Coal = (d.bag.Coal or 0) + 1\nend\n${body}`;
const DIG = `button("Dig", "Dig")\n`;
both("a sale leaves the goods where they are", "sell-profit", /takes nothing away/,
  [mine("function Actions.Sell(player, d)\n\td.Coins += (d.bag.Coal or 0) * 3\nend"), DIG + `button("Sell", "Sell all")`, "bag = {}"],
  [mine("function Actions.Sell(player, d)\n\td.Coins += (d.bag.Coal or 0) * 3\n\td.bag.Coal = nil\nend"), DIG + `button("Sell", "Sell all")`, "bag = {}"]);
const bronze = (takes: string) => mine(`function Actions.Bronze(player, d)\n\tif (d.bag.Copper or 0) < 3 or (d.bag.Coal or 0) < 1 then return end\n\td.bag.Copper -= 3\n\t${takes}\n\td.bag.Bronze = (d.bag.Bronze or 0) + 1\nend`);
both("a recipe takes one material and leaves the other", "never-taken", /asks for 1 coal/,
  [bronze(""), DIG + `button("Bronze", "Bronze (3 copper, 1 coal)")`, "bag = {}"], [bronze("d.bag.Coal -= 1"), DIG + `button("Bronze", "Bronze (3 copper, 1 coal)")`, "bag = {}"]);
both("a fight takes less energy than it says", "price-differs", /says 5 energy and takes 4/i,
  ["function Actions.Fight(player, d)\n\tif d.energy < 5 then return end\n\td.energy -= 4\n\td.wins += 1\nend", `button("Fight", "Fight (5 energy)")`, "energy = 20, wins = 0"],
  ["function Actions.Fight(player, d)\n\tif d.energy < 5 then return end\n\td.energy -= 5\n\td.wins += 1\nend", `button("Fight", "Fight (5 energy)")`, "energy = 20, wins = 0"]);
both("the bag grows by more than the button says", "amount-differs", /says \+10 and adds 15/,
  [buy(20, "d.bagSize += 15"), `button("Buy", "Bag +10: 20 coins")`, "bagSize = 20"], [buy(20, "d.bagSize += 10"), `button("Buy", "Bag +10: 20 coins")`, "bagSize = 20"]);
both("a drink goes over the named maximum", "over-limit", /above MAX_ENERGY/,
  ["local MAX_ENERGY = 20\n" + buy(5, "d.energy += 10"), `button("Buy", "Drink: 5 coins")`, "energy = 5"], ["local MAX_ENERGY = 20\n" + buy(5, "d.energy = math.min(MAX_ENERGY, d.energy + 10)", "< 5 or d.energy >= MAX_ENERGY or d.Coins <"), `button("Buy", "Drink: 5 coins")`, "energy = 5"]);

both("a sack holds less than it says", "amount-differs", /says 10 feed and gives 5/, [buy(25, "d.feed += 5"), `button("Buy", "10 feed: 25 coins")`, "feed = 3"], [buy(25, "d.feed += 10"), `button("Buy", "10 feed: 25 coins")`, "feed = 3"]);
both("a taunt that is never used up", "never-taken", /uses 1 taunt and takes none/, ["function Actions.Go(player, d)\n\tif d.taunts < 1 then return end\n\td.laughs += 1\nend", `button("Go", "Taunt (uses 1 taunt)")`, "taunts = 3, laughs = 0"], ["function Actions.Go(player, d)\n\tif d.taunts < 1 then return end\n\td.taunts -= 1\n\td.laughs += 1\nend", `button("Go", "Taunt (uses 1 taunt)")`, "taunts = 3, laughs = 0"]);
test("up to 100 is no promise of 100", async () => {
  const w = shop("function Actions.Gift(player, d)\n\td.Coins += 20\nend", `button("Gift", "Gift (up to 100 coins)")`);
  assert.ok(!kinds(await run(w), w).includes("price-differs"));
});

test("two reports about different numbers stand side by side", async () => {
  const w = shop(buy(20, "d.fuel = 10").replace("if d.Coins < 20 then return end\n\t", "if d.fuel >= 10 then return end\n\t") + "function Actions.Up(player, d)\n\td.depth -= 10\nend", `button("Buy", "Fuel: 20 coins")\nbutton("Up", "Go up")`, "fuel = 3, depth = 0");
  const told = kinds(await run(w), w);
  assert.ok(told.includes("unpaid") && told.includes("below-zero"), told.join());
});

test("labels with the same name are all read", async () => {
  const w = shop("function Actions.Go(player, d)\n\tplayer:SetAttribute(\"Steps\", (player:GetAttribute(\"Steps\") or 0) + 1)\nend", `button("Go", "Go")
local player = game:GetService("Players").LocalPlayer
local labels = {}
for i = 1, 3 do
	local l = Instance.new("TextLabel")
	l.Size, l.Text, l.Parent = UDim2.fromOffset(90, 20), "-", gui
	labels[i] = l
end
player:GetAttributeChangedSignal("Steps"):Connect(function() labels[1].Text = "Steps " .. player:GetAttribute("Steps") end)`);
  assert.match(JSON.stringify((await run(w)).deeds!.map((d) => d.says)), /Steps 1/);
});

test("a unit that was put back into a list still has its part", async () => {
  const w = shop(buy(50, `local part = Instance.new("Part")\n\tpart.Parent = workspace\n\ttable.insert(d.units, { part = part, paid = 50 })`) + "function Actions.Sell(player, d)\n\tlocal unit = d.units[1]\n\tif not unit then return end\n\td.Coins += unit.paid * 0.6\n\tunit.part:Destroy()\n\ttable.remove(d.units, 1)\nend", `button("Buy", "Unit: 50 coins")\nbutton("Sell", "Sell the first unit")`, "units = {}");
  const raw = await run(w, "all");
  assert.deepEqual(judge(raw, w).filter((p) => ["spam", "sell-profit", "error"].includes(p.kind)).map((p) => p.title), []);
});

test("a course: stages can be skipped, and the button goes past the last one", async () => {
  const course = (next: string, last: string) => {
    const w = shop(`for i = 1, 5 do
	local pad = Instance.new("Part")
	pad.Name, pad.Position, pad.Anchored = "Stage" .. i, Vector3.new(i * 20, 2, 0), true
	pad.Parent = workspace
	pad.Touched:Connect(function(hit)
		local player = Players:GetPlayerFromCharacter(hit.Parent)
		local d = player and data[player]
		if d and ${next} then d.Stage = i end
	end)
end
function Actions.Skip(player, d)
	if d.Coins < 20 ${last} then return end
	d.Coins -= 20
	d.Stage += 1
end`, `button("Skip", "Skip: 20 coins")`, "Stage = 1");
    return w;
  };
  const bad = course("i > d.Stage", ""), good = course("i == d.Stage + 1", "or d.Stage >= 5");
  const told = judge(await run(bad), bad).map((p) => p.title).join("\n");
  assert.match(told, /Stage5 counts without the ones before it/);
  assert.match(told, /goes past Stage5, the last one/);
  assert.deepEqual(kinds(await run(good), good), []);
});

test("rules: only complete ones are taken, and what nobody saw is never called kept", async () => {
  for (const bad of [null, {}, { name: "x", action: "y" }, { name: "x", action: "y", by: 3 }, { name: "x\u202e", action: "y", times: 1 }, { name: "x", action: "y", stat: "Coins", by: NaN }]) assert.throws(() => checkRule(bad));
  const w = shop(buy(50, "d.Hats += 1"), `button("Buy", "Hat: 50 coins")`, "Hats = 0"), raw = await run(w);
  const say = (r: object) => checkRules([checkRule({ name: "r", ...r })], raw)[0]!.status;
  assert.equal(say({ action: "Buy", stat: "Coins", by: -50 }), "kept");
  assert.equal(say({ action: "hat: 50 coins", stat: "Coins", by: -40 }), "broken");
  assert.equal(say({ action: "Buy", paid: true }), "kept");
  assert.equal(say({ action: "Buy", times: 3 }), "broken");
  assert.equal(say({ action: "Buy", seconds: 10 }), "unclear");
  assert.equal(say({ action: "Sell", stat: "Coins", by: 5 }), "unclear");
});

test("around an edit: changed actions are counted, listed, and a broken rule is told", async () => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(tmpdir(), "pm-deeds-")));
  const w = shop(buy(50, "d.Hats += 1"), `button("Buy", "Hat: 50 coins")`, "Hats = 0"), code = new Map<string, string>();
  const walk = (list: typeof w.tree) => { for (const n of list) { if (n.s) code.set(n.s.path, n.s.text); if (n.k) walk(n.k); } };
  walk(w.tree);
  await write(root, "default.project.json", JSON.stringify({ name: "g", tree: { $className: "DataModel", ServerScriptService: { $path: "server" }, StarterPlayer: { StarterPlayerScripts: { $path: "client" } } } }));
  await write(root, "server/Shop.server.luau", code.get("ServerScriptService.Shop")!);
  await write(root, "client/Ui.client.luau", code.get("StarterPlayer.StarterPlayerScripts.Ui")!);
  await opInit(root);
  const file = path.join(root, "server/Shop.server.luau");
  const event = (hook_event_name: string) => ({ hook_event_name, session_id: "one", tool_name: "Edit", tool_input: { file_path: file } });
  await beforeEdit(event("PreToolUse"), root);
  assert.match((await opRules(root, { action: "add", rule: { name: "A hat costs 50", action: "Buy", stat: "Coins", by: -50 } })).text, /1 kept, 0 broken/);
  assert.match((await opRehearse(root, { show: "changes" })).text, /Changed actions · none/);
  await fs.writeFile(file, (await fs.readFile(file, "utf8")).replaceAll("50", "5"));
  const told = JSON.stringify(await afterEdit(event("PostToolUse"), root));
  assert.match(told, /1 action does something else than at the start of this session/);
  assert.match(told, /broken rule of this game/);
  // Names from the game stay out of what is put into the conversation by itself.
  assert.doesNotMatch(told, /Buy|Hat/);
  const list = (await opRehearse(root, { show: "changes" })).text;
  assert.match(list, /before: Coins −50/);
  assert.match(list, /now: Coins −5\b/);
  assert.match((await opRehearse(root, { show: "actions" })).text, /button \S*Buy "Hat: 50 coins": Coins −5/);
  assert.match((await opRules(root)).text, /0 kept, 1 broken/);
  await fs.rm(root, { recursive: true, force: true });
});
