// Features that work for one careful player and fail with several, each next to the version that is right.
import { test } from "node:test";
import assert from "node:assert/strict";
import { analyzeProject, type SourceFile } from "../src/analyze/project.js";
import { runStaticChecks } from "../src/checks/static.js";
import { sha256 } from "../src/util/hash.js";

async function has(rule: string, text: string, path = "src/server/A.server.luau") {
  const list: SourceFile[] = [{ path, kind: "luau", text, size: text.length, sha256: sha256(text) }];
  return runStaticChecks(await analyzeProject("/nowhere", list)).filter((f) => f.rule === rule);
}
async function pairs(rule: string, wrong: Record<string, string>, right: Record<string, string>, path?: string) {
  for (const [name, text] of Object.entries(wrong)) assert.equal((await has(rule, text, path)).length, 1, `${rule} should see: ${name}`);
  for (const [name, text] of Object.entries(right)) assert.deepEqual((await has(rule, text, path)).map((f) => f.evidence), [], `${rule} should be quiet: ${name}`);
}
const on = (body: string, args = "player, a, b") => `local R = game.ReplicatedStorage.Remote\nR.OnServerEvent:Connect(function(${args})\n${body}\nend)`;

test("players who joined before the script was ready", async () => {
  const setup = "local Players = game:GetService('Players')\nlocal function setup(p) print(p) end\n";
  const join = "Players.PlayerAdded:Connect(setup)\n";
  await pairs("logic/players-missed", {
    wait: setup + "task.wait(3)\n" + join,
    pcall: setup + "local ok, v = pcall(function() return game:GetService('DataStoreService'):GetDataStore('x'):GetAsync('config') end)\n" + join,
    loop: setup + "repeat task.wait() until workspace:FindFirstChild('Map')\n" + join,
  }, {
    first: setup + join + "task.wait(3)\n",
    everybody: setup + "task.wait(3)\n" + join + "for _, p in Players:GetPlayers() do setup(p) end\n",
    apart: setup + "task.spawn(function() task.wait(3) end)\n" + join,
    child: setup + "local r = game.ReplicatedStorage:WaitForChild('Remote')\n" + join,
  });
});

test("a daily reward that only this server remembers", async () => {
  const daily = (wait: string, more = "") => `local last = {}\nlocal DAY = 24 * 60 * 60\n` + on(`if last[player] and os.time() - last[player] < ${wait} then return end\nlast[player] = os.time()\nplayer.leaderstats.Coins.Value += 100`) + more;
  await pairs("data/cooldown-not-saved", { number: daily("86400"), named: daily("DAY") }, {
    short: daily("60"),
    saved: daily("DAY", "\ngame.Players.PlayerRemoving:Connect(function(p) store:SetAsync(p.UserId, last[p]) save(last) end)"),
    loaded: daily("DAY", "\ngame.Players.PlayerAdded:Connect(function(p) last[p] = load(p).Daily end)"),
  });
});

test("one player with many votes", async () => {
  const votes = "local votes = { A = 0, B = 0 }\nlocal choice = {}\n";
  await pairs("integrity/votes-counted-again", {
    plain: votes + on("if votes[a] then votes[a] += 1 end"),
    long: votes + on("if not votes[a] then return end\nvotes[a] = votes[a] + 1\nprint(player.Name)"),
  }, {
    once: votes + on("if choice[player] or not votes[a] then return end\nchoice[player] = a\nvotes[a] += 1"),
    helper: votes + on("if voted(player) then return end\nvotes[a] += 1"),
    other: "local hits = { A = 0 }\n" + on("if hits[a] then hits[a] += 1 end"),
  });
});

test("a trade that nobody checks again", async () => {
  const swap = (check: string) => `local items = {}\nlocal function swap(from, to, item)\n${check}\nitems[from][item] -= 1\nitems[to][item] += 1\nend\nreturn swap`;
  await pairs("integrity/trade-unchecked", {
    count: swap(""),
    known: swap("if not items[to] then return end"),
    coins: "local data = {}\nlocal function donate(from, to, n)\ndata[from].Coins -= n\ndata[to].Coins += n\nend\nreturn donate",
    data: "local function swap(from, to, item)\nlocal a, b = dataOf(from), dataOf(to)\na.Items[item] = nil\nb.Items[item] = true\nend\nreturn swap",
  }, {
    checked: swap("if (items[from][item] or 0) < 1 then return end"),
    alias: "local items = {}\nlocal function swap(from, to, item)\nlocal bag = items[from]\nif not bag[item] then return end\nbag[item] = nil\nitems[to][item] = true\nend\nreturn swap",
    helper: swap("if not owns(from, item) then return end"),
    fine: "local data = {}\nlocal function punish(thief, victim, n)\ndata[thief].Coins -= n\ndata[victim].Coins += n\nend\nreturn punish",
    move: "local items = {}\nreturn function(player, item) items[player].Bag[item] = nil items[player].Worn[item] = true end",
  }, "src/server/Trade.luau");
});

test("paid first, taken away later", async () => {
  const sell = (body: string) => "local pets = {}\n" + on(`local pet = pets[player][a]\nif not pet then return end\n${body}`);
  await pairs("integrity/paid-before-removed", {
    wait: sell("player.leaderstats.Coins.Value += pet.Price\ntask.wait(0.5)\npets[player][a] = nil"),
    emptied: sell("player.leaderstats.Coins.Value += pet.Price\ntask.wait(0.5)\npets[player] = {}"),
  }, {
    order: sell("pets[player][a] = nil\nplayer.leaderstats.Coins.Value += pet.Price\ntask.wait(0.5)"),
    fast: sell("player.leaderstats.Coins.Value += pet.Price\npets[player][a] = nil"),
    lock: sell("busy[player] = true\nplayer.leaderstats.Coins.Value += pet.Price\ntask.wait(0.5)\npets[player][a] = nil"),
  });
});

test("a purchase that is confirmed for a player without data", async () => {
  const receipt = (body: string) => `local data = {}\ngame:GetService("MarketplaceService").ProcessReceipt = function(info)\nlocal profile = data[info.PlayerId]\n${body}\nend`;
  await pairs("monetization/granted-without-item", {
    after: receipt("if profile then\nprofile.Gems += 100\nend\nreturn Enum.ProductPurchaseDecision.PurchaseGranted"),
  }, {
    inside: receipt("if profile then\nprofile.Gems += 100\nreturn Enum.ProductPurchaseDecision.PurchaseGranted\nend\nreturn Enum.ProductPurchaseDecision.NotProcessedYet"),
    first: receipt("if not profile then return Enum.ProductPurchaseDecision.NotProcessedYet end\nprofile.Gems += 100\nreturn Enum.ProductPurchaseDecision.PurchaseGranted"),
    otherwise: receipt("if profile then\nprofile.Gems += 100\nelse\nreturn Enum.ProductPurchaseDecision.NotProcessedYet\nend\nreturn Enum.ProductPurchaseDecision.PurchaseGranted"),
  });
});

test("a join that stops when Roblox doesn't answer", async () => {
  const join = (body: string) => `game.Players.PlayerAdded:Connect(function(player)\n${body}\nend)`;
  await pairs("logic/join-can-stop", {
    pass: join("local vip = game:GetService('MarketplaceService'):UserOwnsGamePassAsync(player.UserId, 1)\nsetup(player, vip)"),
  }, {
    safe: join("local ok, vip = pcall(function() return game:GetService('MarketplaceService'):UserOwnsGamePassAsync(player.UserId, 1) end)\nsetup(player, ok and vip)"),
    last: join("setup(player)\nplayer:SetAttribute('Vip', game:GetService('MarketplaceService'):UserOwnsGamePassAsync(player.UserId, 1))"),
  });
});

test("what the client may not decide or store", async () => {
  await pairs("integrity/position-from-client", {
    pivot: on("player.Character:PivotTo(CFrame.new(a))"),
    part: on("if typeof(a) ~= 'Vector3' then return end\nlocal part = Instance.new('Part')\npart.Position = a\npart.Parent = workspace"),
  }, {
    near: on("if (a - player.Character.HumanoidRootPart.Position).Magnitude > 20 then return end\npart.Position = a"),
    helper: on("if not reachable(player, a) then return end\npart.Position = a"),
    looked: on("local spot = workspace.Spots:FindFirstChild(a)\nif spot then player.Character:PivotTo(spot.CFrame) end"),
  });
  const save = "local data = {}\ngame.Players.PlayerRemoving:Connect(function(p) store:SetAsync(p.UserId, data[p]) end)\n";
  await pairs("integrity/client-table-saved", { whole: save + on("data[player].Settings = a") }, {
    checked: save + on("if type(a) ~= 'table' then return end\ndata[player].Settings = a"),
    field: save + on("data[player].Settings = { Music = a.Music == true }"),
    unsaved: "local data = {}\n" + on("data[player].Settings = a"),
  });
});

test("a part that pays with every touch", async () => {
  const touch = (body: string, before = "") => `${before}\nscript.Parent.Touched:Connect(function(hit)\nlocal player = game.Players:GetPlayerFromCharacter(hit.Parent)\nif not player then return end\n${body}\nend)`;
  await pairs("logic/touch-pays-again", { plain: touch("player.leaderstats.Coins.Value += 1"), data: touch("local profile = Data.get(player)\nif profile then\nprofile.Cash += 1\npush(player)\nend", "local Data = require(script.Parent.Data)\nlocal function push() end") }, {
    given: touch("award(player)\nplayer.leaderstats.Coins.Value += 1", "local function award(p) print(p) end"),
    gone: touch("script.Parent:Destroy()\nplayer.leaderstats.Coins.Value += 1"),
    pause: touch("if last[player] and os.clock() - last[player] < 1 then return end\nlast[player] = os.clock()\nplayer.leaderstats.Coins.Value += 1", "local last = {}"),
    flag: touch("if busy then return end\nbusy = true\nplayer.leaderstats.Coins.Value += 1\ntask.wait(1)\nbusy = false", "local busy = false"),
    helper: touch("pay(player)", "local function pay(p) p.leaderstats.Coins.Value += 1 end"),
  });
});

test("a potion that the first timer ends", async () => {
  await pairs("logic/timer-cut-short", {
    delay: on("player.Character.Humanoid.WalkSpeed = 32\ntask.delay(10, function() player.Character.Humanoid.WalkSpeed = 16 end)"),
    wait: on("data[player].Double = true\ntask.wait(30)\ndata[player].Double = false"),
  }, {
    busy: on("if data[player].Double then return end\ndata[player].Double = true\ntask.wait(30)\ndata[player].Double = false"),
    until_: on("ends[player] = os.clock() + 30\ndata[player].Double = true\ntask.wait(30)\nif os.clock() >= ends[player] then data[player].Double = false end"),
    short: on("player.Character.Humanoid.WalkSpeed = 0\ntask.wait(0.5)\nplayer.Character.Humanoid.WalkSpeed = 16"),
  });
});

test("the level after the last one", async () => {
  const up = (body: string) => "local LEVELS = { { Price = 1 }, { Price = 2 } }\nreturn function(profile)\n" + body + "\nend";
  await pairs("logic/past-the-last-level", {
    direct: up("local price = LEVELS[profile.Level + 1].Price\nif profile.Coins < price then return end\nprofile.Coins -= price"),
    named: up("local level = profile.Level\nlocal nextOne = LEVELS[level + 1]\nif profile.Coins < nextOne.Price then return end\nprofile.Level += 1"),
  }, {
    asked: up("local nextOne = LEVELS[profile.Level + 1]\nif not nextOne then return end\nprofile.Coins -= nextOne.Price"),
    both: up("local nextOne = LEVELS[profile.Level + 1]\nif nextOne and profile.Coins >= nextOne.Price then profile.Level += 1 end"),
    counted: up("if profile.Level >= #LEVELS then return end\nprofile.Coins -= LEVELS[profile.Level + 1].Price"),
    or_: up("local price = (LEVELS[profile.Level + 1] or LEVELS[2]).Price\nprofile.Coins -= price"),
  }, "src/server/Up.luau");
});

test("a text from before the change", async () => {
  const click = (body: string) => `local label, coins, on = script.Parent.Label, 0, false\nscript.Parent.Button.Activated:Connect(function()\n${body}\nend)`;
  await pairs("ui/text-set-too-early", {
    counter: click("label.Text = 'Coins: ' .. coins\ncoins += 1"),
    toggle: click("label.Text = on and 'On' or 'Off'\non = not on"),
  }, {
    order: click("coins += 1\nlabel.Text = 'Coins: ' .. coins"),
    again: click("label.Text = 'Coins: ' .. coins\ncoins += 1\nlabel.Text = 'Coins: ' .. coins"),
    reset: click("label.Text = 'Score: ' .. coins\ncoins = 0"),
    countdown: click("local left = 5\nwhile left > 0 do\nlabel.Text = left\nleft -= 1\ntask.wait(1)\nend"),
  }, "src/client/Hud.client.luau");
});

test("a reward that uses something up needs no pause", async () => {
  const sell = (body: string) => "local bags = {}\n" + on(body + "\nplayer.leaderstats.Coins.Value += 5");
  await pairs("integrity/reward-remote-no-cooldown", {
    free: sell("if not bags[player] then return end"),
    other: sell("if not bags[player][a] then return end\nbags[player].Last = nil"),
  }, {
    count: sell("if (bags[player][a] or 0) < 1 then return end\nbags[player][a] -= 1"),
    entry: sell("local bag = bags[player]\nif not bag[a] then return end\nbag[a] = nil"),
    list: sell("local bag = bags[player]\nif not bag[1] then return end\ntable.remove(bag, 1)"),
  });
});

test("an exact price, a record that isn't kept and a list that ends", async () => {
  const buy = (check: string) => on(`local gold = player.leaderstats.Gold\n${check}\ngold.Value -= ITEMS[a].Price\nend`);
  await pairs("logic/exact-price-refused", {
    more: buy("if gold.Value > ITEMS[a].Price then"),
    leave: "return function(p, price) if p.Coins <= price then return false end p.Coins -= price return true end",
  }, {
    enough: buy("if gold.Value >= ITEMS[a].Price then"),
    leave: "return function(p, price) if p.Coins < price then return false end p.Coins -= price return true end",
    other: "return function(p, price) if p.Coins <= 100 then return false end p.Coins -= price return true end",
  });
  const pick = (then: string, name = "most") => `return function(votes)\nlocal best, ${name} = nil, 0\nfor map, n in votes do\nif n > ${name} then ${then} end\nend\nreturn best\nend`;
  await pairs("logic/record-not-kept", { votes: pick("best = map") }, { kept: pick("best, most = map, n"), limit: pick("best = map", "threshold") }, "src/server/Pick.luau");
  const level = (more: string) => `local XP = { 5, 10, 20 }\nreturn function(p)\n${more}\nif p.Kills >= XP[p.Level] then p.Level += 1 end\nend`;
  await pairs("logic/past-the-last-level", { xp: level("") }, { max: level("if p.Level >= #XP then return end") }, "src/server/Xp.luau");
});

test("an interface that dies with the player", async () => {
  const hud = (more: string) => `local gui = Instance.new("ScreenGui")\n${more}\ngui.Parent = game.Players.LocalPlayer.PlayerGui`;
  await pairs("ui/gone-after-death", { once: hud("") }, { stays: hud("gui.ResetOnSpawn = false"), again: hud("game.Players.LocalPlayer.CharacterAdded:Connect(build)") }, "src/client/Hud.client.luau");
});

test("objects that a message makes, and loops that run the game", async () => {
  const place = (check: string) => on(`${check}\nlocal part = Instance.new("Part")\npart.Parent = workspace`);
  await pairs("integrity/objects-without-limit", { type: place("if typeof(a) ~= 'CFrame' then return end") }, {
    count: place("if #workspace.Walls:GetChildren() > 50 then return end"),
    paid: place("player.leaderstats.Coins.Value -= 5"),
    own: place("if built[player] then return end\nbuilt[player] = true"),
  });
  const round = (body: string) => `local Players = game:GetService("Players")\nwhile true do\ntask.wait(5)\n${body}\nend`;
  await pairs("logic/round-waits-for-leavers", { plain: round("local alive = Players:GetPlayers()\nrepeat task.wait() until #alive <= 1") }, {
    leaves: "game.Players.PlayerRemoving:Connect(drop)\n" + round("local alive = Players:GetPlayers()\nrepeat task.wait() until #alive <= 1"),
    fresh: round("repeat task.wait() until #Players:GetPlayers() > 1"),
  });
  await pairs("logic/loop-needs-character", { move: round("for _, p in Players:GetPlayers() do p.Character:PivotTo(CFrame.new()) end") }, {
    asked: round("for _, p in Players:GetPlayers() do if p.Character then p.Character:PivotTo(CFrame.new()) end end"),
    apart: "script.Parent.Touched:Connect(function(p) while true do p.Character:PivotTo(CFrame.new()) end end)",
  });
});

test("a field that every player has and the save doesn't", async () => {
  const data = (more: string, extra = "Pets = {}") => `local function fresh() return { Coins = 0, Level = 1, ${extra} } end\nlocal all = {}\ngame.Players.PlayerRemoving:Connect(function(p)\nlocal d = all[p]\npcall(function() store:SetAsync(p.UserId, { Coins = d.Coins, Level = d.Level${more} }) end)\nend)`;
  await pairs("data/field-not-saved", { pets: data("") }, { all: data(", Pets = d.Pets"), visit: data("", "SessionPets = {}"), flag: data("", "Muted = false") });
});

test("a name that the server doesn't know", async () => {
  const files = (sent: string) => ({ "src/shared/Config.luau": "return { Staff = { Cashier = { Price = 5 }, Driver = { Price = 9 } } }", "src/client/A.client.luau": `game.ReplicatedStorage.Hire:FireServer("${sent}")` });
  const run = async (sent: string) => {
    const list = Object.entries(files(sent)).map(([path, text]): SourceFile => ({ path, kind: "luau", text, size: text.length, sha256: sha256(text) }));
    return runStaticChecks(await analyzeProject("/nowhere", list)).filter((f) => f.rule === "logic/name-sent-wrong").length;
  };
  assert.deepEqual([await run("Diver"), await run("Driver"), await run("Everything")], [1, 0, 0]);
});

test("saves that go through pcall(store.SetAsync, ...) are saves", async () => {
  const text = `local store = game:GetService("DataStoreService"):GetDataStore("x")
game.Players.PlayerAdded:Connect(function(p) local ok, d = pcall(store.GetAsync, store, p.UserId) p:SetAttribute("Coins", ok and d or 0) end)
game.Players.PlayerRemoving:Connect(function(p) pcall(store.SetAsync, store, p.UserId, p:GetAttribute("Coins")) end)`;
  assert.deepEqual((await has("data/loaded-never-saved", text)).length, 0);
  assert.equal((await has("data/no-bindtoclose", text)).length, 1);
  assert.equal((await has("data/no-bindtoclose", text + "\ngame:BindToClose(function() for _, p in game.Players:GetPlayers() do pcall(store.SetAsync, store, p.UserId, 1) end end)")).length, 0);
});

test("a code that is never used up", async () => {
  const redeem = (after = "", more = "", test = "data.Codes[a]") => `local all = { HI = 100 }\nlocal sessions = {}\n` + on(`local data, reward = sessions[player], all[a]\nif not data or not reward then return end\nif ${test} then return end\ndata.Coins += reward\n${after}`) + more;
  await pairs("integrity/code-never-used-up", {
    plain: redeem(),
    clicks: redeem().replace("data.Coins += reward", 'data:Add("Clicks", reward)'),
    wallet: redeem().replace("data.Coins += reward", 'data:Add("Coins", reward)'),
  }, {
    noted: redeem("data.Codes[a] = true"),
    listed: redeem("table.insert(data.Codes, a)"),
    elsewhere: redeem("markUsed(player, a)"),
    local_: redeem("local used = data.Codes\nused[a] = true"),
    exists: redeem("", "", "not data.Codes[a]"),
  });
});

test("one item that counts as two", async () => {
  const fuse = (check = "") => `local pets = {}\n` + on(`local mine = pets[player]\n${check}\nif mine[a] and mine[a] == mine[b] then\ntable.remove(mine, a)\ntable.insert(mine, "Dragon")\nend`);
  await pairs("integrity/same-item-twice", { plain: fuse() }, { other: fuse("if a == b then return end"), shown: fuse().replace("table.remove(mine, a)", "print(a)") });
});

test("a pet that is equipped again and again", async () => {
  const equip = (check = "") => `local data = {}\nlocal R = game.ReplicatedStorage.Equip\nR.OnServerEvent:Connect(function(player, id)\nlocal d = data[player]\n${check}\nif d and d.Pets[id] then table.insert(d.Equipped, id) end\nend)`;
  await pairs("integrity/equipped-again", { plain: equip() }, {
    found: equip("if table.find(d.Equipped, id) then return end"), limit: equip("if #d.Equipped >= 3 then return end"), helper: equip("if not mayEquip(player, id) then return end").replace("local data", "local function mayEquip(p, i) return check(p, i) end\nlocal data"),
    other: equip().replaceAll("Equip", "Drop").replaceAll("Dropped", "Bag"),
  });
});

test("money that is gone before the refusal", async () => {
  const buy = (first: string, second: string) => `local MAX = 30\nlocal data = {}\n` + on(`local d = data[player]\nif d.Coins < 50 then return end\n${first}\n${second}\ntable.insert(d.Pets, "Cat")`);
  const pay = "d.Coins -= 50", check = 'if #d.Pets >= MAX then return "full" end';
  await pairs("logic/paid-then-refused", { plain: buy(pay, check), wallet: buy('d:Add("Clicks", -50)', check) }, {
    right: buy(check, pay), refund: buy(pay, "if #d.Pets >= MAX then d.Coins += 50 return end"), other: buy(pay, "if not d.Pets then return end"),
  });
});

test("a failed save that counts as done", async () => {
  const save = (then: string) => `local store = game:GetService("DataStoreService"):GetDataStore("x")\nlocal function save(d)\nlocal ok = pcall(store.SetAsync, store, d.Id, d.Data)\n${then}\nreturn ok\nend\nreturn save`;
  await pairs("data/failed-save-forgotten", { plain: save("d.Dirty = false") }, { asked: save("if ok then d.Dirty = false end"), left: save("if not ok then return end\nd.Dirty = false"), other: save("d.Busy = false") });
});

test("lists that all new players share", async () => {
  const load = (after = "", fields = "Coins = 0, Pets = {}") => `local store = game:GetService("DataStoreService"):GetDataStore("x")\nlocal DEFAULT = { ${fields} }\nlocal all = {}\nlocal function load(p)\nlocal ok, saved = pcall(store.GetAsync, store, p.UserId)\nall[p] = saved or table.clone(DEFAULT)\n${after}\nend\nreturn load`;
  await pairs("data/new-players-share-lists", { plain: load() }, {
    own: load("all[p].Pets = {}"), copied: load("all[p].Pets = table.clone(DEFAULT.Pets)"), flat: load("", "Coins = 0, Level = 1"), settings: load("", "Coins = 0, Limits = { Max = 5 }"),
  });
});

test("a checkpoint that is touched on the way back", async () => {
  const touch = (test = "") => `local stage = {}\nfor _, part in workspace.Points:GetChildren() do\npart.Touched:Connect(function(hit)\nlocal p = game.Players:GetPlayerFromCharacter(hit.Parent)\nif p ${test} then p.leaderstats.Stage.Value = tonumber(part.Name) end\nend)\nend`;
  await pairs("logic/checkpoint-goes-back", { plain: touch() }, { higher: touch("and tonumber(part.Name) > p.leaderstats.Stage.Value"), next: touch("and tonumber(part.Name) == p.leaderstats.Stage.Value + 1") });
});

test("chances that don't add up", async () => {
  const roll = (odds: string, n = "math.random(1, 100)") => `local Egg = { Odds = { ${odds} } }\nlocal function roll()\nlocal n, sum = ${n}, 0\nfor pet, chance in Egg.Odds do\nsum += chance\nif n <= sum then return pet end\nend\nend\nreturn roll`;
  await pairs("economy/odds-not-100", { more: roll("Cat = 60, Dog = 30, Fox = 20"), less: roll("Cat = 60, Dog = 30") }, { right: roll("Cat = 60, Dog = 39.5, Fox = 0.5"), weights: roll("Cat = 5, Dog = 1"), total: roll("Cat = 60, Dog = 30, Fox = 20", "math.random(1, total)") });
});

test("a player who joins a list twice", async () => {
  const join = (check = "") => "local queue = {}\n" + on(`${check}\ntable.insert(queue, player)`);
  await pairs("logic/player-in-list-twice", { plain: join() }, { found: join("if table.find(queue, player) then return end"), asked: "local function free(p) return p end\n" + join("if not free(player) then return end"), noted: join("if seen[player] then return end\nseen[player] = true") });
});

test("paying twice for one entry", async () => {
  const buy = (check = "", set = "d.Cars[a] = 0") => "local data, bets = {}, {}\n" + on(`local d = data[player]\nif d.Cash < 50 then return end\n${check}\nd.Cash -= 50\n${set}`);
  await pairs("logic/paid-and-overwritten", { car: buy(), bet: buy("", "bets[player] = { On = a, Amount = 50 }") }, {
    owned: buy("if d.Cars[a] then return end"), looked: buy("local level = d.Cars[a]\nif level then return end"), helper: buy("if owns(d.Cars, a) then return end"), more: buy("", "d.Cars[a] = (d.Cars[a] or 0) + 1"),
  });
});

test("a day of 24 seconds", async () => {
  const daily = (wait: string, key = "LastDaily") => "local data = {}\n" + on(`local d = data[player]\nif os.time() - d.${key} < ${wait} then return end\nd.${key} = os.time()\nd.Coins += 100`);
  await pairs("logic/daily-wait-too-short", { hours: daily("24"), hour: daily("60 * 24") }, { day: daily("24 * 60 * 60"), other: daily("24", "LastShot") });
});

test("a prize for whoever says so", async () => {
  const finish = (check: string) => "local data, running = {}, true\n" + on(`${check}\ndata[player].Cash += 500`);
  await pairs("integrity/paid-for-asking", { plain: finish(""), round: finish("if not running then return end"), type: finish('if type(a) ~= "number" then return end') }, {
    once: finish("if done[player] then return end"), near: finish("if (player.Character.PrimaryPart.Position - goal.Position).Magnitude > 10 then return end"), helper: finish("if not atGoal(player) then return end"), sold: finish("data[player].Fish -= 1\nif data[player].Fish < 0 then return end"),
  });
});

test("speed that doubles with every touch", async () => {
  const pad = (body: string) => `local busy = {}\nworkspace.Pad.Touched:Connect(function(hit)\nlocal h = hit.Parent:FindFirstChild("Humanoid")\nif not h then return end\n${body}\nend)`;
  await pairs("logic/touch-stacks", { times: pad("h.WalkSpeed *= 2"), plus: pad("h.WalkSpeed = h.WalkSpeed + 10") }, { fixed: pad("h.WalkSpeed = 32"), pause: pad("if busy[h] then return end\nbusy[h] = true\nh.WalkSpeed *= 2"), capped: pad("if h.WalkSpeed > 30 then return end\nh.WalkSpeed *= 2") });
});

test("notices that nobody takes away", async () => {
  const note = (more = "", parent = "gui") => `local gui = Instance.new("ScreenGui")\ngui.ResetOnSpawn = false\ngui.Parent = game.Players.LocalPlayer.PlayerGui\nlocal list = Instance.new("ScrollingFrame", gui)\ngame.ReplicatedStorage.Note.OnClientEvent:Connect(function(text)\nlocal label = Instance.new("TextLabel")\nlabel.Text = text\nlabel.Parent = ${parent}\n${more}\nend)`;
  await pairs("ui/notices-pile-up", { plain: note() }, { gone: note("task.delay(3, function() label:Destroy() end)"), debris: note('game:GetService("Debris"):AddItem(label, 3)'), list: note("", "list"), kept: note("shown[text] = label") }, "src/client/A.client.luau");
});

test("bets that are paid out in every round", async () => {
  const rounds = (after = "", more = "") => `local bets, data = {}, {}\n` + on("bets[player] = a") + `\n${more}\nwhile true do\ntask.wait(30)\nfor player, bet in bets do\ndata[player].Cash += bet * 2\n${after}\nend\nend`;
  await pairs("logic/paid-again-next-round", { plain: rounds(), pairs: rounds().replace("in bets do", "in pairs(bets) do") }, { entry: rounds("bets[player] = nil"), clear: rounds().replace(/end$/, "table.clear(bets)\nend"), leaver: rounds("", "game.Players.PlayerRemoving:Connect(function(p) bets[p] = nil end)") });
});

test("one message that goes out to everybody", async () => {
  const horn = (check = "") => "local last = {}\nlocal function calm(p) return p end\n" + on(`${check}\ngame.ReplicatedStorage.Note:FireAllClients(player.Name .. " honks")`);
  await pairs("integrity/broadcast-without-limit", { plain: horn() }, { time: horn("if os.clock() - (last[player] or 0) < 1 then return end\nlast[player] = os.clock()"), helper: horn("if not calm(player) then return end") });
});

test("more racers than prizes", async () => {
  const prize = (body: string) => `local PRIZES = { 500, 250, 100 }\nlocal place, data = 0, {}\nlocal function finish(player)\nplace += 1\n${body}\nend\nreturn finish`;
  await pairs("logic/more-places-than-prizes", { plain: prize("local prize = PRIZES[place]\ndata[player].Cash += prize") }, { zero: prize("local prize = PRIZES[place] or 0\ndata[player].Cash += prize"), asked: prize("local prize = PRIZES[place]\nif prize then data[player].Cash += prize end"), counted: prize("if place > 3 then return end\nlocal prize = PRIZES[place]\ndata[player].Cash += prize") });
});

test("a car that costs more and is slower", async () => {
  const cars = (muscle: string) => `return { Cars = { Hatch = { Price = 0, Speed = 60 }, Coupe = { Price = 800, Speed = 85 }, Muscle = { Price = 2500, ${muscle} } } }`;
  await pairs("economy/worse-for-more", { slower: cars("Speed = 80") }, { faster: cars("Speed = 90"), same: cars("Speed = 85"), special: cars("Speed = 80, Nitro = true") }, "src/shared/Config.luau");
});

test("conditions that can't be true, keys that can't be found and lists with a hole", async () => {
  await pairs("logic/fixed-condition", {
    night: "local t = game.Lighting.ClockTime\nif t > 18 and t < 6 then print(t) end",
    either: "local function f(kind) if kind ~= 'Wood' or kind ~= 'Stone' then return end print(kind) end f('x')",
    everything: "local function f(n) if n < 10 or n > 5 then return end print(n) end f(1)",
  }, {
    night: "local t = game.Lighting.ClockTime\nif t > 18 or t < 6 then print(t) end",
    day: "local t = game.Lighting.ClockTime\nif t > 6 and t < 18 then print(t) end",
    exact: "local function f(n) if n >= 5 and n <= 5 then print(n) end end f(5)",
    two: "local function f(a, b) if a > 18 and b < 6 then print(a, b) end end f(1, 2)",
    neither: "local function f(kind) if kind ~= 'Wood' and kind ~= 'Stone' then return end print(kind) end f('x')",
  });
  const codes = (keys: string, how: string, more = "") => `local CODES = { ${keys} }\n${more}\nlocal function redeem(code) return CODES[${how}] end\nprint(redeem("a"))`;
  await pairs("logic/key-never-found", {
    lower: codes("RELEASE = 100, SORRY = 50", "string.lower(code)"),
    method: codes("release = 100", "code:upper()"),
    brackets: codes("['New Year'] = 5", "code:lower()"),
  }, {
    upper: codes("RELEASE = 100", "string.upper(code)"),
    some: codes("RELEASE = 100, sorry = 50", "code:lower()"),
    digits: codes("['2026'] = 5", "code:lower()"),
    later: codes("RELEASE = 100", "code:lower()", "CODES.extra = 5"),
  });
  const bag = (remove: string) => `local bags = {}\nlocal function add(player, item) local mine = bags[player] table.insert(mine, item) end\nlocal function drop(player, index) ${remove} end\nadd(1, 2) drop(1, 2)`;
  await pairs("logic/hole-in-list", { hole: bag("bags[player][index] = nil"), alias: bag("local mine = bags[player] mine[index] = nil") }, {
    remove: bag("table.remove(bags[player], index)"),
    all: bag("bags[player] = nil"),
    byName: "local on = {}\nlocal function add(c) table.insert(on, c) end\nlocal function drop(connectionKey) on[connectionKey] = nil end\nadd(1) drop('a')",
    ring: "local last = {}\nlocal function add(n, v) table.insert(last, 1, v) last[n] = nil end\nadd(5, 1)",
    clear: bag("for i = #bags[player], 1, -1 do bags[player][i] = nil end"),
  });
});

test("one entry that sells the other way round, and a loop that one player ends", async () => {
  const goods = (last: string) => `return {\n  Carrot = { seed = 10, sell = 16 },\n  Corn = { seed = 40, sell = 70 },\n  Pumpkin = { seed = 150, ${last} },\n}`;
  await pairs("economy/one-sells-differently", { loss: goods("sell = 130"), gain: "return { A = { price = 10, sell = 5 }, B = { price = 20, sell = 10 }, C = { price = 30, sell = 60 } }" },
    { fine: goods("sell = 260"), same: goods("sell = 150"), unknown: goods("sell = nil"), mixed: "return { A = { price = 10, sell = 5 }, B = { price = 20, sell = 30 }, C = { price = 30, sell = 20 }, D = { price = 3, sell = 9 } }" }, "src/shared/Config.luau");
  const loop = (end: string, before = "farm.barn += 1") => `local farms = {}\ngame.Players.PlayerAdded:Connect(function(player) farms[player] = { barn = 0 } end)\ntask.spawn(function()\nwhile true do\ntask.wait(5)\nfor player, farm in farms do\nif farm.helper then\n${before}\n${end}\nend\nend\nend\nend)`;
  await pairs("logic/loop-ends-for-all", { table: loop("return"), list: "while task.wait(1) do for _, p in game.Players:GetPlayers() do if p:GetAttribute('Won') then p:Kick() return end end end" }, {
    break: loop("break"),
    one: "local function watch(player) while true do task.wait(1) if not player.Parent then print(1) return end end end watch(1)",
    round: "local function find() for _, p in game.Players:GetPlayers() do if p.Team then print(p) return end end end find()",
  });
});
