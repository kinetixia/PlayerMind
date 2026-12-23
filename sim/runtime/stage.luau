-- Build the place from the project, then play it: join, press everything, wait, die, leave,
-- come back, lose the data store and send what a cheater would send.
local host, R = host, RT
local kind = host.kind
local SERVER, find, kids, isInstance, isUnknown = R.SERVER, R.find, R.kids, R.isInstance, R.isUnknown
local world = host.decode((...))
local options = world.options or {}
R.partial = world.partial == true

---------------------------------------------------------------- build
local refs, byId = {}, {}
R.scriptAt = {}
local function fill(x, d)
	x.__q = d.q
	if type(d.q) == "table" then
		x.__q = {}
		for _, n in d.q do
			x.__q[n] = true
		end
	end
	if d.i then
		byId[d.i] = x
	end
	if d.s then
		x.__src = d.s
		R.scriptAt[d.s.path] = x
	end
	for name, v in d.p or {} do
		local m = R.member(x.__n, name)
		if m and m.k == "p" then
			if m.t == "Ref" then
				table.insert(refs, { x, m.name, if type(v) == "table" then v.ref else nil })
			else
				local value = R.decode(m.t, v)
				if value ~= nil then
					x.__p[m.name] = value
				end
			end
		end
	end
	for name, v in d.a or {} do
		x.__a = x.__a or {}
		x.__a[name] = if type(v) == "table" then R.decode(v[1], v[2]) else v
	end
	for _, t in d.t or {} do
		x.__t = x.__t or {}
		x.__t[t] = true
		R.tagged(x, t, true)
	end
end
local function build(d, parent)
	local x
	if parent == R.game then
		x = R.open(d.c or d.n, true) or R.open(d.n, true)
	elseif parent.__n.name == "StarterPlayer" or parent == R.service("Workspace") and d.n == "Terrain" then
		x = find(parent, d.n, SERVER)
	end
	if not x then
		x = R.child(parent, if R.class(d.c) then d.c else "Folder", d.n)
	end
	fill(x, d)
	for _, k in d.k or {} do
		build(k, x)
	end
	return x
end
for _, d in world.tree do
	build(d, R.game)
end
for _, r in refs do
	local to = r[3] and byId[r[3]]
	if to then
		r[1].__p[r[2]] = to
	end
end
if world.open then
	for _, name in world.open do
		local s = R.open(name, true)
		if s then
			s.__q = true
		end
	end
end
if options.device == "phone" then
	R.device = { TouchEnabled = true }
	R.viewport = R.V2(844, 390)
end

---------------------------------------------------------------- watching
local began = host.now()
local limit = (options.seconds or 20) * 1000
local stopAt = limit
local frame = R.frame
function R.frame(dt)
	if host.now() - began > stopAt then
		error("\0time", 0)
	end
	frame(dt)
end
local function visibleOf(p)
	local out = {}
	local function take(x, prefix)
		for _, c in kids(x, SERVER) do
			local n = prefix .. c.__p.Name
			if c.__n.isa.ValueBase and type(c.__p.Value or 0) == "number" and (c.__n.name == "IntValue" or c.__n.name == "NumberValue") then
				out[n] = c.__p.Value or 0
			end
			if #c.__k > 0 and #n < 120 and not c.__n.isa.GuiBase then
				take(c, n .. ".")
			end
		end
	end
	for _, c in kids(p, SERVER) do
		if not c.__n.isa.LayerCollector and c.__p.Name ~= "PlayerGui" and c.__p.Name ~= "Backpack" and c.__p.Name ~= "PlayerScripts" then
			if c.__n.name == "IntValue" or c.__n.name == "NumberValue" then
				out[c.__p.Name] = c.__p.Value or 0
			end
			take(c, c.__p.Name .. ".")
		end
	end
	for k, v in p.__a or {} do
		if type(v) == "number" then
			out["@" .. k] = v
		end
	end
	return out
end
-- Many games keep a player's money in a table of the server and only draw it on the screen. The
-- functions of the game lead to these tables: whatever holds an entry for a player is one of them.
local containers, lastLook = {}, -1
local function idsOf(p)
	return { player = p, id = p.__p.UserId, text = tostring(p.__p.UserId), name = p.__p.Name }
end
local function look()
	lastLook = R.time
	local players = {}
	for _, c in R.clients do
		if not c.left and c.player then
			for how, k in idsOf(c.player) do
				players[k] = how
			end
		end
	end
	local list, seen, n = {}, {}, 0
	local function walk(v, name, depth)
		if n > 60000 or depth > 7 or v == nil or seen[v] then
			return
		end
		local t = type(v)
		if t == "function" then
			seen[v] = true
			-- The simulator's own functions lead everywhere.
			local from = debug.info(v, "s")
			if from == "[C]" or string.sub(from, 1, 3) == "rt/" then
				return
			end
			local names, values, most = host.upvalues(v)
			for i = 1, most do
				local x = values[i]
				if type(x) == "function" or type(x) == "table" then
					n += 1
					walk(x, names[i], depth + 1)
				end
			end
		elseif t == "table" and not kind(v) and not isUnknown(v) then
			seen[v] = true
			local size, how = #v, nil
			for k, x in next, v do
				n += 1
				local h = players[k]
				if h and not (type(k) == "number" and k <= size) then
					how = h
				elseif type(x) == "function" or type(x) == "table" then
					walk(x, if type(k) == "string" then k else name, depth + 1)
				end
			end
			if how then
				table.insert(list, { t = v, name = if name == "" then "?" else name, how = how })
			end
		end
	end
	for s in R.signals do
		for _, c in s.__c do
			if c.fn and c.ctx.side == SERVER then
				walk(c.fn, "?", 0)
			end
		end
	end
	for x, entry in R.modules[SERVER] or {} do
		walk(entry.value, x.__p.Name, 0)
	end
	for _, c in R.closing or {} do
		walk(c.fn, "?", 0)
	end
	walk(R.shares[SERVER], "?", 0)
	for _, x in R.descendants(R.game, SERVER) do
		for _, c in x.__b or {} do
			if type(c) == "table" and c.fn and c.ctx and c.ctx.side == SERVER then
				walk(c.fn, "?", 0)
			end
		end
	end
	containers = list
end
local MONEY = {}
for word in string.gmatch("balance bank buck candy cash coin credit crystal currency diamond dollar energy exp experience gem gold jewel kill level lvl money point power prestige rank rebirth ruby score shard soul star strength ticket token trophy wallet win xp", "%a+") do
	MONEY[word] = true
end
local CLOCK = { time = true, last = true, ["until"] = true, next = true, clock = true, cooldown = true, tick = true, since = true, expire = true, expires = true, stamp = true, joined = true, at = true, start = true, started = true, id = true, seed = true, ["end"] = true, ends = true }
local wordCache = {}
local function wordsOf(name)
	local out = wordCache[name]
	if not out then
		out = {}
		for w in string.gmatch(string.gsub(string.gsub(name, "(%l)(%u)", "%1 %2"), "(%u)(%u%l)", "%1 %2"), "%a+") do
			w = string.lower(w)
			out[w] = true
			if #w > 3 and string.sub(w, -1) == "s" then
				out[string.sub(w, 1, -2)] = true
			end
		end
		wordCache[name] = out
	end
	return out
end
local function has(name, list)
	for w in wordsOf(name) do
		if list[w] then
			return true
		end
	end
	return false
end
local function leafOf(stat)
	return string.match(stat, "[^.~@]*%a[^.~@]*$") or stat
end
-- Is it something a player collects? What the game shows as a number of the player always is.
local function counts(stat)
	return string.sub(stat, 1, 1) ~= "~" or has(leafOf(stat), MONEY)
end
local function eachState(p, f)
	local ids, n = idsOf(p), 0
	for _, c in containers do
		local key = ids[c.how]
		local v = rawget(c.t, key)
		if type(v) == "number" then
			f("~" .. c.name, v, c.t, key)
		elseif type(v) == "table" and not kind(v) and not isUnknown(v) then
			local met = {}
			local function take(t, name, depth)
				if met[t] or depth > 5 then
					return
				end
				met[t] = true
				for k, x in next, t do
					n += 1
					if n > 600 then
						return
					end
					local at = `{name}.{if type(k) == "string" or type(k) == "number" then k else "?"}`
					if type(x) == "number" then
						f(at, x, t, k)
					elseif type(x) == "table" and not kind(x) and not isUnknown(x) then
						take(x, at, depth + 1)
					end
				end
			end
			take(v, "~" .. c.name, 0)
		end
	end
end
-- Goods without the name of a currency count once they went up and down again: fish are caught and sold.
local moves = {}
local function statesOf(p)
	if R.time - lastLook > 20 then
		look()
	end
	local out = {}
	eachState(p, function(name, v)
		if out[name] == nil and not has(leafOf(name), CLOCK) and not (v > 1e9 and math.abs(v - R.clock()) < 4e7) then
			out[name] = v
		end
	end)
	return out
end
local function numbersOf(p)
	local out, shown = visibleOf(p), {}
	for k in out do
		shown[string.lower(leafOf(k))] = true
	end
	for k, v in statesOf(p) do
		-- The same number that the game also shows is counted once.
		if not shown[string.lower(leafOf(k))] and (counts(k) or moves[k] == 3) then
			out[k] = v
		end
	end
	return out
end
local function moved(before, after)
	for k, v in after do
		local d = v - (before[k] or 0)
		if d ~= 0 then
			moves[k] = bit32.bor(moves[k] or 0, if d > 0 then 1 else 2)
		end
	end
	for k, v in before do
		if after[k] == nil and v > 0 then
			moves[k] = bit32.bor(moves[k] or 0, 2)
		end
	end
end
-- Everything the server knows about a player, to put it back later. Objects and functions stay as they are.
local function plainCopy(v, depth)
	if type(v) ~= "table" then
		return v
	end
	local out = {}
	for k, x in next, v do
		if type(x) == "number" or type(x) == "string" or type(x) == "boolean" then
			out[k] = x
		elseif type(x) == "table" and not kind(x) and not isUnknown(x) and depth < 6 then
			out[k] = plainCopy(x, depth + 1)
		elseif kind(x) and not isUnknown(x) or type(x) == "function" then
			-- A unit in a list isn't the same without its part.
			out[k] = x
		end
	end
	return out
end
local function remember(p)
	statesOf(p)
	local ids, list = idsOf(p), {}
	for _, c in containers do
		local v = rawget(c.t, ids[c.how])
		if v == nil or type(v) == "number" or type(v) == "string" or type(v) == "boolean" or type(v) == "table" and not kind(v) and not isUnknown(v) then
			table.insert(list, { t = c.t, how = c.how, v = plainCopy(v, 0) })
		end
	end
	return { id = ids.id, shown = visibleOf(p), list = list }
end
R.remember = remember
local function putBack(t, copy)
	for k, x in table.clone(t) do
		local plain = type(x) == "number" or type(x) == "string" or type(x) == "boolean" or type(x) == "table" and not kind(x) and not isUnknown(x)
		if copy[k] == nil and plain then
			rawset(t, k, nil)
		end
	end
	for k, x in copy do
		local now = rawget(t, k)
		local object = kind(x) or type(x) == "function"
		if object then
			if now == nil then
				rawset(t, k, x)
			end
		elseif type(x) == "table" and type(now) == "table" and not kind(now) then
			putBack(now, x)
		elseif type(x) == "table" then
			rawset(t, k, plainCopy(x, 0))
		else
			rawset(t, k, x)
		end
	end
end
local function restore(p, to)
	local before = R.side
	R.side = SERVER
	local function back(x, prefix)
		for _, c in kids(x, SERVER) do
			local v = to.shown[prefix .. c.__p.Name]
			if v ~= nil and c.__n.isa.ValueBase then
				c.Value = v
			end
			if #c.__k > 0 and not c.__n.isa.GuiBase then
				back(c, prefix .. c.__p.Name .. ".")
			end
		end
	end
	back(p, "")
	for k, v in to.shown do
		if string.sub(k, 1, 1) == "@" then
			p:SetAttribute(string.sub(k, 2), v)
		end
	end
	local ids = idsOf(p)
	for _, c in to.list do
		-- A frozen table can't have changed.
		pcall(function()
			local key = ids[c.how]
			local now = rawget(c.t, key)
			if type(c.v) == "table" and type(now) == "table" and not kind(now) then
				putBack(now, c.v)
			elseif c.v == nil and type(now) == "table" and kind(now) then
				return
			else
				rawset(c.t, key, plainCopy(c.v, 0))
			end
		end)
	end
	R.side = before
end
local function difference(a, b)
	local out, any = {}, false
	for k, v in b do
		local d = v - (a[k] or 0)
		if d ~= 0 then
			out[k], any = { a[k] or 0, v }, true
		end
	end
	return if any then out else nil
end
local report = { phases = {}, actions = {}, exploits = {}, spam = {}, snapshots = {}, version = 1, missed = {}, untried = {}, paid = {}, left = {} }
local extra = false
-- What puts the game back when a part is stopped halfway: working stores, and a player who is there.
local mend = nil
local weights = { second = 3, respawn = 2, ["return"] = 3, outage = 5, cycles = 1, early = 1, deeds = 6, away = 1, crowd = 2, attack = 6, rest = 4 }
local function phase(name, f, share)
	R.phase, R.action = name, nil
	local t, w = R.time, host.now()
	-- A slow game must not spend all the time on one part, or its slowness is never measured.
	stopAt = if share then math.min(limit, host.now() - began + limit * share) else limit
	-- The big parts share what is left by weight. One that ends early leaves its time to the rest.
	if weights[name] then
		local sum = 0
		for _, w in weights do
			sum += w
		end
		stopAt = host.now() - began + (limit - (host.now() - began)) * weights[name] / sum
		weights[name] = nil
	end
	if extra then
		stopAt = math.min(stopAt, extra)
		if stopAt - (host.now() - began) < limit * 0.03 then
			report.moreToTry = true
			return true
		end
	end
	mend = nil
	local ok, err = pcall(f)
	local cut = err == "\0time" and stopAt < limit and host.now() - began < limit
	if cut then
		report.moreToTry = true
		ok = true
		stopAt = limit
		if mend then
			ok, err = pcall(mend)
		end
	end
	if census and not cut and (name == "measure" or name == "wait" or name == "again" or name == "return" or name == "cycles" or name == "away") then
		census(name)
	end
	table.insert(report.phases, { name = name, seconds = R.time - t, wall = host.now() - w, stopped = not ok or nil, cut = cut or nil })
	if not ok then
		if err == "\0time" then
			report.timeout = name
			return false
		end
		report.broken = { phase = name, error = tostring(err) }
		-- What comes after must not find the game in a state that was only put together to try something.
		if mend then
			pcall(mend)
		end
	end
	R.side = SERVER
	return ok
end
local advance = R.advance
local first, second
function census(name)
	local seen, many = {}, {}
	for _, x in R.descendants(R.service("Workspace"), SERVER) do
		local up = R.parentOf(x, SERVER)
		if up then
			local list = seen[up] or {}
			seen[up] = list
			list[x.__p.Name] = (list[x.__p.Name] or 0) + 1
		end
	end
	for up, list in seen do
		for what, n in list do
			if n >= 5 then
				many[`{R.nameOf(up, SERVER)}|{what}`] = n
			end
		end
	end
	report.census = report.census or {}
	table.insert(report.census, { phase = name, at = R.time, many = many })
end
local function snapshot(name)
	host.collect()
	-- The server and the first player. Another client that left took its own things along.
	local function alive(what)
		local out = {}
		for _, side in { SERVER, if first.left then nil else first } do
			for k, v in side[what] or {} do
				if v > 0 then
					out[k] = v
				end
			end
		end
		return out
	end
	local made, on = alive("made"), alive("connections")
	local waiting = R.waiting(first)
	table.insert(report.snapshots, { name = name, connections = on, waiting = waiting, instances = made, memory = host.collect(), at = R.time })
end

---------------------------------------------------------------- playing
local function listens(x, names, side)
	local s = x.__s
	if not s then
		return nil
	end
	for _, n in names do
		for _, c in s[n] and s[n].__c or {} do
			if c.on and (not side or c.ctx.side == side) then
				-- The second one says which function it is: buttons made by one helper can do different things.
				return c.ctx.from or "?", if c.fn then `{debug.info(c.fn, "s")}:{debug.info(c.fn, "l")}` else ""
			end
		end
	end
	return nil
end
local pressed = { "Activated", "MouseButton1Click", "MouseButton1Down", "MouseButton1Up", "InputBegan", "InputEnded", "TouchTap" }
local function shownOnScreen(x, side)
	local p = x
	while p do
		if p.__n.isa.GuiObject and not p.Visible or p.__n.isa.LayerCollector and p.Enabled == false then
			return false
		end
		if p == side.player then
			return true
		end
		p = R.parentOf(p, side)
	end
	return false
end
local function input(kindName, key, state)
	local i = R.new("InputObject", R.side)
	i.__p.UserInputType = R.enum("UserInputType", kindName)
	i.__p.KeyCode = R.enum("KeyCode", key or "None") or R.enum("KeyCode", "None")
	i.__p.UserInputState = R.enum("UserInputState", state or "Begin")
	i.__p.Position = vector.create(R.viewport.X / 2, R.viewport.Y / 2, 0)
	return i
end
local function press(x, side)
	local i = input("MouseButton1")
	R.emit(x, "MouseEnter", side, 0, 0)
	R.emit(x, "InputBegan", side, i)
	R.emit(x, "MouseButton1Down", side, 0, 0)
	advance(0.05)
	R.emit(x, "MouseButton1Up", side, 0, 0)
	R.emit(x, "InputEnded", side, input("MouseButton1", nil, "End"))
	R.emit(x, "MouseButton1Click", side)
	R.emit(x, "Activated", side, i, 1)
	R.emit(x, "TouchTap", side, {})
end
local function rootOf(side)
	local c = side.player.__p.Character
	return if c and not c.__d then find(c, "HumanoidRootPart", SERVER) else nil, c
end
local function goTo(side, p)
	local root, c = rootOf(side)
	if root then
		R.pivotTo(c, R.at(p + vector.create(0, 3, 0)))
	end
	return root
end
-- Rows of a list often carry one name, so their place among their brothers is a part of the key.
local function keyOf(x, from)
	local parts, p = {}, x
	while p and p ~= R.game do
		local above, name = R.parentOf(p, SERVER), p.__p.Name
		local n = 0
		if above and p.__n.isa.GuiBase then
			-- What a player's own script made is not in the server's view, so this looks at all of them.
			for _, b in above.__k do
				if b == p then
					break
				elseif b.__p.Name == name then
					n += 1
				end
			end
		end
		table.insert(parts, if n > 0 then `{name}#{n}` else name)
		p = above
	end
	return table.concat(parts, "/") .. "|" .. from
end
-- Of many things made by one line a few are tried first. When nothing else is left, the others follow.
local FEW, MANY = 4, 40
local wide = false
local usedAt, used, ever, everAt = {}, {}, {}, {}
local function fresh(x, from, few)
	local key = keyOf(x, from)
	if used[key] or (usedAt[from] or 0) >= (if not wide then few elseif x.__n.isa.GuiObject then MANY else few * 4) then
		return nil
	end
	used[key], ever[key] = true, true
	usedAt[from] = (usedAt[from] or 0) + 1
	everAt[from] = true
	return key
end
local keyCache
local function keysInCode()
	if not keyCache then
		keyCache = {}
		local seen = {}
		for _, s in R.scriptAt do
			for k in string.gmatch(s.__src.text, "KeyCode%.(%w+)") do
				if not seen[k] and R.enum("KeyCode", k) then
					seen[k] = true
					table.insert(keyCache, k)
				end
			end
		end
		table.sort(keyCache)
	end
	return keyCache
end
-- Every control on the player's screen that does something, also hidden ones.
local function controls(side)
	local out = {}
	R.side = side
	for _, x in R.descendants(find(side.player, "PlayerGui", SERVER), side) do
		if x.__n.isa.GuiObject then
			local from = listens(x, pressed, side)
			local isText = x.__n.name == "TextBox"
			if from and (x.__n.isa.GuiButton or x.Active) then
				table.insert(out, { x = x, from = from, shown = shownOnScreen(x, side) })
			end
			local f = isText and listens(x, { "FocusLost" }, side)
			if f then
				table.insert(out, { x = x, from = f, shown = shownOnScreen(x, side) })
			end
		end
	end
	R.side = SERVER
	return out
end
local function untried(side)
	local out = {}
	for _, c in controls(side) do
		if not c.shown and not used[keyOf(c.x, c.from)] and (usedAt[c.from] or 0) < MANY then
			table.insert(out, c)
		end
	end
	return out
end
-- Press a button and remember it when it brings something new onto the screen. A window that was
-- closed again before all of it was tried can then be opened a second time.
local function pressAndLook(x, side)
	local before = {}
	for _, c in controls(side) do
		before[c.x] = c.shown
	end
	press(x, side)
	advance(0.4, 1 / 30)
	side.openers = side.openers or {}
	if not table.find(side.openers, x) then
		for _, c in controls(side) do
			if c.shown and not before[c.x] then
				table.insert(side.openers, x)
				break
			end
		end
	end
end
-- Open closed windows until `done` says that it was the right one.
local function reopen(side, done)
	for _, x in table.clone(side.openers or {}) do
		R.side = side
		local ok = not x.__d and shownOnScreen(x, side)
		R.side = SERVER
		if ok then
			press(x, side)
			advance(0.4, 1 / 30)
			if done() then
				return true
			end
		end
	end
	return false
end
-- The next thing worth trying, or nil when everything reachable was tried.
local function scan(side)
	local p = side.player
	local gui = find(p, "PlayerGui", SERVER)
	R.side = side
	local all = R.descendants(gui, side)
	R.side = SERVER
	for _, x in all do
		if x.__n.isa.GuiObject then
			local from, fn = listens(x, pressed, side)
			if from and (x.__n.isa.GuiButton or x.Active) then
				R.side = side
				local ok = shownOnScreen(x, side)
				R.side = SERVER
				local key = ok and fresh(x, from, FEW)
				if key then
					return { kind = "button", name = R.nameOf(x, SERVER), at = from, x = x, fn = fn, key = key, run = function(side)
						pressAndLook(x, side)
					end }
				end
			end
			if x.__n.name == "TextBox" then
				local f = listens(x, { "FocusLost" }, side)
				local key = f and fresh(x, f, 2)
				if key then
					return { key = key, kind = "text", name = R.nameOf(x, SERVER), at = f, x = x, run = function(side)
						R.side = side
						x.Text = "test"
						R.side = SERVER
						R.emit(x, "FocusLost", side, true, input("Keyboard", "Return"))
					end }
				end
			end
		end
	end
	local touched, prompts = {}, R.open("ProximityPromptService")
	for _, x in R.descendants(R.service("Workspace"), SERVER) do
		local n = x.__n
		if n.name == "ProximityPrompt" then
			local from = listens(x, { "Triggered", "TriggerEnded", "PromptButtonHoldBegan" }) or listens(prompts, { "PromptTriggered" })
			local key = from and x.Enabled and fresh(x, from, 3)
			if key then
				return { key = key, kind = "prompt", name = R.nameOf(x, SERVER), at = from, x = x, run = function(side)
					local p = side.player
					local at = R.parentOf(x, SERVER)
					if at and at.__n.isa.PVInstance then
						goTo(side, R.pivot(at).Position)
					end
					R.emit(x, "PromptButtonHoldBegan", nil, p)
					advance(x.HoldDuration)
					R.emit(x, "PromptButtonHoldEnded", nil, p)
					R.emit(x, "Triggered", nil, p)
					R.emit(prompts, "PromptTriggered", nil, x, p)
					R.emit(x, "TriggerEnded", nil, p)
				end }
			end
		elseif n.name == "ClickDetector" then
			local from = listens(x, { "MouseClick" })
			local key = from and fresh(x, from, 3)
			if key then
				return { key = key, kind = "click", name = R.nameOf(x, SERVER), at = from, x = x, run = function(side)
					local p = side.player
					R.emit(x, "MouseHoverEnter", nil, p)
					R.emit(x, "MouseClick", nil, p)
				end }
			end
		elseif n.isa.BasePart then
			local from = listens(x, { "Touched", "TouchEnded" })
			local c = p.__p.Character
			if from and x.CanTouch and not (c and R.inside(x, c, SERVER)) then
				table.insert(touched, { x, from })
			end
		end
	end
	for _, t in touched do
		local key = fresh(t[1], t[2], 3)
		if key then
			local x = t[1]
			return { key = key, kind = "touch", name = R.nameOf(x, SERVER), at = t[2], x = x, run = function(side)
				local root, c = rootOf(side)
				if root then
					goTo(side, R.cf(x).Position)
					local foot = find(c, "RightFoot", SERVER) or root
					R.emit(x, "Touched", nil, root)
					R.emit(root, "Touched", nil, x)
					if not foot.__d then
						R.emit(x, "Touched", nil, foot)
					end
					advance(0.2)
					if not root.__d then
						R.emit(x, "TouchEnded", nil, root)
					end
				end
			end }
		end
	end
	for _, x in kids(find(p, "Backpack", SERVER) or p, SERVER) do
		if x.__n.name == "Tool" and fresh(x, x.__p.Name, 1) then
			return { kind = "tool", name = x.__p.Name, at = x.__p.Name, run = function(side)
				local _, c = rootOf(side)
				if c then
					R.setParent(x, c)
					advance(0.3)
					for _ = 1, 3 do
						R.emit(x, "Activated", nil)
						advance(0.4)
					end
				end
			end }
		end
	end
	for name, a in side.actions or {} do
		if not used["action" .. name] then
			used["action" .. name] = true
			return { kind = "action", name = name, at = a.ctx.from, run = function(side)
				for _, state in { "Begin", "End" } do
					local k = a.keys[1]
					R.start(a.fn, a.ctx, name, R.enum("UserInputState", state), input("Keyboard", kind(k) == "EnumItem" and k.Name or nil, state))
					advance(0.1)
				end
			end }
		end
	end
	local uis = R.open("UserInputService")
	local from = listens(uis, { "InputBegan", "InputEnded" }, side)
	if from then
		for _, k in keysInCode() do
			if not used["key" .. k] then
				used["key" .. k] = true
				return { kind = "key", name = k, at = from, run = function(side)
					side.keys = { [R.enum("KeyCode", k)] = true }
					R.emit(uis, "InputBegan", side, input("Keyboard", k), false)
					advance(0.1)
					side.keys = {}
					R.emit(uis, "InputEnded", side, input("Keyboard", k, "End"), false)
				end }
			end
		end
		if not used.mouse then
			used.mouse = true
			return { kind = "key", name = "MouseButton1", at = from, run = function(side)
				R.emit(uis, "InputBegan", side, input("MouseButton1"), false)
				advance(0.1)
				R.emit(uis, "InputEnded", side, input("MouseButton1", nil, "End"), false)
			end }
		end
	end
	if side.mouse and not used.mouseDown then
		local f = listens(side.mouse, { "Button1Down", "Button1Up" }, side)
		if f then
			used.mouseDown = true
			return { kind = "key", name = "Mouse.Button1Down", at = f, run = function(side)
				R.emit(side.mouse, "Button1Down", side)
				advance(0.1)
				R.emit(side.mouse, "Button1Up", side)
			end }
		end
	end
	local chat = listens(p, { "Chatted" })
	if chat and not used.chat then
		used.chat = true
		return { kind = "chat", name = "hello", at = chat, run = function(side)
			local p = side.player
			R.emit(p, "Chatted", nil, "hello", nil)
		end }
	end
	-- Products the game grants without offering them in this run, for example from a website or a hidden menu.
	local grant = R.open("MarketplaceService").__b
	grant = grant and grant.ProcessReceipt
	if grant and not used.products then
		used.products = true
		local own = R.scriptAt[string.match(grant.ctx.from or "", "^(.*):%d+$") or ""]
		local n = 0
		for id in string.gmatch(if own then own.__src.text else "", "%f[%w_](%d%d%d%d%d%d+)%f[^%w_]") do
			id = tonumber(id)
			if n < 2 and not R.products[id] then
				n += 1
				R.products[id] = grant.ctx.from
			end
		end
		-- Or they stand in a list of products in another script, with short test numbers sometimes.
		if n == 0 and not next(R.products) then
			for _, x in R.scriptAt do
				for list in string.gmatch(x.__src.text, "[Pp]roducts?%w*%s*=%s*(%b{})") do
					for id in string.gmatch(list, "%f[%w_](%d%d%d+)%f[^%w_]") do
						id = tonumber(id)
						local key = string.find(list, `%[%s*{id}%s*%]`) or string.find(list, `[Ii][Dd]%w*%s*=%s*{id}%f[%D]`) or string.find(list, `=%s*{id}%f[%D]`) and not string.find(list, "%[%s*%d+%s*%]")
						if n < 2 and key and not R.products[id] then
							n += 1
							R.products[id] = grant.ctx.from
						end
					end
				end
			end
		end
		-- A handler that asks for no number at all pays for any product.
		if n == 0 and not next(R.products) and own and not string.find(own.__src.text, "ProductId", 1, true) then
			R.products[1234567] = grant.ctx.from
		end
	end
	for id, at in R.products do
		if not used["product" .. id] then
			used["product" .. id] = true
			return { kind = "purchase", name = tostring(id), at = at, run = function(side)
				local p = side.player
				local mp = R.open("MarketplaceService")
				local cb = mp.__b and mp.__b.ProcessReceipt
				if not cb then
					report.noReceipt = at
					return
				end
				local receipt = { PlayerId = p.UserId, PlaceIdWherePurchased = 1818, PurchaseId = "purchase-" .. id, ProductId = id, CurrencySpent = 100, CurrencyType = R.G.Enum.CurrencyType.Robux }
				local before = numbersOf(p)
				local answer
				R.start(function()
					answer = cb.fn(table.clone(receipt))
				end, cb.ctx)
				advance(1.5)
				local first = difference(before, numbersOf(p))
				-- Roblox sends a receipt again when the server closed before it was saved.
				local middle = numbersOf(p)
				R.start(function()
					cb.fn(table.clone(receipt))
				end, cb.ctx)
				advance(1.5)
				local again = difference(middle, numbersOf(p))
				table.insert(report.actions, { kind = "receipt", name = tostring(id), at = cb.ctx.from, answer = if answer == nil then "nil" else tostring(answer), changed = first, again = again })
			end }
		end
	end
	return nil
end
local function nextAction(side)
	wide = false
	local a = scan(side)
	if not a then
		wide = true
		a = scan(side)
		wide = false
	end
	return a
end
-- What an action did to the player's numbers: the best gain, and whether anything went down.
-- A number on the screen comes before one that only the server knows.
local function effect(before, after, only)
	local stat, most, cost, seen = nil, 0, false, false
	for k, d in difference(before, after) or {} do
		local shown = string.sub(k, 1, 1) ~= "~"
		if d[2] > d[1] and counts(k) and (not only or only(k)) and (shown and not seen or shown == seen and d[2] - d[1] > most) then
			stat, most, seen = k, d[2] - d[1], shown
		elseif d[2] < d[1] then
			cost = true
		end
	end
	return stat, most, cost
end
-- The leaderboard shows a copy of a number that the server keeps in a table. A copy that was right
-- once and then stays behind for ten seconds was forgotten somewhere.
local pairsOf = {}
report.stale = {}
local function copies(p)
	local out, behind = {}, {}
	for k, v in statesOf(p) do
		local leaf = string.lower(leafOf(k))
		behind[leaf] = if behind[leaf] == nil then v else "several"
	end
	for k, v in visibleOf(p) do
		local own = behind[string.lower(leafOf(k))]
		if (string.sub(k, 1, 12) == "leaderstats." or string.sub(k, 1, 1) == "@") and type(own) == "number" then
			out[k] = { v, own }
		end
	end
	return out
end
-- "Gems: 0" on the screen, seconds after joining, while the player has 460.
local function wrongTexts(side)
	local out, numbers = {}, {}
	for k, v in numbersOf(side.player) do
		numbers[string.lower(leafOf(k))] = { k, v }
	end
	for k, c in copies(side.player) do
		-- Two different numbers have this name, so a text can mean either.
		if c[1] ~= c[2] then
			numbers[string.lower(leafOf(k))] = nil
		end
	end
	local gui = find(side.player, "PlayerGui", side)
	for _, x in if gui then R.descendants(gui, side) else {} do
		if x.__n.name ~= "TextLabel" or type(x.__p.Text) ~= "string" or #x.__p.Text > 60 then
			continue
		end
		local word, amount = string.match(x.__p.Text, "^%s*(%a[%a ]*)%s*[:=]%s*(%d[%d,]*)%s*$")
		local own = word and numbers[string.lower(string.gsub(word, "%s+$", ""))]
		amount = amount and tonumber((string.gsub(amount, ",", "")))
		if own and amount and math.abs(own[2] - amount) >= 1 and shownOnScreen(x, side) then
			R.side = SERVER
			out[x] = { stat = own[1], text = x.__p.Text, real = own[2], at = x.__made and string.match(x.__made[2], "|(.+)$"), name = R.nameOf(x, side) }
		end
	end
	R.side = SERVER
	return out
end
local function follow(side, action)
	if side ~= first or R.attacking or R.outage then
		return
	end
	for k, c in copies(side.player) do
		local x = pairsOf[k] or { right = 0 }
		pairsOf[k] = x
		if math.abs(c[1] - c[2]) < 1 then
			x.right += if c[1] ~= 0 and c[1] ~= x.last then 1 else 0
			x.last, x.since = c[1], nil
		elseif not x.since then
			x.since, x.action, x.shown, x.real = R.time, action, c[1], c[2]
		elseif R.time - x.since > 10 and x.right > 1 and not report.stale[k] then
			report.stale[k] = { action = x.action, shown = x.shown, real = x.real }
		end
	end
end
-- Run an action and note which requests it sent and whether they changed anything.
local requestNames
local function act(a, side)
	local before, all = numbersOf(side.player), statesOf(side.player)
	R.sent = {}
	R.acting = true
	a.run(side)
	return before, function()
		R.acting = false
		local sent = R.sent or {}
		R.sent = nil
		local now = statesOf(side.player)
		moved(all, now)
		local after = numbersOf(side.player)
		local did = difference(before, after) ~= nil or difference(all, now) ~= nil
		-- The server's answer to the message is where the number was changed.
		local to = sent[1] and sent[1].x
		local answers = to and (if to.__n.name == "RemoteFunction" then to.__b and to.__b.OnServerInvoke and to.__b.OnServerInvoke.ctx.from else listens(to, { "OnServerEvent" }, SERVER))
		follow(side, { kind = a.kind, name = a.name, at = answers or a.at })
		local names, met = {}, {}
		for _, m in sent do
			m.args.did = m.args.did or did
			local known = type(m.first) == "string" and requestNames()[m.first]
			local id = if known then `{m.name}("{m.first}")` else m.name
			if not met[id] then
				met[id] = true
				table.insert(names, id)
			end
		end
		table.sort(names)
		a.group = `{a.at}|{a.fn or ""}|{table.concat(names, " ")}`
		return after
	end
end
-- An action that gave nothing at first and pays later pays for something the player did in between.
local function learn(a, before, after)
	local stat = effect(before, after)
	if stat and a.empty then
		a.late = true
	elseif not stat then
		a.empty = true
	end
end
local function play(side, most)
	local n = 0
	while n < most do
		if side.left then
			return
		end
		local a = nextAction(side)
		if not a and #untried(side) > 0 then
			local hidden = #untried(side)
			reopen(side, function()
				return #untried(side) < hidden
			end)
			a = nextAction(side)
		end
		if not a then
			return
		end
		n += 1
		R.action = `{a.kind} {a.name}`
		local before, done = act(a, side)
		advance(0.5, 1 / 30)
		local after = done()
		learn(a, before, after)
		table.insert(report.actions, { kind = a.kind, name = a.name, at = a.at, changed = difference(before, after) })
		if a.x then
			side.again = side.again or {}
			table.insert(side.again, a)
		end
		-- A player who died needs a moment to come back.
		local c = side.player.__p.Character
		local h = c and not c.__d and find(c, "Humanoid", SERVER)
		if not h or h.__dead then
			advance(R.service("Players").RespawnTime + 0.5, 1 / 10)
		end
	end
	report.moreToTry = true
end
local function linesRun()
	local n = 0
	for _, list in R.chunks do
		for _, f in list do
			for _, times in host.coverage(f) do
				if times > 0 then
					n += 1
				end
			end
		end
	end
	return n
end
-- Everything once isn't playing yet: whoever sells before finding something to sell never earns, and
-- without money no shop sells anything. So the same things are used again, round after round.
-- Every other round goes backwards, so that whatever has to happen first does. Of buttons made by one
-- line, such as "choose this seed", two rounds use the same one: who tries them all ends with the last.
-- `after` sees every action with what it changed and can end the round by returning true.
-- What broke and grew again is a new thing to use. What only cracks is hit until it breaks.
local function round(side, after)
	side.back = not side.back
	side.rounds = (side.rounds or 0) + 1
	local groups, list = {}, {}
	for _, a in side.again or {} do
		if a.kind == "button" then
			local g = a.group or a.at
			groups[g] = groups[g] or {}
			table.insert(groups[g], a)
		end
	end
	side.widest = 1
	for _, g in groups do
		side.widest = math.max(side.widest, #g)
	end
	for _, a in side.again or {} do
		local g = a.kind == "button" and groups[a.group or a.at]
		if not g or g[(side.rounds - 1) // 2 % #g + 1] == a then
			table.insert(list, a)
		end
	end
	side.dull = side.dull or {}
	local hit = {}
	for i = 1, #list do
		local a = list[if side.back then #list + 1 - i else i]
		if side.left then
			return
		end
		local x = a.x
		if x.__d then
			table.remove(side.again, table.find(side.again, a))
			used[a.key] = nil
			usedAt[a.at] = math.max((usedAt[a.at] or 0) - 1, 0)
			continue
		end
		R.action = `{a.kind} {a.name}`
		if a.kind == "button" or a.kind == "text" then
			local function shown()
				R.side = side
				local ok = shownOnScreen(x, side)
				R.side = SERVER
				return ok
			end
			if not shown() and not reopen(side, shown) then
				continue
			end
		elseif a.kind == "prompt" and not x.Enabled then
			continue
		end
		local before, done = act(a, side)
		advance(0.3, 1 / 20)
		if (a.kind == "click" or a.kind == "prompt") and not hit[a.at] and not side.dull[a.at] then
			hit[a.at] = true
			local n = 0
			while n < 12 and not side.left and not x.__d and (a.kind == "click" or x.Enabled) and not difference(before, numbersOf(side.player)) do
				n += 1
				a.run(side)
				advance(0.3, 1 / 20)
			end
			side.dull[a.at] = n == 12
		end
		local after_ = done()
		learn(a, before, after_)
		local change = difference(before, after_)
		if after and after(a, before) then
			return
		end
		if change and #report.actions < 200 then
			table.insert(report.actions, { kind = a.kind, name = a.name, at = a.at, changed = change, round = true })
		end
		local c = side.player.__p.Character
		local h = c and not c.__d and find(c, "Humanoid", SERVER)
		if not h or h.__dead then
			advance(R.service("Players").RespawnTime + 0.5, 1 / 10)
		end
	end
	R.action = nil
end
local function rise(before, after)
	for k, v in after do
		if v > (before[k] or 0) then
			return true
		end
	end
	return false
end
local function keepPlaying(side, most, pause, unseen)
	local lines, still = linesRun(), 0
	for i = 1, most do
		if side.left or #(side.again or {}) == 0 then
			return
		end
		local before = numbersOf(side.player)
		round(side)
		play(side, 6)
		advance(pause, 1 / 10)
		if not unseen then
			snapshot("round " .. i)
		end
		local now = linesRun()
		if now == lines and not rise(before, numbersOf(side.player)) then
			still += 1
		else
			still = 0
		end
		lines = now
		if still >= 2 * math.min(side.widest, 3) then
			return
		end
	end
end

---------------------------------------------------------------- experiments
-- The same thing on another player's screen, or in the world, where everybody uses the same one.
local function same(a, side)
	if a.kind ~= "button" then
		return a
	end
	local name = string.gsub(a.name, "^Players%.[^.]+", "Players." .. side.player.__p.Name)
	for _, x in R.descendants(find(side.player, "PlayerGui", SERVER), side) do
		if x.__n.isa.GuiObject and R.nameOf(x, SERVER) == name then
			return { kind = a.kind, name = name, at = a.at, x = x, run = function(who)
				pressAndLook(x, who)
			end }
		end
	end
	return nil
end
local function tools(side)
	local n = 0
	for _, where in { find(side.player, "Backpack", SERVER), side.player.__p.Character } do
		for _, x in if where.__d then {} else kids(where, SERVER) do
			if x.__n.name == "Tool" then
				n += 1
			end
		end
	end
	return n
end
-- Selling the same loot twice. A new player gets nothing for `a`. Then this player does one thing
-- after the other and tries `a` after each. If it pays once and then again and again, although the
-- player did nothing more, then what was paid for is still there. What the player bought may pay
-- forever, and so may a tool.
local seen = 0
local function paysAgain(a)
	seen += 1
	local guest = R.join("Guest" .. seen, 5000 + seen)
	advance(6, 1 / 20)
	look()
	local keptUsed, keptAt = used, usedAt
	used, usedAt = {}, {}
	local function pay()
		local t = not guest.left and same(a, guest)
		if not t or t.x.__d or a.kind == "prompt" and not t.x.Enabled then
			return nil, 0
		end
		local before = numbersOf(guest.player)
		t.run(guest)
		advance(0.4, 1 / 20)
		return effect(before, numbersOf(guest.player))
	end
	local function check(q, before)
		if guest.left or q.at == a.at and q.kind == a.kind then
			return guest.left
		end
		local _, _, cost = effect(before, numbersOf(guest.player))
		local had = guest.tools
		guest.tools = tools(guest)
		advance(1.1, 1 / 20)
		local stat, first = pay()
		if not stat then
			return false
		end
		if cost or guest.tools > (had or 0) or q.kind == "tool" or q.kind == "purchase" then
			return true
		end
		local start = numbersOf(guest.player)[stat] or 0
		advance(1.6, 1 / 20)
		if (numbersOf(guest.player)[stat] or 0) - start > first * 0.3 then
			return true
		end
		-- The pauses differ, so that something that fills up by itself pays different amounts.
		for _, pause in { 4, 1.6, 0 } do
			local s, more = pay()
			if s ~= stat or math.abs(more - first) > first * 0.01 then
				return true
			end
			advance(pause, 1 / 20)
		end
		-- One more of the same: does the payment follow what the player brings?
		local grows = false
		for _ = 1, 3 do
			if guest.left or q.x and (q.x.__d or q.kind == "prompt" and not q.x.Enabled) then
				break
			end
			q.run(guest)
			advance(1.6, 1 / 20)
			local s, more = pay()
			if s == stat and more > first * 1.01 then
				grows = true
				break
			end
			advance(6, 1 / 10)
		end
		table.insert(report.paid, { grows = grows, name = a.name, kind = a.kind, at = a.at, stat = stat, amount = first, after = q.name, how = q.kind })
		return true
	end
	guest.tools = tools(guest)
	local ok, err = pcall(function()
		if pay() then
			return
		end
		for _ = 1, 40 do
			local q = nextAction(guest)
			if not q then
				break
			end
			local before = numbersOf(guest.player)
			q.run(guest)
			advance(0.4, 1 / 20)
			if q.x then
				guest.again = guest.again or {}
				table.insert(guest.again, q)
			end
			if check(q, before) then
				return
			end
		end
		for _ = 1, 6 do
			local over = false
			round(guest, function(q, before)
				over = check(q, before)
				return over
			end)
			if over or guest.left or not guest.again then
				return
			end
			advance(8, 1 / 10)
		end
	end)
	used, usedAt = keptUsed, keptAt
	R.leave(guest)
	advance(4, 1 / 20)
	if not ok then
		error(err, 0)
	end
end

---------------------------------------------------------------- cheating
local function copyArgs(a)
	local out = { n = a.n }
	for i = 1, a.n do
		out[i] = R.deep(a[i])
	end
	out.before, out.did = a.before, a.did
	return out
end
-- Shown numbers first: the same number in a table of the server is then no news.
local function ordered(changes)
	local out = {}
	for stat, d in changes or {} do
		table.insert(out, { stat, d })
	end
	table.sort(out, function(a, b)
		local x, y = string.sub(a[1], 1, 1) == "~", string.sub(b[1], 1, 1) == "~"
		return if x ~= y then y else a[1] < b[1]
	end)
	return out
end
-- A negative price goes first: a shop that takes it once may say "already owned" afterwards.
local RANK = { level = true, lvl = true, rebirth = true, prestige = true, stage = true, rank = true }
local extreme = { 1e9, -1e9, 0 / 0 }
-- Variants of a real message with one value replaced.
local function variants(args)
	local out = {}
	local function add(label, change)
		local c = copyArgs(args)
		change(c)
		table.insert(out, { label = label, args = c })
	end
	local function dig(value, path, set, depth)
		if type(value) == "number" then
			for _, e in extreme do
				add(`{path} = {if e ~= e then "NaN" else string.format("%g", e)}`, function(c)
					set(c, e)
				end)
			end
		elseif type(value) == "table" and not kind(value) and not isUnknown(value) and depth < 3 then
			local n = 0
			for k, v in value do
				n += 1
				if n > 6 then
					break
				end
				dig(v, `{path}.{tostring(k)}`, function(c, e)
					local t = set(c)
					if type(t) == "table" then
						t[k] = if e == nil then t[k] else e
						return t[k]
					end
					return nil
				end, depth + 1)
			end
		end
	end
	for i = 1, args.n do
		dig(args[i], "argument " .. i, function(c, e)
			if e ~= nil then
				c[i] = e
			end
			return c[i]
		end, 0)
	end
	-- Text that isn't text. The name of the request itself comes first and is checked by itself.
	for i = args.n, math.max(1, args.n - 2), -1 do
		if type(args[i]) == "string" then
			add(`argument {i} = a table`, function(c)
				c[i] = {}
			end)
		end
	end
	return out
end
-- The first purchase can close the door for the second. So a newcomer sends the changed
-- message before any honest one.
local function newcomer(x, args, name, place, send, old)
	local guest = R.join("Guest" .. 9000 + #report.exploits, 9000 + #R.clients)
	advance(4, 1 / 20)
	if guest.left then
		return
	end
	look()
	-- With money in the pocket, or every shop says no before it looks at the price.
	local stats = find(guest.player, "leaderstats", SERVER)
	for _, c in if stats then kids(stats, SERVER) else {} do
		if c.__n.name == "IntValue" or c.__n.name == "NumberValue" then
			c.Value = (c.__p.Value or 0) + 100000
		end
	end
	eachState(guest.player, function(stat, v, t, k)
		if has(leafOf(stat), MONEY) and not has(leafOf(stat), RANK) and v < 100000 then
			pcall(rawset, t, k, v + 100000)
		end
	end)
	local a = copyArgs(args)
	for i = 1, a.n do
		if a[i] == old then
			a[i] = guest.player
		end
	end
	local list = variants(a)
	-- The other way round than before: money taken without a check hides money given.
	for i = 1, #list - 1 do
		if string.find(list[i].label, "= 1e%+09$") and string.find(list[i + 1].label, "= %-1e%+09$") then
			list[i], list[i + 1] = list[i + 1], list[i]
		end
	end
	for _, v in list do
		local before = numbersOf(guest.player)
		send(x, v.args, 1, guest)
		for _, e in ordered(difference(before, numbersOf(guest.player))) do
			local stat, d = e[1], e[2]
			local gain = d[2] - d[1]
			if gain ~= gain or gain > 1e6 then
				table.insert(report.exploits, { remote = name, at = place, change = v.label, stat = stat, from = d[1], to = if gain ~= gain then "NaN" elseif d[2] == math.huge then "infinity" else d[2], usual = 0, real = true })
				R.leave(guest)
				return
			end
		end
	end
	R.leave(guest)
end
-- Requests that have a name in the code: on("Buy", 1, function ...), Actions.Buy = ..., ["Buy"] = function
local requestCache, requestCount
function requestNames()
	local ran = 0
	for _ in R.ran do
		ran += 1
	end
	if requestCache and requestCount == ran then
		return requestCache
	end
	local out = {}
	requestCache, requestCount = out, ran
	for path, x in R.scriptAt do
		-- A row of buttons on the client looks the same, but nothing there answers a request.
		if string.find(path, "^Starter") or string.find(path, "^ReplicatedFirst") or string.find(path, "^Players") then
			continue
		end
		local n = 0
		for line in string.gmatch(x.__src.text .. "\n", "(.-)\n") do
			n += 1
			local name = string.match(line, "[%w_][%.:]?[%w_]*%(%s*[\"']([%a_][%w_]*)[\"']%s*,.*function%s*%(") or string.match(line, "^%s*[%w_%.:]+%(%s*[\"']([%a_][%w_]*)[\"']%s*,[^\"'%(]*[%a_][%w_%.]*%s*%)%s*;?%s*$")
				or string.match(line, "^%s*%[[\"']([%a_][%w_]*)[\"']%]%s*=%s*function") or string.match(line, "^%s*([%a_][%w_]*)%s*=%s*function%s*%(") or string.match(line, "^%s*function%s+[%a_][%w_]*[%.:]([%a_][%w_]*)%s*%(%s*[pP]l")
			if name and not out[name] and R.ran[path] then
				out[name] = `{path}:{n}`
			end
		end
	end
	return out
end
local function openRemotes()
	local remotes = {}
	for _, x in R.descendants(R.game, SERVER) do
		local n = x.__n
		if n.isa.BaseRemoteEvent and listens(x, { "OnServerEvent" }, SERVER) or n.name == "RemoteFunction" and x.__b and x.__b.OnServerInvoke then
			table.insert(remotes, x)
		end
	end
	return remotes
end
local function attack(remotes, side, other)
	local p = side.player
	local newcomers = 0
	local named = requestNames()
	local function send(x, args, times, by)
		local p = if by then by.player else p
		for _ = 1, times or 1 do
			local a = R.packed(by or side, SERVER, unpack(args, 1, args.n))
			if x.__n.name == "RemoteFunction" then
				local cb = x.__b and x.__b.OnServerInvoke
				if cb then
					R.start(cb.fn, cb.ctx, p, unpack(a, 1, a.n))
				end
			else
				R.fire(R.sig(x, "OnServerEvent"), SERVER, p, unpack(a, 1, a.n))
			end
		end
		-- Longer than the usual pause a server asks for between two requests.
		advance(1.1, 1 / 10)
	end
	local jobs = {}
	for i, x in remotes do
		if i > 60 or side.left then
			break
		end
		local seen = R.seenArgs[x] or {}
		local real = #seen > 0
		if not real then
			seen = { { n = 1, 1 }, { n = 2, "test", 1 }, { n = 1, "test" }, { n = 0 } }
			if other and not other.left then
				table.insert(seen, 2, { n = 2, other.player, 1 })
			end
		else
			-- Who sent it is the player now, and whoever it named is the other one. Both may have left since.
			local now = {}
			for _, args in seen do
				local c = copyArgs(args)
				for i = 1, c.n do
					if R.isInstance(c[i]) and c[i].__n.name == "Player" then
						c[i] = if c[i] == args.by or not other or other.left then p else other.player
					end
				end
				table.insert(now, c)
			end
			seen = now
			local good, rest = {}, {}
			for _, a in seen do
				table.insert(if a.did then good else rest, a)
			end
			seen = table.move(rest, 1, #rest, #good + 1, good)
		end
		local handler = if x.__n.name == "RemoteFunction" then x.__b.OnServerInvoke.ctx.from else listens(x, { "OnServerEvent" }, SERVER)
		local remote = R.nameOf(x, SERVER)
		-- A remote that carries many requests: the names in the code are the ones the game sends.
		local known, carries, ahead = {}, false, 1
		for _, a in seen do
			if real and type(a[1]) == "string" and named[a[1]] then
				known[a[1]], carries = true, true
			end
		end
		if carries then
			-- One message of every request before the second of any.
			local first, rest, met = {}, {}, {}
			for _, a in seen do
				table.insert(if met[a[1]] then rest else first, a)
				met[a[1]] = true
			end
			seen, ahead = first, #first
			for _, a in rest do
				table.insert(seen, a)
			end
		end
		-- A number or a player in the message is what cheaters change first.
		local worth = 0
		for _, a in seen do
			for k = 1, a.n do
				worth = math.max(worth, if R.isInstance(a[k]) then 2 elseif type(a[k]) == "number" then 1 else 0)
			end
		end
		table.insert(jobs, { x = x, seen = seen, real = real, handler = handler, remote = remote, known = known, carries = carries, ahead = ahead, worth = worth, order = i, told = {} })
	end
	table.sort(jobs, function(a, b)
		if a.worth ~= b.worth then
			return a.worth > b.worth
		end
		return a.order < b.order
	end)
	-- One message of everything first, so that a run that ends early has seen every remote.
	for turn = 1, 2 do
	for _, job in jobs do
		if side.left then
			break
		end
		local x, seen, real, handler, remote, known, carries, told = job.x, job.seen, job.real, job.handler, job.remote, job.known, job.carries, job.told
		local place, name = handler, remote
		R.action = "message to " .. remote
		local most = math.min(#seen, if carries then 12 else 5)
		for s = if turn == 1 then 1 else job.ahead + 1, if turn == 1 then math.min(job.ahead, most) else most do
			if carries then
				told = {}
				local at = named[seen[s][1]]
				place, name = at or handler, if at then `{remote}("{seen[s][1]}")` else remote
			end
			-- The server gets back what it knew when the game sent this message. Whoever sells the last
			-- fish has none left to cheat with.
			local base = remember(p)
			if seen[s].before and seen[s].before.id == p.__p.UserId then
				restore(p, seen[s].before)
			end
			local start = remember(p)
			local before = numbersOf(p)
			-- What passes by itself in the same time is not the message's doing.
			advance(1.1, 1 / 10)
			local idle = difference(before, numbersOf(p)) or {}
			restore(p, start)
			before = numbersOf(p)
			send(x, seen[s])
			local fair = difference(before, numbersOf(p)) or {}
			restore(p, start)
			for _, v in variants(seen[s]) do
				before = numbersOf(p)
				send(x, v.args)
				for _, e in ordered(difference(before, numbersOf(p))) do
					local stat, d = e[1], e[2]
					local gain = d[2] - d[1]
					local usual = if fair[stat] then math.abs(fair[stat][2] - fair[stat][1]) else 0
					local passive = if idle[stat] then math.abs(idle[stat][2] - idle[stat][1]) else 0
					if (gain ~= gain or gain > math.max(1000, (usual + passive) * 50)) and not told[stat] and not (told["\0shown"] and string.sub(stat, 1, 1) == "~") then
						told[stat] = true
						told["\0shown"] = told["\0shown"] or string.sub(stat, 1, 1) ~= "~"
						table.insert(report.exploits, { remote = name, at = place, change = v.label, stat = stat, from = d[1], to = if d[2] ~= d[2] then "NaN" elseif math.abs(d[2]) == math.huge then "infinity" else d[2], usual = usual, real = real })
					end
				end
				restore(p, start)
			end
			if real and other and not other.left and not told["\0other"] then
				for a = 1, seen[s].n do
					if seen[s][a] == p then
						local c = copyArgs(seen[s])
						c[a] = other.player
						local b2, back = numbersOf(other.player), remember(other.player)
						send(x, c)
						local d = difference(b2, numbersOf(other.player))
						if d then
							told["\0other"] = true
							table.insert(report.exploits, { remote = name, at = place, change = `argument {a} = another player`, other = d, real = true })
							restore(other.player, back)
						end
						restore(p, start)
					end
				end
			end
			-- What costs something is a purchase, however often it is made.
			local costs = false
			for _, d in fair do
				costs = costs or d[2] < d[1]
			end
			if real and next(fair) and not costs and not told["\0spam"] then
				before = numbersOf(p)
				send(x, seen[s], 30)
				for _, e in ordered(difference(before, numbersOf(p))) do
					local stat, d = e[1], e[2]
					local one = if fair[stat] then fair[stat][2] - fair[stat][1] else 0
					if one > 0 and d[2] - d[1] >= one * 25 then
						told["\0spam"] = true
						table.insert(report.spam, { remote = name, at = place, stat = stat, one = one, thirty = d[2] - d[1] })
						break
					end
				end
			end
			restore(p, base)
		end
		if turn == 1 then
			continue
		end
		if real and (carries or not next(told)) and newcomers < 12 then
			for s = 1, math.min(#seen, if carries then 6 else 2) do
				local at = carries and named[seen[s][1]]
				local id = if at then `{remote}("{seen[s][1]}")` else remote
				local done = false
				for _, e in report.exploits do
					done = done or e.remote == id
				end
				if not done and #variants(seen[s]) > 0 then
					newcomers += 1
					newcomer(x, seen[s], id, at or handler, send, p)
				end
			end
		end
		-- Requests the server answers although the game never sent them in this run.
		if carries then
			local tries = 0
			for asked, at in named do
				if known[asked] or tries >= 12 or at == handler then
					continue
				end
				tries += 1
				local guesses = { { n = 2, asked, 1e9 }, { n = 2, asked, -1e9 }, { n = 3, asked, "test", 1e9 } }
				if other and not other.left then
					table.insert(guesses, { n = 3, asked, other.player, -1e9 })
					table.insert(guesses, { n = 3, asked, other.player, 1e9 })
				end
				for _, args in guesses do
					local before = numbersOf(p)
					send(x, args)
					local hit
					for _, e in ordered(difference(before, numbersOf(p))) do
						local stat, d = e[1], e[2]
						if d[2] - d[1] > 1e6 then
							hit = true
							table.insert(report.exploits, { remote = `{remote}("{asked}")`, at = at, change = `the number {string.format("%g", args[args.n])}`, stat = stat, from = d[1], to = d[2], usual = 0, real = false })
							break
						end
					end
					if hit then
						break
					end
				end
			end
		end
	end
	end
end

---------------------------------------------------------------- the rehearsal
local wants = {}
for _, n in options.phases or { "play", "measure", "wait", "again", "second", "respawn", "return", "outage", "early", "deeds", "away", "crowd", "attack", "cycles", "twice", "veteran", "traces", "comeback", "close" } do
	wants[n] = true
end
-- How many things of one name lie in one place of the world, a few times during the run.
local census
local function doing(name, f, share)
	if report.timeout or not wants[name] then
		return
	end
	return phase(name, f, share)
end
phase("start", function()
	R.later(0, function()
		R.startAll(R.service("Workspace"), SERVER)
		R.startAll(R.service("ServerScriptService"), SERVER)
		R.startAll(R.service("ReplicatedStorage"), SERVER)
	end, SERVER)
	-- Scripts that wait for something outside the project get it after three seconds. In the
	-- real place it is there at once, so the player joins after that.
	advance(if next(world.open or {}) then 5 else 2)
end)
-- Every value a number had in the first seconds after joining.
local function watchJoin(side, seconds, dt)
	local out = {}
	for _ = 1, seconds * 4 do
		advance(0.25, dt)
		for k, v in numbersOf(side.player) do
			out[k] = out[k] or {}
			out[k][v] = true
		end
	end
	return out
end
local started
-- What was there before anybody did something.
local places = {}
phase("join", function()
	first = R.join("Player1", 1001)
	look()
	for _, x in R.descendants(R.service("Workspace"), SERVER) do
		places[x] = true
	end
	started = watchJoin(first, 6)
	look()
	-- What a new player starts with. Seeing it again after coming back says nothing about the save.
	report.fresh = numbersOf(first.player)
end)
doing("play", function()
	play(first, options.actions or 60)
end, 0.3)
doing("measure", function()
	advance(0.3)
	R.cost, R.calls, R.traffic, R.changes, R.measuring = {}, {}, {}, {}, true
	host.sample(true)
	local steps = host.steps()
	local most, seconds, from = options.measure or 8, 0, host.now()
	repeat
		advance(0.1)
		seconds += 0.1
	until seconds > most - 0.05 or host.now() - from > limit * 0.15
	R.measuring = false
	host.sample(false)
	report.measure = { seconds = seconds, frames = math.round(seconds * 60), steps = host.steps() - steps, cost = R.cost, calls = R.calls, traffic = R.traffic, changes = R.changes, samples = host.samples() }
end)
R.saving = { since = host.now(), free = limit * 0.1 }
doing("wait", function()
	-- Loops that come round every few seconds don't show in a short measurement.
	R.cost, R.measuring = {}, "slow"
	local from = #R.saves
	advance(100, 1 / 10)
	R.measuring = false
	-- Saves of one player who only stands there.
	local writes = {}
	for i = from + 1, #R.saves do
		local at = R.saves[i].place
		writes[at] = (writes[at] or 0) + 1
	end
	report.writes = writes
	local slow = {}
	for key, c in R.cost do
		if c.runs > 1 and c.runs <= 100 and c.most >= 1000 then
			slow[key] = c
		end
	end
	report.slow = slow
	play(first, 12)
end)
local payers = {}
doing("again", function()
	local ok, err = pcall(keepPlaying, first, 12, 12)
	for _, a in first.again or {} do
		if a.late then
			table.insert(payers, a)
		end
	end
	if not ok then
		error(err, 0)
	end
end, 0.15)
-- The first player of a new visit tries everything once more. The list of what was tried stays as it is.
local function restart(side)
	local list = report.actions
	report.actions = {}
	look()
	used, usedAt, side.again = {}, {}, nil
	local ok, err = pcall(play, side, options.actions or 60)
	report.actions = list
	if not ok then
		error(err, 0)
	end
end
doing("second", function()
	second = R.join("Player2", 1002)
	advance(4, 1 / 30)
	look()
	play(second, 10)
	advance(40, 1 / 10)
end)
doing("respawn", function()
	if first.left then
		return
	end
	-- What grows while nobody dies isn't the respawn's doing.
	snapshot("quiet respawns")
	advance(R.service("Players").RespawnTime + 2, 1 / 20)
	snapshot("before respawns")
	for i = 1, 4 do
		local c = first.player.__p.Character
		local h = c and not c.__d and find(c, "Humanoid", SERVER)
		if h then
			R.side = SERVER
			h.Health = 0
		end
		advance(R.service("Players").RespawnTime + 2, 1 / 20)
		snapshot("respawn " .. i)
	end
end)
local function back()
	R.outage, R.attacking, R.side = false, false, SERVER
	if first.left then
		first = R.join("Player1", 1001)
		advance(4, 1 / 10)
	end
end
local function lastSaved()
	local out = {}
	for key, s in R.stores do
		out[key] = R.deep(s.__data)
	end
	return out
end
local function restoreSaved(saved)
	for id, data in saved do
		table.clear(R.stores[id].__data)
		for key, v in data do
			R.stores[id].__data[key] = v
		end
	end
end
local function mine(key)
	return string.find(key, "1001") or string.find(key, "Player1")
end
-- Saves of the first player since then. Somebody else who is still there is saved every minute too.
-- A game that never uses the player's id or name as the key gets all of them counted.
local function savesOf(since)
	local n, named = 0, false
	for i, s in R.saves do
		if mine(s.key) then
			named = true
			n += if i > since then 1 else 0
		end
	end
	return if named then n else #R.saves - since
end
-- Every number in the first player's saves, and whether all of it could be read. Some games pack the
-- save into one long text.
local function numbersSaved()
	local out, clear = {}, true
	local function take(v, depth)
		if type(v) == "number" then
			out[v] = true
		elseif type(v) == "string" then
			local n = tonumber(v)
			if n then
				out[n] = true
			elseif #v > 60 or string.find(v, "%d[^%d%s:%-/]+%d") then
				clear = false
			end
		elseif type(v) == "table" and not kind(v) and not isUnknown(v) and depth < 8 then
			for _, x in v do
				take(x, depth + 1)
			end
		elseif v ~= nil and type(v) ~= "boolean" then
			clear = false
		end
	end
	for _, s in R.stores do
		for key, v in s.__data do
			if mine(key) then
				take(v, 0)
			end
		end
	end
	return out, clear
end
-- Numbers that never reach the save on purpose, such as the money of one round.
local unsaved = {}
doing("return", function()
	if first.left then
		return
	end
	mend = back
	-- Give the player something to lose, then leave and come back. Something just earned is best,
	-- because a save that runs every minute didn't see it yet.
	local function earn()
		for _ = 1, 4 do
			local start, saves = numbersOf(first.player), #R.saves
			round(first)
			if first.left or #(first.again or {}) == 0 or rise(start, numbersOf(first.player)) and #R.saves == saves then
				return
			end
			advance(8, 1 / 10)
		end
	end
	earn()
	if first.left then
		return
	end
	local before, count = numbersOf(first.player), #R.saves
	local behind = {}
	for k, c in copies(first.player) do
		behind[k] = c[2]
	end
	R.side = SERVER
	local stats = find(first.player, "leaderstats", SERVER)
	for _, c in if stats then kids(stats, SERVER) else {} do
		if (c.__n.name == "IntValue" or c.__n.name == "NumberValue") then
			c.Value = (c.__p.Value or 0) + 4321
		end
	end
	-- Money that isn't on the leaderboard: in the server's table, with its copy in an attribute.
	local hidden = {}
	if not stats then
		eachState(first.player, function(name, v, t, k)
			if has(leafOf(name), MONEY) and v == v and math.abs(v) < 1e9 and #hidden < 3 and pcall(rawset, t, k, v + 4321) then
				table.insert(hidden, string.lower(leafOf(name)))
			end
		end)
		for k, v in first.player.__a or {} do
			if type(v) == "number" and table.find(hidden, string.lower(k)) then
				first.player:SetAttribute(k, v + 4321)
			end
		end
	end
	advance(1, 1 / 20)
	local had = numbersOf(first.player)
	if #R.saves > count then
		-- The save of the minute came right now and would hide a missing one.
		earn()
		if first.left then
			return
		end
		before = numbersOf(first.player)
		had = before
		for k, c in copies(first.player) do
			behind[k] = c[2]
		end
	end
	local saves = #R.saves
	R.leave(first)
	advance(4, 1 / 20)
	local leaving = savesOf(saves)
	local kept, clear = numbersSaved()
	first = R.join("Player1", 1001)
	look()
	local seen = watchJoin(first, 6, 1 / 20)
	look()
	local has = numbersOf(first.player)
	advance(2, 1 / 20)
	local early = wrongTexts(first)
	if next(early) then
		advance(6, 1 / 20)
		for x, now in wrongTexts(first) do
			if early[x] and early[x].text == now.text and early[x].real == now.real then
				report.texts = report.texts or {}
				table.insert(report.texts, now)
			end
		end
	end
	-- An amount that is in the save and that no new player ever has came from the save.
	local proof = {}
	for k, values in seen do
		for v in values do
			if v ~= 0 and kept[v] and not (started[k] and started[k][v]) then
				proof[k] = true
			end
		end
	end
	if clear and leaving > 0 then
		for k, v in had do
			unsaved[k] = not proof[k] and not kept[v] and not kept[before[k] or v] or nil
		end
	end
	-- An amount that was there right after joining and went down by itself, such as hunger, was saved.
	local fine = {}
	for k, v in before do
		fine[k] = v ~= 0 and seen[k] ~= nil and seen[k][v] ~= nil or nil
	end
	report.back = { fine = fine, behind = behind, had = had, has = has, before = before, proof = proof, clear = clear, saved = savesOf(saves), leaving = leaving, ever = #R.saves, stores = next(R.stores) ~= nil }
end)
-- One visit of the first player, with or without working data stores. Returns the player's numbers
-- soon after joining and whether the game kicked the player.
local function visit(down)
	R.outage = down
	first = R.join("Player1", 1001)
	advance(6, 1 / 10)
	look()
	local seen = numbersOf(first.player)
	advance(44, 1 / 10)
	local kicked = first.left
	R.outage = false
	if not kicked then
		advance(1, 1 / 20)
		R.leave(first)
	end
	advance(4, 1 / 20)
	return seen, kicked
end
doing("outage", function()
	if first.left or not next(R.stores) then
		return
	end
	mend = back
	R.leave(first)
	advance(4, 1 / 20)
	-- The same visit with working stores comes first. What a normal visit changes, such as a save
	-- lock that is taken and given back, is then the same before and after the failure.
	local had, locked = visit(false)
	if locked then
		-- Nothing failed, the player only left and came back. What follows would blame the outage for it.
		local by = R.kicked and R.kicked[#R.kicked]
		report.locked = by and by.place or "?"
		first = R.join("Player1", 1001)
		advance(6, 1 / 10)
		return
	end
	local before = lastSaved()
	local count = #R.saves
	local _, kicked = visit(true)
	local after = lastSaved()
	local writes = {}
	for i = count + 1, #R.saves do
		local s = R.saves[i]
		if mine(s.key) then
			table.insert(writes, { store = s.store, key = s.key, at = s.place, old = s.old, value = s.value, hard = s.hard })
		end
	end
	local kept = {}
	for id, data in before do
		for key, old in data do
			if mine(key) then
				local name = R.stores[id].__p.Name
				table.insert(kept, { store = name, key = key, old = old, value = after[id][key], at = R.removed[name .. "/" .. key] })
			end
		end
	end
	first = R.join("Player1", 1001)
	advance(6, 1 / 10)
	look()
	report.outage = { writes = writes, kept = kept, kicked = kicked and "kicked" or nil, had = had, has = numbersOf(first.player) }
end)
doing("cycles", function()
	snapshot("quiet visits")
	advance(7, 1 / 20)
	snapshot("before visits")
	for i = 1, 4 do
		local guest = R.join("Guest" .. i, 2000 + i)
		advance(5, 1 / 20)
		R.leave(guest)
		advance(2, 1 / 20)
		snapshot("visit " .. i)
	end
end)
-- A purchase can arrive before the player's data is there. Then the server has to ask for it again.
doing("early", function()
	local mp = R.open("MarketplaceService")
	local cb = mp.__b and mp.__b.ProcessReceipt
	local paid
	for _, a in report.actions do
		if a.kind == "receipt" and a.changed then
			paid = a
		end
	end
	if not cb or not paid then
		return
	end
	local function newcomerWith(userId, buys)
		local guest = R.join("Buyer" .. userId, userId)
		local answer
		if buys then
			R.start(function()
				answer = cb.fn({ PlayerId = userId, PlaceIdWherePurchased = 1818, PurchaseId = "early-" .. userId, ProductId = tonumber(paid.name), CurrencySpent = 100, CurrencyType = R.G.Enum.CurrencyType.Robux })
			end, cb.ctx)
		end
		advance(10, 1 / 20)
		look()
		local out = numbersOf(guest.player)
		R.leave(guest)
		advance(4, 1 / 20)
		return out, answer
	end
	local without = newcomerWith(3001, false)
	local with, answer = newcomerWith(3002, true)
	if answer ~= nil and string.find(tostring(answer), "PurchaseGranted") and not difference(without, with) then
		report.early = { name = paid.name, at = cb.ctx.from }
	end
end)
---------------------------------------------------------------- what every action does
-- A newcomer with a full purse uses everything once and everything that changed is written down.
-- After that each action is tried again from known states: without money, with exactly enough, with
-- one coin less, with the highest level, many times in a row. What a game means to do nobody can
-- know here, so most of this is a list to read. Only contradictions become problems.
local deeds = {}
do
	local PURSE, FULL = {}, 1e6
	for word in string.gmatch("balance bank buck candy cash coin credit crystal currency diamond dollar gem gold jewel money ruby shard soul ticket token wallet", "%a+") do
		PURSE[word] = true
	end
	local OWNER = { owner = true, owned = true, claimed = true, tenant = true, occupant = true }
	-- A board of the best players names them on purpose.
	local FAME = { top = true, best = true, winner = true, champion = true, king = true, record = true, last = true, name = true }
	local BOUND = { max = true, size = true, limit = true, capacity = true, slots = true, slot = true, space = true, storage = true, cap = true }
	local PASSING = { "second", "%d%s*s%f[%A]", "%d%s*sec", "minute", "%d%s*min", "%d%s*m%f[%A]", "potion", "boost", "double", "temporar", "%f[%w]x%d", "%d+x%f[%A]" }
	local function plain(v)
		local t = type(v)
		return t == "number" or t == "string" or t == "boolean"
	end
	-- Everything the server knows about a player, one entry per value. Lists count, moments in time
	-- become the seconds until then.
	local function stateOf(p)
		local out, n = {}, 0
		local function put(path, v, key)
			if type(v) == "string" then
				out[path] = string.sub(v, 1, 60)
			elseif type(v) == "number" and has(tostring(key or path), CLOCK) and (v > 1e9 and math.abs(v - R.clock()) < 4e7 or v > 900 and math.abs(v - R.time - 1000) < 4e5) then
				local ahead = if v > 1e9 then v - R.clock() else v - R.time - 1000
				if ahead > 0.5 then
					out["^" .. path] = math.floor(ahead + 0.5)
				end
			elseif v ~= v then
				out[path] = "NaN"
			else
				out[path] = v
			end
		end
		local ids, met = idsOf(p), {}
		local function take(t, path, depth)
			if met[t] or depth > 6 then
				return
			end
			met[t] = true
			local size = #t
			if size > 0 or depth > 0 and next(t) == nil then
				-- A list with a hole in it still has its old length.
				local there = 0
				for i = 1, math.min(size, 800) do
					there += if rawget(t, i) ~= nil then 1 else 0
				end
				out[path .. "#"] = there
			end
			for k, v in next, t do
				n += 1
				if n > 800 then
					return
				end
				if type(k) == "number" and k >= 1 and k <= size then
					continue
				end
				local name = `{path}.{if type(k) == "string" or type(k) == "number" then k else "?"}`
				if plain(v) then
					put(name, v, k)
				elseif type(v) == "table" and not kind(v) and not isUnknown(v) then
					take(v, name, depth + 1)
				end
			end
		end
		for _, c in containers do
			local v = rawget(c.t, ids[c.how])
			if plain(v) then
				put("~" .. c.name, v)
			elseif type(v) == "table" and not kind(v) and not isUnknown(v) then
				take(v, "~" .. c.name, 0)
			end
		end
		local function walk(x, prefix, depth)
			for _, c in kids(x, SERVER) do
				local isa, name = c.__n.isa, c.__p.Name
				if isa.LayerCollector or depth == 0 and (name == "PlayerGui" or name == "PlayerScripts" or name == "StarterGear") then
					continue
				end
				if c.__n.name == "Tool" then
					out["+" .. name] = (out["+" .. name] or 0) + 1
				elseif isa.ValueBase then
					local v = c.Value
					if plain(v) then
						put(prefix .. name, v, name)
					end
				end
				if c.__k and #c.__k > 0 and depth < 4 and c.__n.name ~= "Tool" then
					walk(c, prefix .. name .. ".", depth + 1)
				end
			end
		end
		walk(p, "", 0)
		for k, v in p.__a or {} do
			if plain(v) then
				put("@" .. k, v, k)
			end
		end
		local c = p.__p.Character
		if c and not c.__d then
			for _, x in kids(c, SERVER) do
				if x.__n.name == "Tool" then
					out["+" .. x.__p.Name] = (out["+" .. x.__p.Name] or 0) + 1
				end
			end
			for k, v in c.__a or {} do
				if plain(v) then
					put("*@" .. k, v, k)
				end
			end
			local h = find(c, "Humanoid", SERVER)
			if h then
				for _, k in { "WalkSpeed", "JumpPower", "JumpHeight", "MaxHealth", "Health" } do
					out["*" .. k] = h[k]
				end
			end
		end
		return out
	end
	local function between(a, b)
		local out = {}
		for k, v in b do
			if a[k] ~= v then
				out[k] = { a[k], v }
			end
		end
		for k, v in a do
			if b[k] == nil then
				out[k] = { v, nil }
			end
		end
		return out
	end
	-- A table without an entry for anybody can't be recognised, so what was seen once stays known.
	local met = {}
	local function relook()
		look()
		for _, c in containers do
			met[c.t] = c
		end
		containers = {}
		for _, c in met do
			table.insert(containers, c)
		end
	end
	local function keep(p)
		return { all = remember(p), state = stateOf(p) }
	end
	-- Puts the player back into a known state. Things that were built stay, so that is no perfect undo.
	local function bring(p, s)
		restore(p, s.all)
		local ids, had = idsOf(p), {}
		for _, c in s.all.list do
			had[c.t] = true
		end
		for t, c in met do
			if not had[t] and plain(rawget(t, ids[c.how])) then
				pcall(rawset, t, ids[c.how], nil)
			end
		end
		local old = R.side
		R.side = SERVER
		local now = stateOf(p)
		for k, v in now do
			local first, name = string.sub(k, 1, 1), string.sub(k, 2)
			local was = s.state[k]
			if was == v then
				continue
			elseif first == "@" then
				p:SetAttribute(name, was)
			elseif first == "+" and (was or 0) < v then
				local many = v - (was or 0)
				for _, where in { find(p, "Backpack", SERVER), p.__p.Character } do
					for _, x in if where and not where.__d then kids(where, SERVER) else {} do
						if many > 0 and x.__n.name == "Tool" and x.__p.Name == name then
							many -= 1
							R.destroy(x)
						end
					end
				end
			elseif first ~= "~" and first ~= "^" and first ~= "*" and was ~= nil and type(v) ~= "number" then
				local x = p
				for part in string.gmatch(k, "[^.]+") do
					x = x and find(x, part, SERVER)
				end
				if x and x.__n.isa.ValueBase then
					x.Value = was
				end
			end
		end
		for k, was in s.state do
			if string.sub(k, 1, 1) == "@" and now[k] == nil then
				p:SetAttribute(string.sub(k, 2), was)
			end
		end
		local c = p.__p.Character
		local h = c and not c.__d and find(c, "Humanoid", SERVER)
		if h and not h.__dead then
			for _, k in { "WalkSpeed", "JumpPower", "JumpHeight", "MaxHealth", "Health" } do
				local was = s.state["*" .. k]
				if was and h[k] ~= was then
					h[k] = was
				end
			end
		end
		R.side = old
	end
	-- Whether the server's tables name something as this player's: an entry of a list, or a key that isn't false.
	local function holds(p, name, except)
		local ids, met, found = idsOf(p), {}, false
		local function walk(t, path, depth)
			if found or met[t] or depth > 6 then
				return
			end
			met[t] = true
			for k, v in next, t do
				local at = `{path}.{if type(k) == "string" or type(k) == "number" then k else "?"}`
				if at == except then
					continue
				elseif k == name and v ~= false and v ~= 0 or v == name and type(k) == "number" then
					found = true
				elseif type(v) == "table" and not kind(v) and not isUnknown(v) then
					-- A list of things with a name each.
					if type(k) == "number" and (rawget(v, "name") == name or rawget(v, "Name") == name) then
						found = true
					end
					walk(v, at, depth + 1)
				end
			end
		end
		for _, c in containers do
			local v = rawget(c.t, ids[c.how])
			if type(v) == "table" and not kind(v) and not isUnknown(v) then
				walk(v, "~" .. c.name, 0)
			end
		end
		return found
	end
	-- One and the same table in the data of two players: what one of them gets, both have.
	local function sharedBetween(p, q)
		local a, b, out = idsOf(p), idsOf(q), {}
		local function walk(x, y, path, depth)
			if x == y then
				if not table.isfrozen(x) then
					table.insert(out, path)
				end
				return
			elseif depth > 4 then
				return
			end
			for k, v in next, x do
				local w = rawget(y, k)
				if type(k) == "string" and type(v) == "table" and type(w) == "table" and not kind(v) and not kind(w) and not isUnknown(v) and not isUnknown(w) then
					walk(v, w, `{path}.{k}`, depth + 1)
				end
			end
		end
		for _, c in containers do
			local v, w = rawget(c.t, a[c.how]), rawget(c.t, b[c.how])
			if type(v) == "table" and type(w) == "table" and not kind(v) and not kind(w) and not isUnknown(v) and not isUnknown(w) then
				walk(v, w, "~" .. c.name, 0)
			end
		end
		return out
	end
	-- Set every number that `want` picks, in the list of players and in the server's own tables.
	local function set(p, want, value)
		local old, any = R.side, false
		R.side = SERVER
		local function walk(x, prefix)
			for _, c in kids(x, SERVER) do
				local n = prefix .. c.__p.Name
				if (c.__n.name == "IntValue" or c.__n.name == "NumberValue") and want(n) then
					c.Value, any = value, true
				end
				if #c.__k > 0 and not c.__n.isa.GuiBase then
					walk(c, n .. ".")
				end
			end
		end
		walk(p, "")
		for k, v in p.__a or {} do
			if type(v) == "number" and want("@" .. k) then
				p:SetAttribute(k, value)
				any = true
			end
		end
		eachState(p, function(name, _, t, k)
			if want(name) then
				any = pcall(rawset, t, k, value) or any
			end
		end)
		R.side = old
		return any
	end
	local function isPurse(k)
		local leaf = leafOf(k)
		return has(leaf, PURSE) and not has(leaf, RANK) and not has(leaf, BOUND) and not has(leaf, CLOCK)
	end
	local function isRank(k)
		return has(leafOf(k), RANK) and not has(leafOf(k), PURSE)
	end
	local function isCounter(k)
		local leaf = leafOf(k)
		return not isPurse(k) and not isRank(k) and not has(leaf, BOUND) and not has(leaf, CLOCK)
	end
	local function sameLeaf(stat)
		local leaf = string.lower(leafOf(stat))
		return function(k)
			return string.lower(leafOf(k)) == leaf
		end
	end
	-- The words on a control, and what stands beside it when it is the only control there.
	local function textOf(x, side)
		local out = {}
		if not x or x.__d then
			return ""
		end
		if x.__n.name == "ProximityPrompt" then
			return `{x.ActionText} {x.ObjectText}`
		elseif not x.__n.isa.GuiObject then
			return ""
		end
		R.side = side
		local function take(top)
			for _, c in R.descendants(top, side) do
				local isText = c.__n.name == "TextLabel" or c.__n.name == "TextButton"
				if isText and c.Visible and type(c.Text) == "string" and c.Text ~= "" and #out < 6 then
					table.insert(out, string.sub(c.Text, 1, 90))
				end
			end
		end
		if (x.__n.name == "TextButton" or x.__n.name == "TextBox") and x.Text ~= "" then
			table.insert(out, string.sub(x.Text, 1, 90))
		end
		take(x)
		local up = R.parentOf(x, side)
		if up and up.__n.isa.GuiObject then
			local n = 0
			for _, c in R.descendants(up, side) do
				n += if c.__n.isa.GuiButton then 1 else 0
			end
			if n == 1 then
				take(up)
			end
		end
		R.side = SERVER
		return table.concat(out, " | ")
	end
	local function screen(side)
		local out = {}
		local gui = find(side.player, "PlayerGui", SERVER)
		R.side = side
		for _, x in if gui then R.descendants(gui, side) else {} do
			if (x.__n.name == "TextLabel" or x.__n.name == "TextButton") and type(x.Text) == "string" and x.Text ~= "" and shownOnScreen(x, side) then
				-- Labels often share one name, such as TextLabel.
				local name, n = R.nameOf(x, SERVER), 1
				while out[if n == 1 then name else `{name} ({n})`] do
					n += 1
				end
				out[if n == 1 then name else `{name} ({n})`] = string.sub(x.Text, 1, 90)
			end
		end
		R.side = SERVER
		return out
	end
	-- The work since the last call, by place. What also runs while nobody does anything isn't the action's.
	local always = {}
	local function count(on)
		R.cost, R.calls, R.traffic, R.changes, R.measuring = {}, {}, {}, {}, on
	end
	local function idles(m)
		for _, list in { m.cost or {}, m.calls or {}, m.traffic or {} } do
			for key in list do
				always[key] = true
			end
		end
	end
	local function counted()
		local w = { server = 0, client = 0, made = 0, sent = 0, bytes = 0, at = {} }
		local most = {}
		local function top(what, n, key)
			if n > (most[what] or 0) then
				most[what] = n
				w.at[what] = string.match(key, "([^|]+)$")
			end
		end
		for key, c in R.cost do
			if key ~= "?" and not always[key] then
				w[c.side] += c.steps
				top("steps", c.steps, key)
			end
		end
		for key, c in R.calls do
			if not always[key] and (string.find(key, "|Instance.new|", 1, true) or string.find(key, "|Clone|", 1, true)) then
				w.made += c.items
				top("made", c.items, key)
			end
		end
		for key, t in R.traffic do
			if not always[key] and string.sub(key, 1, 5) == "down|" then
				w.sent += t.calls
				w.bytes += t.bytes
				top("bytes", t.bytes, key)
			end
		end
		return w
	end
	-- Changes of the place by the server, without what belongs to a player.
	local function witness(f)
		local seen = {}
		R.witness = function(x, name, from, to)
			if (plain(from) or from == nil) and (plain(to) or to == nil) then
				local at = R.nameOf(x, SERVER)
				if string.sub(at, 1, 10) == "Workspace." then
					local key = at .. "." .. name
					seen[key] = { if seen[key] then seen[key][1] else from, to }
				end
			end
		end
		f()
		R.witness = nil
		local out, n = {}, 0
		for k, d in seen do
			if d[1] ~= d[2] then
				local own = false
				for _, c in R.clients do
					own = own or c.player and not c.left and string.sub(k, 11, 11 + #c.player.__p.Name) == c.player.__p.Name .. "."
				end
				if not own and n < 6 then
					n += 1
					out[k] = d
				end
			end
		end
		return out
	end
	-- The most that ever came in by itself while nobody did anything.
	local rates, ways = {}, {}
	local function without(d, idle)
		for k, rate in rates do
			local now = d[k]
			local by = now and type(now[1]) == "number" and type(now[2]) == "number" and now[2] - now[1]
			-- Hunger that only falls by itself doesn't explain why it went up.
			if by and math.abs(by) <= rate * 3 and ways[k] ~= -math.sign(by) then
				d[k] = nil
			end
		end
		-- What also comes in by itself makes the amount uncertain by that much.
		for k, v in d do
			if rates[k] and type(v[1]) == "number" and type(v[2]) == "number" then
				v.about = rates[k]
			end
		end
		for k, v in idle do
			local now = d[k]
			if not now then
				continue
			elseif type(v[1]) == "number" and type(v[2]) == "number" and type(now[1]) == "number" and type(now[2]) == "number" then
				-- What comes in by itself. A payment every few seconds can hit one of the two and miss the other.
				local own = now[2] - now[1] - (v[2] - v[1])
				d[k] = if math.abs(own) <= math.abs(v[2] - v[1]) * 2 then nil else { now[1], now[1] + own, about = math.abs(v[2] - v[1]) }
			else
				d[k] = nil
			end
		end
		return d
	end
	-- Moments in time that only came closer, and texts of a clock.
	local function settle(d)
		for k, v in d do
			if string.sub(k, 1, 1) == "^" and (v[2] == nil or type(v[1]) == "number" and v[2] <= v[1]) then
				d[k] = nil
			elseif d["^" .. k] or v[2] == nil and (string.sub(k, -1) == "#" or type(v[1]) == "number" and has(leafOf(k), CLOCK)) then
				d[k] = nil
			end
		end
		return d
	end
	local function quiet(p, seconds, dt)
		local before = stateOf(p)
		advance(seconds, dt)
		local d = settle(between(before, stateOf(p)))
		for k, v in d do
			-- Health that comes back is a player's own. Health that goes is hunger or a storm.
			if type(v[1]) == "number" and type(v[2]) == "number" and (string.sub(k, 1, 1) ~= "*" or k == "*Health" and v[2] < v[1]) then
				local way = math.sign(v[2] - v[1])
				rates[k] = math.max(rates[k] or 0, math.abs(v[2] - v[1]))
				ways[k] = if ways[k] == nil or ways[k] == way then way else 0
			end
		end
		return d
	end
	local function ready(a, side)
		local x = a.x
		if not x then
			return true
		elseif x.__d or a.kind == "prompt" and not x.Enabled then
			return false
		elseif a.kind ~= "button" and a.kind ~= "text" then
			return true
		end
		local function shown()
			R.side = side
			local ok = shownOnScreen(x, side)
			R.side = SERVER
			return ok
		end
		return shown() or reopen(side, shown)
	end
	local function alive(side)
		local c = not side.left and side.player.__p.Character
		local h = c and not c.__d and find(c, "Humanoid", SERVER)
		if not side.left and (not h or h.__dead) then
			advance(R.service("Players").RespawnTime + 0.5, 1 / 10)
		end
		return not side.left
	end
	local drift = {}
	-- What comes in by itself in a state that was only put together says nothing about the others.
	local usualRates, usualWays
	local function forgetRates()
		if usualRates then
			rates, ways = table.clone(usualRates), table.clone(usualWays)
		end
	end
	-- One use of an action: what changed for the player who did it.
	local function use(a, side, pause)
		if not alive(side) or not ready(a, side) then
			return nil
		end
		local p = side.player
		R.sent, R.acting = {}, true
		local before = stateOf(p)
		a.run(side)
		advance(pause or 0.4, 1 / 20)
		local d = without(settle(between(before, stateOf(p))), drift)
		local sent = R.sent or {}
		R.sent, R.acting = nil, false
		return d, #sent > 0 or a.kind ~= "button" and a.kind ~= "text" and a.kind ~= "key" and a.kind ~= "action"
	end
	-- The money an action took, and whether it gave something.
	local function bill(d)
		local stat, cost, other, up = nil, 0, false, nil
		for k, v in d or {} do
			local n = type(v[1]) == "number" and type(v[2]) == "number" and v[2] - v[1]
			-- A till that fills by itself and was emptied is no price.
			if n and n < 0 and isPurse(k) and not (v.about and -n <= v.about * 10) then
				if not stat or string.sub(stat, 1, 1) == "~" and string.sub(k, 1, 1) ~= "~" then
					stat, cost = k, -n
				end
			elseif not n or not isPurse(k) then
				other = true
			elseif n > 0 then
				up = if up and string.sub(up, 1, 1) ~= "~" then up else k
			end
		end
		return stat, cost, other, up
	end
	-- "Max = 10" in the settings of the thing whose name the number has, or a number of the player that names a bound.
	local function settingFor(leaf)
		local met, found = {}, nil
		local function walk(t, depth)
			if found or met[t] or depth > 5 then
				return
			end
			met[t] = true
			for k, v in next, t do
				if type(v) == "table" and not kind(v) and not isUnknown(v) then
					if k == leaf then
						for name, m in next, v do
							if type(name) == "string" and type(m) == "number" and m >= 1 and m <= 40 and string.find(string.lower(name), "^max") then
								found = { m, name }
							end
						end
					end
					walk(v, depth + 1)
				elseif type(v) == "number" and type(k) == "string" and v >= 1 and v <= 40 then
					local n = string.lower(k)
					if n == "max" .. string.lower(leaf) or n == "max" .. string.lower(leaf) .. "s" then
						found = { v, k }
					end
				end
			end
		end
		for _, entry in R.modules[SERVER] or {} do
			if type(entry.value) == "table" and not kind(entry.value) and not isUnknown(entry.value) then
				walk(entry.value, 0)
			end
		end
		return found
	end
	local function empty(d)
		return d == nil or next(d) == nil
	end
	local function numbersIn(text)
		local out = {}
		for n in string.gmatch(string.gsub(text, "(%d),(%d%d%d)", "%1%2"), "%d+%.?%d*") do
			table.insert(out, tonumber(n))
		end
		return out
	end

	-- The player whose name, id or object marks something as theirs. Anybody who was ever here counts.
	local function whose(x)
		local function player(v)
			for _, c in R.clients do
				local q = c.player
				if q and (v == q or v == q.__p.Name or v == q.__p.UserId or v == tostring(q.__p.UserId)) then
					return q
				end
			end
			return nil
		end
		for k, v in x.__a or {} do
			local q = (has(k, OWNER) or not has(k, FAME)) and player(v)
			if q then
				return q, k
			end
		end
		for _, c in kids(x, SERVER) do
			local q = c.__n.isa.ValueBase and has(c.__p.Name, OWNER) and c.Value ~= nil and player(c.Value)
			if q then
				return q, c.__p.Name
			end
		end
		return nil
	end
	local function ownerOf(x)
		local top = x
		while top and top ~= R.game do
			local q = whose(top)
			if q then
				return q
			end
			top = R.parentOf(top, SERVER)
		end
		return nil
	end

	local ticking = {}
	local function firstUses(tester, other, most)
		local p, list = tester.player, {}
		local early = screen(tester)
		drift = quiet(p, 2.2, 1 / 20)
		for name, now in screen(tester) do
			ticking[name] = early[name] ~= now or nil
		end
		for i = 1, most do
			if not alive(tester) then
				break
			end
			local a = nextAction(tester)
			if not a and #untried(tester) > 0 then
				local hidden = #untried(tester)
				reopen(tester, function()
					return #untried(tester) < hidden
				end)
				a = nextAction(tester)
			end
			if not a then
				break
			elseif a.kind == "purchase" then
				continue
			end
			R.action = `{a.kind} {a.name}`
			relook()
			local e = { kind = a.kind, name = a.name, at = a.at, text = textOf(a.x, tester) }
			local from = keep(p)
			count(true)
			local early = screen(tester)
			drift = quiet(p, 0.6, 1 / 20)
			idles(R)
			local before, view = stateOf(p), screen(tester)
			for name, now in view do
				ticking[name] = ticking[name] or early[name] ~= now or nil
			end
			local theirs = other and not other.left and stateOf(other.player)
			local saves = #R.saves
			count(true)
			R.sent, R.acting = {}, true
			e.world = witness(function()
				a.run(tester)
				advance(0.6, 1 / 30)
			end)
			local sent = R.sent or {}
			R.sent, R.acting = nil, false
			local work = counted()
			work.saves = #R.saves - saves
			count(false)
			e.work = work
			if tester.left then
				e.kicked = true
				table.insert(list, { a = a, e = e, from = from })
				break
			end
			e.first = without(settle(between(before, stateOf(p))), drift)
			if theirs and not other.left then
				e.other = settle(between(theirs, stateOf(other.player)))
				-- What everybody gets by itself, the second player gets too.
				for k in drift do
					e.other[k] = nil
				end
			end
			e.says = {}
			local n = 0
			local shown = screen(tester)
			for name, now in shown do
				if view[name] ~= now and n < 4 and not ticking[name] then
					n += 1
					e.says[name] = now
				end
			end
			-- "Knife: Rusty" that stays when the server has another knife.
			for k, v in e.first or {} do
				if type(v[1]) == "string" and type(v[2]) == "string" and #v[1] > 2 and not string.find(v[1], "%A") then
					for name, now in shown do
						local head = string.match(now, `^(%a+)%s*:%s*{v[1]}$`)
						if head and view[name] == now and string.lower(head) == string.lower(leafOf(k)) then
							e.stale = { name, now, v[2] }
						end
					end
				end
			end
			local asked, met = {}, {}
			for _, m in sent do
				local known = type(m.first) == "string" and requestNames()[m.first]
				local id = if known then `{m.name}("{m.first}")` else m.name
				if not met[id] and #asked < 4 then
					met[id] = true
					table.insert(asked, id)
				end
				if not e.server then
					local to = m.x
					e.server = known or (if to.__n.name == "RemoteFunction" then to.__b and to.__b.OnServerInvoke and to.__b.OnServerInvoke.ctx.from else listens(to, { "OnServerEvent" }, SERVER))
				end
			end
			e.asks = asked
			local touchesServer = #sent > 0 or a.kind ~= "button" and a.kind ~= "text" and a.kind ~= "key" and a.kind ~= "action"
			-- What it left behind is a situation of its own: a dish in the hand, a unit on the field.
			local after = not empty(e.first) and touchesServer and #list < 60 and keep(p) or nil
			for k, v in e.first or {} do
				if string.sub(k, 1, 1) == "~" and type(v[2]) == "string" and v[2] ~= "" then
					e.holds = e.holds or {}
					e.holds[k] = holds(p, v[2], k)
				end
			end
			table.insert(list, { a = a, e = e, from = from, after = after, live = touchesServer })
			deeds[#deeds + 1] = e
		end
		return list
	end

	-- Numbers that some player had once: goods that this one hasn't met yet.
	local function setPath(p, name, value)
		local ids = idsOf(p)
		for _, c in containers do
			local t, path = rawget(c.t, ids[c.how]), "~" .. c.name
			if type(t) == "table" and string.sub(name, 1, #path + 1) == path .. "." then
				local parts = string.split(string.sub(name, #path + 2), ".")
				for i = 1, #parts - 1 do
					t = type(t) == "table" and not kind(t) and rawget(t, parts[i])
				end
				if type(t) == "table" and not kind(t) and not isUnknown(t) and rawget(t, parts[#parts]) == nil then
					pcall(rawset, t, parts[#parts], value)
				end
			end
		end
	end
	local function known(state, want)
		return function(k)
			return want(k) and state[k] ~= nil
		end
	end
	-- Paid with money, or for money.
	local function withMoney(d)
		for k in d do
			if isPurse(k) then
				return true
			end
		end
		return false
	end
	local function probe(row, tester, other, base, ranks, scenes)
		local a, e, p = row.a, row.e, tester.player
		local function from(s, change)
			bring(p, s)
			if change then
				change()
			end
		end
		-- A server that asks for a pause between two requests gets one.
		local function try(s, change)
			forgetRates()
			from(s, change)
			drift = quiet(p, 0.7, 1 / 10)
			if change then
				change()
			end
			local d, sent = use(a, tester)
			return d, sent
		end
		if not ready(a, tester) then
			e.gone = true
			return
		end
		local fresh, sent = try(base)
		if fresh == nil then
			e.gone = true
			return
		elseif not sent then
			e.unsent = true
			return
		end
		e.base = fresh
		for k, v in fresh do
			if string.sub(k, 1, 1) == "~" and type(v[2]) == "string" and v[2] ~= "" then
				e.holds = e.holds or {}
				e.holds[k] = holds(p, v[2], k)
			end
		end
		-- The state in which it does something: a newcomer's, or the one it had when it was first used.
		local s = if not empty(fresh) then base elseif not empty(e.first) then row.from else nil
		if not s then
			local later = try(row.late)
			if not empty(later) then
				e.later, s = later, row.late
			end
			-- After each of the other actions, and with empty hands.
			for i, scene in scenes do
				if s or i > 8 then
					break
				elseif scene ~= row.after then
					later = try(scene)
					if not empty(later) then
						e.later, s = later, scene
					end
				end
			end
			if not s then
				bring(p, base)
				set(p, known(base.state, isCounter), 0)
				local bare = keep(p)
				later = try(bare)
				if not empty(later) then
					e.later, s = later, bare
				end
			end
		end
		local works = s and (if s == base then fresh elseif s == row.from then e.first else e.later)
		local hasMoney = false
		for k, v in base.state do
			hasMoney = hasMoney or type(v) == "number" and isPurse(k)
		end
		if not s then
			if hasMoney then
				local d = try(base, function()
					set(p, isPurse, 0)
				end)
				if not empty(d) then
					e.poor = d
				end
			end
			if empty(e.poor) then
				-- "2 iron, 1 glass": just that, or a little of everything.
				local named, any = {}, false
				for n, word in string.gmatch(string.lower(e.text), "(%d+)%s+(%a+)") do
					named[if #word > 3 then string.gsub(word, "s$", "") else word] = tonumber(n)
				end
				bring(p, base)
				for k in base.state do
					for word in wordsOf(leafOf(k)) do
						if named[word] and isCounter(k) then
							any = true
							set(p, function(x)
								return x == k
							end, named[word])
						end
					end
				end
				-- Copper that this player never had belongs where the coal is.
				local goods = {}
				for _, d in deeds do
					for k in d.first or {} do
						goods[k] = true
					end
				end
				for word, n in named do
					local list, there
					for k in base.state do
						there = there or wordsOf(leafOf(k))[word]
					end
					for k in if there then {} else goods do
						if string.sub(k, 1, 1) == "~" and isCounter(k) and string.find(k, "%..+%.") and not string.find(k, "[%d#]$") then
							for other in named do
								if wordsOf(leafOf(k))[other] then
									list = string.match(k, "^(.+%.)[^.]+$")
								end
							end
						end
					end
					if list then
						any = true
						setPath(p, list .. string.upper(string.sub(word, 1, 1)) .. string.sub(word, 2), n)
						setPath(p, list .. word, n)
					end
				end
				if not any then
					set(p, function(k)
						return isCounter(k) and base.state[k] ~= nil and base.state[k] < 5
					end, 5)
				end
				local some = keep(p)
				local d = try(some)
				if not empty(d) then
					e.later, s = d, some
				end
			end
			if not s and empty(e.poor) then
				local function plenty()
					set(p, isCounter, 1000)
					for name in moves do
						if string.sub(name, 1, 1) == "~" and isCounter(name) and not string.find(name, "%.%d+%.") and not string.find(name, "%.%d+$") then
							setPath(p, name, 1000)
						end
					end
				end
				bring(p, row.late)
				plenty()
				local many = keep(p)
				local d = try(many)
				if not empty(d) then
					e.plenty, s = d, many
				end
			end
			if not s and ranks and empty(e.poor) then
				for _, from in { base, row.late } do
					bring(p, from)
					set(p, known(from.state, isRank), 1000)
					local raised = keep(p)
					local d = try(raised)
					if not empty(d) then
						e.high, s = d, raised
						break
					end
				end
			end
			if not s then
				return
			end
			works = if not empty(e.later) then e.later elseif empty(e.plenty) then e.high else e.plenty
		end
		-- Something was used up and nothing came of it. Does it work with just what it takes?
		local eaten, gained = {}, false
		for k, v in works do
			if type(v[1]) == "number" and type(v[2] or 0) == "number" and (v[2] or 0) < v[1] then
				if isCounter(k) and string.sub(k, 1, 1) == "~" and string.sub(k, -1) ~= "#" then
					eaten[k] = v[1] - (v[2] or 0)
				end
			else
				gained = true
			end
		end
		if next(eaten) and not gained then
			local function just(less)
				bring(p, base)
				eachState(p, function(name, _, t, k)
					if eaten[name] then
						pcall(rawset, t, k, eaten[name] - (if name == less then 1 else 0))
					end
				end)
				-- What the player never had has no entry yet.
				for name, n in eaten do
					setPath(p, name, n - (if name == less then 1 else 0))
				end
				return keep(p)
			end
			local fit = just()
			local d = try(fit)
			local gives = false
			for k, v in d or {} do
				if eaten[k] and type(v[1]) == "number" and type(v[2]) == "number" and v[2] > v[1] then
					gives = false
					break
				end
				gives = gives or not (type(v[1]) == "number" and type(v[2] or 0) == "number" and (v[2] or 0) < v[1])
			end
			-- Food for somebody who isn't hungry changes nothing either. That is no loss of a thing.
			local had = 0
			for k, v in d or {} do
				if not eaten[k] and type(v[2]) == "number" and type(s.state[k]) == "number" and s.state[k] >= v[2] then
					had += 1
				end
			end
			if gives then
				if had > 0 then
					e.sated = true
				end
				e.fit, s, works = d, fit, d
				for name in eaten do
					local short, same = try(just(name)), false
					for k, v in short or {} do
						same = same or fit.state[k] ~= nil and works[k] ~= nil and not eaten[k] or works[k] ~= nil and works[k][2] == v[2] and not eaten[k]
					end
					if same then
						e.lacks = { name, eaten[name] }
					end
				end
			end
		end
		-- The same for somebody whose bag is full.
		if next(eaten) and gained and not withMoney(works) then
			bring(p, s)
			set(p, isCounter, 1000)
			for name in moves do
				if string.sub(name, 1, 1) == "~" and isCounter(name) and not string.find(name, "%.%d+%.") and not string.find(name, "%.%d+$") then
					setPath(p, name, 1000)
				end
			end
			local d = try(keep(p))
			local took, gave = false, false
			for k, v in d or {} do
				if eaten[k] then
					took = took or type(v[1]) == "number" and (v[2] or 0) < v[1]
				else
					gave = true
				end
			end
			if took and not gave and not e.fit then
				e.full = d
			end
		end
		row.works = s
		-- Selling one of ten: is it paid like one, or like ten?
		local only, others = next(eaten)
		if only and gained and not next(eaten, only) then
			local function sell(many)
				local d = try(s, function()
					set(p, function(k)
						return k == only
					end, many)
				end)
				local got = 0
				for k, v in d or {} do
					if isPurse(k) and type(v[1]) == "number" and type(v[2]) == "number" then
						got = math.max(got, v[2] - v[1])
					end
				end
				local used = d and d[only] and d[only][1] - (d[only][2] or 0) or 0
				return got, used
			end
			local g1, u1 = sell(2)
			local g2, u2 = sell(20)
			if g1 > 0 and g2 > 0 and u1 > 0 and u2 > 0 then
				e.sale = { stat = only, two = g1, usedTwo = u1, twenty = g2, usedTwenty = u2 }
			end
		end
		-- Does it do the same twice? Prizes by chance and prices that grow say nothing about a price.
		local stat, cost, gives, up = bill(works)
		-- An amount that isn't in the text may have a prize in it.
		local plainly = not stat
		for _, n in numbersIn(e.text) do
			plainly = plainly or n == cost
		end
		for _ = 1, if up or not plainly then 3 else 1 do
			local same = try(s)
			local stat2, cost2, _, up2 = bill(same)
			local loose = 1e-6 + 2 * math.max(stat and rates[stat] or 0, up and rates[up] or 0)
			if not e.varies and (stat ~= stat2 or math.abs(cost - cost2) > loose or up ~= up2 or up and math.abs((works[up][2] - works[up][1]) - (same[up][2] - same[up][1])) > loose) then
				e.varies = same or {}
			end
		end
		local steady = not e.varies
		-- Everything gone is a new beginning, not a price.
		local reset = stat and works[stat][2] == 0 and cost >= FULL / 2
		if stat and steady and not reset and not works[stat].about and gives then
			local mine = sameLeaf(stat)
			local function with(amount)
				return function()
					set(p, mine, amount)
				end
			end
			local function got(d)
				for k in d or {} do
					if not isPurse(k) then
						return true
					end
				end
				return false
			end
			e.exact = got((try(s, with(cost))))
			if cost >= 1 then
				e.short = got((try(s, with(if cost > 1 then cost - 1 else 0))))
			end
		elseif not stat and hasMoney then
			local d = try(s, function()
				set(p, isPurse, 0)
			end)
			if empty(d) then
				e.needs = true
			end
		end
		if ranks and steady and s ~= base and empty(e.high) or ranks and steady and s == base then
			local own = false
			for k in works do
				own = own or isRank(k)
			end
			if not own then
				local d = try(s, function()
					set(p, known(s.state, isRank), 1000)
				end)
				e.high = if empty(d) then false else nil
			end
		end
		-- "Catch 5 fish" that pays at three.
		local prize = up
		for k, v in works do
			if not prize and (not stat or reset) and type(v[2]) == "number" and v[2] > (type(v[1]) == "number" and v[1] or 0) and string.sub(k, 1, 1) ~= "^" and string.sub(k, 1, 1) ~= "*" then
				prize = k
			end
		end
		if prize and (not stat or reset) and not next(eaten) and steady and empty(e.base) and empty(e.first) then
			local gain = works[prize][2] - (works[prize][1] or 0)
			for _, n in numbersIn(e.text) do
				if n < 2 or n == gain or n ~= math.floor(n) or n > 1e6 or e.gate then
					continue
				end
				for k, v in s.state do
					if type(v) == "number" and v >= 1 and v == math.floor(v) and not isPurse(k) and not has(leafOf(k), BOUND) and not works[k] and string.sub(k, 1, 1) ~= "*" and string.sub(k, 1, 1) ~= "^" and not has(leafOf(k), CLOCK) and not string.find(k, "#$") then
						local mine = sameLeaf(k)
						local function at(value)
							local d = try(s, function()
								set(p, mine, value)
							end)
							return d and d[prize] ~= nil
						end
						if not at(0) then
							e.gate = { stat = k, says = n, early = at(n - 1), exact = at(n) }
							if e.gate.exact and works[k] == nil then
								bring(p, s)
								set(p, mine, n)
								advance(0.7, 1 / 10)
								use(a, tester)
								advance(1.2, 1 / 10)
								local more = use(a, tester)
								local still = stateOf(p)[k]
								e.gate.again = more ~= nil and more[prize] ~= nil and more[prize][2] > (more[prize][1] or 0) and still == n
							end
							break
						end
					end
				end
			end
		end
		-- A switch that goes one way only, and what one more of the same adds.
		if steady then
			local flips = if stat then nil else 0
			for k, v in works do
				flips = flips and (if type(v[1]) == "boolean" and type(v[2]) == "boolean" then flips + 1 else nil)
			end
			from(s)
			advance(0.7, 1 / 10)
			local seen = { stateOf(p) }
			use(a, tester)
			advance(1.2, 1 / 10)
			seen[2] = stateOf(p)
			e.text2 = if a.x then textOf(a.x, tester) else nil
			e.second = use(a, tester)
			for k, v in works do
				if type(v[2]) == "string" and string.sub(k, 1, 1) == "~" and stat then
					local n = 0
					for _, c in containers do
						local t = rawget(c.t, idsOf(p)[c.how])
						for _, x in if type(t) == "table" and not kind(t) and not isUnknown(t) then t else {} do
							if type(x) == "table" and not kind(x) and not isUnknown(x) then
								local same = 0
								for _, y in x do
									same += if y == v[2] then 1 else 0
								end
								n = math.max(n, same)
							end
						end
					end
					e.double = if n >= 2 then v[2] else e.double
				end
			end
			if flips and flips > 0 then
				-- The screen may not know the state that was put back, so its first word can be the old one.
				seen[3] = stateOf(p)
				advance(1.2, 1 / 10)
				use(a, tester)
				seen[4] = stateOf(p)
				e.returns = true
				for k in works do
					local turns = 0
					for i = 2, 4 do
						turns += if seen[i][k] ~= seen[i - 1][k] then 1 else 0
					end
					e.returns = e.returns and turns >= 2
				end
			end
		end
		-- Again and again, with everything it uses up filled in each time.
		local grows
		for k, v in works do
			local n = type(v[1]) == "number" and type(v[2]) == "number" and v[2] - v[1] or v[1] == nil and type(v[2]) == "number" and v[2]
			if n and n > 0 and not isPurse(k) and string.sub(k, 1, 1) ~= "^" and string.sub(k, 1, 1) ~= "*" and v[2] < 1000 and (not grows or string.sub(k, -1) == "#" or string.sub(grows, 1, 1) ~= "~") then
				grows = k
			end
		end
		if grows then
			from(s)
			local spent = {}
			for k, v in works do
				if type(v[1]) == "number" and type(v[2]) == "number" and v[2] < v[1] and string.sub(k, -1) ~= "#" then
					spent[k] = v[1]
				end
			end
			local n, stopped, refused = 0, false, 0
			local bound
			-- Only the money is made up here. An error that comes by chance is a real one.
			local real = s == base
			for k in spent do
				real = real and isPurse(k)
			end
			R.probing = not real
			while n < 45 and not tester.left do
				for k, v in spent do
					set(p, sameLeaf(k), if isPurse(k) then 1e12 else v)
				end
				local was = stateOf(p)[grows] or 0
				a.run(tester)
				advance(0.35, 1 / 20)
				local now = stateOf(p)[grows] or 0
				if now > was then
					n += 1
					refused = 0
				else
					refused += 1
					advance(1.2, 1 / 20)
					if refused >= 3 then
						stopped = true
						break
					end
				end
				if not bound and n >= 1 then
					local leaf = string.gsub(leafOf(grows), "#$", "")
					bound = settingFor(leaf) or false
				end
			end
			R.probing = true
			local after = stateOf(p)
			local reached = after[grows]
			e.many = { stat = grows, times = n, stopped = stopped, reached = reached }
			if bound then
				e.many.max, e.many.from = bound[1], bound[2]
			elseif stopped and type(reached) == "number" then
				for k, v in after do
					if type(v) == "number" and v == reached - 1 and v >= 3 and has(leafOf(k), BOUND) and s.state[k] == v then
						e.many.max, e.many.from = v, leafOf(k)
					end
				end
			end
		end
		-- What wears off, and when.
		local passing, promised = false, 0
		local words = string.lower(e.text)
		for _, w in e.says or {} do
			words ..= " | " .. string.lower(w)
		end
		for _, pattern in PASSING do
			passing = passing or string.find(words, pattern) ~= nil
		end
		for k in works do
			passing = passing or string.sub(k, 1, 1) == "*" and k ~= "*Health"
		end
		if passing and stat then
			for n, unit in string.gmatch(words, "(%d+)%s*(%a+)") do
				n = tonumber(n)
				if string.find(unit, "^s$") or string.find(unit, "^sec") then
					promised = math.max(promised, n)
				elseif string.find(unit, "^min") or unit == "m" then
					promised = math.max(promised, n * 60)
				end
			end
			local watched = math.min(math.max(promised * 1.5 + 5, 40), 400)
			-- Timers of the earlier tries run out first.
			advance(watched, 1 / 10)
			from(s)
			advance(0.7, 1 / 10)
			local start = stateOf(p)
			local d = use(a, tester)
			local back, left = {}, {}
			for k, v in d or {} do
				local first = string.sub(k, 1, 1)
				if not isPurse(k) and first ~= "^" and first ~= "+" and string.sub(k, -1) ~= "#" and k ~= "*Health" then
					left[k] = true
				end
			end
			if next(left) then
				local passed = 0.4
				while passed < watched and next(left) and not tester.left do
					advance(0.5, 1 / 10)
					passed += 0.5
					local now = stateOf(p)
					for k in left do
						if now[k] == start[k] or not now[k] and not start[k] then
							back[k], left[k] = passed, nil
						end
					end
				end
				local stays = {}
				for k in left do
					stays[k] = { start[k], stateOf(p)[k] }
				end
				e.lasts = { back = back, stays = stays, watched = watched, promised = promised }
				-- Twice in a row: the second one must not make the first one last for good.
				if next(back) and not tester.left then
					from(s)
					advance(0.7, 1 / 10)
					local begun = stateOf(p)
					use(a, tester)
					advance(1.2, 1 / 10)
					local twice = use(a, tester)
					if not empty(twice) then
						advance(watched * 2, 1 / 10)
						local now = stateOf(p)
						for k in back do
							if now[k] ~= begun[k] and (now[k] or begun[k]) then
								e.lasts.twice = e.lasts.twice or {}
								e.lasts.twice[k] = { begun[k], now[k] }
							end
						end
					end
				end
			end
		end
		-- Something that was sold or removed and is still in use.
		for k, v in works do
			if v[2] == nil and v[1] == true or v[2] == false and v[1] == true then
				local leaf = string.match(k, "([^.]+)$")
				from(s)
				for path, now in s.state do
					if type(now) == "string" and now ~= leaf and string.sub(path, 1, 1) == "~" then
						row.slots = row.slots or {}
						table.insert(row.slots, path)
					end
				end
				for path, now in s.state do
					if now == leaf and works[path] == nil then
						e.still = { path, leaf }
					end
				end
			end
		end
		-- A thing in the world that belongs to one player and works for another.
		if a.x and a.kind ~= "button" and a.kind ~= "text" then
			local owner = ownerOf(a.x)
			if owner and owner ~= p then
				e.foreign = true
			elseif owner and other and not other.left and alive(other) then
				from(s)
				local guest = keep(other.player)
				if base.rich then
					set(other.player, isPurse, FULL)
				end
				advance(0.7, 1 / 10)
				local b1, b2 = stateOf(p), stateOf(other.player)
				a.run(other)
				advance(0.4, 1 / 20)
				local d1, d2 = without(settle(between(b1, stateOf(p))), drift), without(settle(between(b2, stateOf(other.player))), drift)
				if not empty(d1) or not empty(d2) then
					e.stranger = { mine = d1, theirs = d2 }
				end
				bring(other.player, guest)
			end
		end
	end

	-- A list of everything a player can do, with what it does.
	doing("deeds", function()
		local saved = lastSaved()
		if not first.left then
			R.leave(first)
		end
		advance(4, 1 / 20)
		local before = lastSaved()
		local keptUsed, keptAt = used, usedAt
		used, usedAt = {}, {}
		local tester = R.join("Tester", 7001)
		mend = function()
			R.probing, R.attacking, R.witness, R.acting = false, false, nil, false
			count(false)
			R.side = SERVER
			used, usedAt = keptUsed, keptAt
			if not tester.left then
				R.leave(tester)
			end
			advance(4, 1 / 20)
			restoreSaved(before)
			first = R.join("Player1", 1001)
			advance(6, 1 / 20)
			restart(first)
		end
		advance(5, 1 / 20)
		look()
		report.deeds = deeds
		if tester.left then
			mend()
			return
		end
		local p = tester.player
		local other = second
		local base = keep(p)
		report.start = base.state
		local rich = set(p, isPurse, FULL)
		advance(0.2, 1 / 20)
		base = keep(p)
		base.rich = rich
		local ranks = false
		for k, v in base.state do
			ranks = ranks or type(v) == "number" and isRank(k)
		end
		relook()
		idles(report.measure or {})
		idles({ cost = report.slow })
		-- "Rope - 25 shells": what the controls ask for is money here, whatever it is called.
		local asked = {}
		for _, text in screen(tester) do
			for word in string.gmatch(string.lower(text), "%d%s+(%a+)") do
				word = if #word > 3 then string.gsub(word, "s$", "") else word
				asked[word] = (asked[word] or 0) + 1
			end
		end
		for k, v in base.state do
			if type(v) == "number" and string.sub(k, 1, 12) == "leaderstats." and not isPurse(k) and not isRank(k) then
				for word in wordsOf(leafOf(k)) do
					if (asked[word] or 0) >= 2 then
						PURSE[word] = true
						report.purses = report.purses or {}
						table.insert(report.purses, word)
					end
				end
			end
		end
		if report.purses then
			rich = set(p, isPurse, FULL)
			advance(0.2, 1 / 20)
			base = keep(p)
			base.rich = rich
		end
		if other and not other.left then
			report.shared = sharedBetween(p, other.player)
		end
		local list = firstUses(tester, other, options.actions or 45)
		R.action = nil
		if not tester.left then
			local late = keep(p)
			R.probing, R.attacking = true, true
			-- What came with the shopping may pay by itself now.
			for _ = 1, 12 do
				quiet(p, 1, 1 / 10)
			end
			usualRates, usualWays = table.clone(rates), table.clone(ways)
			local scenes = {}
			for _, row in list do
				row.e.first = without(row.e.first or {}, {})
				if row.after and not empty(row.e.first) and #scenes < 30 then
					table.insert(scenes, row.after)
				end
			end
			for _, row in list do
				if tester.left then
					break
				end
				if row.live then
					row.late = late
					row.e.probed = true
					probe(row, tester, other, base, ranks, scenes)
				end
			end
			-- "x2 power" and "double wood": does whatever brings power or wood bring more afterwards?
			for _, row in list do
				local e = row.e
				local text = string.lower(e.text or "")
				local word = string.match(text, "x%s?%d%s+(%a+)") or string.match(text, "%d%s?x%s+(%a+)") or string.match(text, "double%s+(%a+)") or string.match(text, "triple%s+(%a+)")
				local s = row.works
				if not word or not s or tester.left or not row.live then
					continue
				end
				bring(p, s)
				advance(0.7, 1 / 10)
				if empty(use(row.a, tester)) then
					continue
				end
				local after = keep(p)
				for _, source in list do
					if source == row or not source.works or e.same or tester.left then
						continue
					end
					local function raise(state)
						bring(p, state)
						-- Both with the hands that the source needs.
						set(p, isPurse, FULL)
						advance(0.7, 1 / 10)
						local was = stateOf(p)
						if not alive(tester) or not ready(source.a, tester) then
							return nil
						end
						source.a.run(tester)
						advance(0.4, 1 / 20)
						for k, v in between(was, stateOf(p)) do
							if wordsOf(leafOf(k))[word] and type(v[1] or 0) == "number" and type(v[2]) == "number" and v[2] > (v[1] or 0) then
								return v[2] - (v[1] or 0)
							end
						end
						return nil
					end
					local one = raise(s)
					local two = one and raise(after)
					if one and two then
						if math.abs(one - two) < 1e-6 then
							e.same = { word = word, by = one, source = source.e.name, text = source.e.text }
						else
							break
						end
					end
				end
			end
			-- Something in use can be sold: use each thing first, then sell it.
			for _, row in list do
				local e = row.e
				if e.still or not row.slots or tester.left then
					continue
				end
				for k, v in e.base and not empty(e.base) and e.base or e.first or {} do
					local leaf = v[1] == true and not v[2] and string.match(k, "([^.]+)$")
					if not leaf then
						continue
					end
					for _, user in list do
						local slot
						for path, c in user.e.first or {} do
							slot = if c[2] == leaf and type(c[1]) == "string" then path else slot
						end
						if not slot then
							for path, c in user.e.base or {} do
								slot = if c[2] == leaf and type(c[1]) == "string" then path else slot
							end
						end
						if slot and not e.still then
							bring(p, row.from)
							advance(0.7, 1 / 10)
							use(user.a, tester)
							if stateOf(p)[slot] == leaf then
								advance(0.7, 1 / 10)
								local sold = use(row.a, tester)
								if not empty(sold) and stateOf(p)[slot] == leaf and sold[k] then
									e.still = { slot, leaf }
								end
							end
						end
					end
				end
			end
			-- What was paid for with money that is saved has to be there the next time.
			if not tester.left and next(R.stores) then
				bring(p, late)
				advance(0.5, 1 / 10)
				for _, row in list do
					local e = row.e
					if not tester.left and row.live and empty(e.base) and empty(e.first) and type(e.high) == "table" and next(e.high) then
						set(p, known(late.state, isRank), 1000)
						set(p, isPurse, FULL)
						advance(0.7, 1 / 10)
						use(row.a, tester)
					end
				end
				local had = stateOf(p)
				R.leave(tester)
				advance(6, 1 / 20)
				tester = R.join("Tester", 7001)
				advance(6, 1 / 20)
				relook()
				if not tester.left then
					local has = stateOf(tester.player)
					local lost = {}
					for k, v in had do
						local root = string.match(k, "^~([^.]+)%.")
						if root and type(v) == "number" and type(has[k]) == "number" and has[k] < v and has[k] == base.state[k] and not isPurse(k) then
							lost[k] = { v, has[k] }
						elseif root and type(has[k]) ~= type(v) and v ~= false and v ~= 0 and v ~= "" or root and v == true and has[k] == false then
							lost[k] = { v, has[k] }
						end
					end
					report.lost = { gone = lost, had = had, has = has }
				end
			end
			R.probing, R.attacking = false, false
		end
		-- A place that is still taken by somebody who left runs out one day.
		if not tester.left then
			R.leave(tester)
		end
		advance(6, 1 / 20)
		for _, x in R.descendants(R.service("Workspace"), SERVER) do
			local q, key = whose(x)
			if q and places[x] and not report.reserved then
				local here = false
				for _, c in R.clients do
					here = here or c.player == q and not c.left
				end
				if not here then
					report.reserved = { name = R.nameOf(x, SERVER), key = key }
				end
			end
		end
		mend()
	end)

	-- How long somebody was away can pay. A month of it shouldn't pay thirty times a day.
	doing("away", function()
		if first.left or not next(R.stores) then
			return
		end
		R.leave(first)
		advance(4, 1 / 20)
		local saved, epoch = lastSaved(), R.epoch
		mend = function()
			for _, c in table.clone(R.clients) do
				if not c.left and c.player and c.player.__p.UserId == 1001 then
					R.leave(c)
				end
			end
			advance(4, 1 / 20)
			restoreSaved(saved)
			first = { left = true }
			back()
			restart(first)
		end
		local function after(days)
			restoreSaved(saved)
			R.epoch = epoch + days * 86400
			first = R.join("Player1", 1001)
			advance(5, 1 / 20)
			look()
			local out = numbersOf(first.player)
			R.leave(first)
			advance(4, 1 / 20)
			return out
		end
		local now, days, months = after(0), after(3), after(90)
		for k, v in now do
			local short, long = (days[k] or 0) - v, (months[k] or 0) - v
			if short > 0 and long >= short * 15 and counts(k) then
				report.away = { stat = k, three = short, ninety = long }
				if string.sub(k, 1, 1) ~= "~" then
					break
				end
			end
		end
		restoreSaved(saved)
		first = R.join("Player1", 1001)
		advance(6, 1 / 20)
		restart(first)
	end)

	-- The same quiet seconds with two and six players: what grows faster than they do?
	doing("crowd", function()
		local guests, thin = {}, R.saving
		R.saving = nil
		report.crowd = {}
		mend = function()
			R.saving = thin
			count(false)
			for _, g in guests do
				R.leave(g)
			end
			advance(4, 1 / 20)
		end
		local function here()
			local n = 0
			for _, c in R.clients do
				n += if c.left then 0 else 1
			end
			return n
		end
		local function count2()
			-- Frame events come at their full pace only while they are counted.
			R.saving = nil
			count(true)
			local seconds, from = 0, host.now()
			repeat
				advance(0.2, 1 / 30)
				seconds += 0.2
			until seconds > 3.1 or seconds > 1 and host.now() - from > limit * 0.025
			local cost, traffic = {}, {}
			for key, c in R.cost do
				if c.steps >= 20 * seconds then
					cost[key] = { steps = c.steps, runs = c.runs, side = c.side, kind = c.kind, wait = c.wait }
				end
			end
			for key, t in R.traffic do
				if string.sub(key, 1, 5) == "down|" then
					traffic[key] = t
				end
			end
			count(false)
			R.saving = thin
			return { players = here(), seconds = seconds, cost = cost, traffic = traffic }
		end
		for _, want in { 2, 6 } do
			while here() < want and #guests < 12 do
				table.insert(guests, R.join("Crowd" .. #guests + 1, 8001 + #guests))
				advance(0.2, 1 / 20)
			end
			advance(4, 1 / 20)
			table.insert(report.crowd, count2())
		end
		-- With the first number of players again. What got slower by itself says nothing about players.
		for i = #guests, 1, -1 do
			R.leave(guests[i])
			if here() <= report.crowd[1].players then
				break
			end
		end
		advance(4, 1 / 20)
		table.insert(report.crowd, count2())
		mend()
	end)
end
doing("attack", function()
	local remotes = openRemotes()
	report.remotes = #remotes
	if #remotes == 0 then
		return
	end
	-- What a changed message does to the save must not reach the checks that follow.
	local function again()
		if not first.left then
			R.leave(first)
		end
		advance(4, 1 / 20)
	end
	again()
	local before = lastSaved()
	first = R.join("Player1", 1001)
	advance(6, 1 / 20)
	look()
	mend = function()
		again()
		R.attacking = false
		restoreSaved(before)
		first = R.join("Player1", 1001)
		advance(6, 1 / 20)
		restart(first)
	end
	R.attacking = true
	attack(remotes, first, second)
	mend()
end)
-- What follows is extra and gets a quarter of the time. In a heavy game the end still needs some.
extra = math.min(host.now() - began + limit * 0.25, limit * 0.85)
doing("twice", function()
	local n = 0
	for _, a in payers do
		if n < 4 and not a.x.__d then
			n += 1
			paysAgain(a)
		end
	end
end, 0.12)
-- What a player made while playing should go with the player, unless it's meant to stay. When the
-- server also still holds the player's object minutes later, nobody cleaned up.
local traced, poorer
local function leaveTraces()
	traced = true
	-- The same places are counted with this player gone, after one more visit, and a minute later. What
	-- grows without the player as well is the game's own.
	local function count()
		local out = {}
		for _, x in R.descendants(R.service("Workspace"), SERVER) do
			if x.__by and x.__by ~= "?" then
				out[x.__by] = (out[x.__by] or 0) + 1
			end
		end
		return out
	end
	R.leave(first)
	advance(40, 1 / 4)
	local empty = count()
	first = R.join("Player1", 1001)
	advance(6, 1 / 20)
	restart(first)
	for _ = 1, 2 do
		round(first)
		if first.left then
			return
		end
		advance(1, 1 / 20)
	end
	local gone = setmetatable({ [first.player] = true }, { __mode = "k" })
	R.leave(first)
	advance(4, 1 / 20)
	R.forget(first)
	-- The lists the simulator keeps must not hold what the game let go.
	containers, R.sent = {}, nil
	used, usedAt, first = {}, {}, { left = true, absent = true }
	advance(117, 1 / 4)
	host.collect()
	local held = next(gone) ~= nil
	table.clear(gone)
	report.held = held
	if held then
		local after = count()
		advance(40, 1 / 4)
		local later = count()
		for at, n in after do
			-- Things from earlier visits can still stand there and leave no room for more.
			local more = if R.ambient[at] then n - (empty[at] or 0) else n
			if more > 0 and later[at] == n then
				report.left[at] = more
			end
		end
	end
end
-- Late in the game other code runs: the last level, the dearest item, the big numbers. Nobody plays that
-- long here, so the player's own save gets rich instead and the game loads it as always.
local function isRank(name)
	return has(leafOf(name), RANK)
end
doing("veteran", function()
	if first.left or not next(R.stores) then
		return
	end
	local numbers, wanted = numbersOf(first.player), {}
	for _, a in report.actions do
		for k, d in a.changed or {} do
			if d[2] < d[1] then
				wanted[k] = true
			end
		end
	end
	-- What is paid with, or else what the player collects. Not the bag, and not the level.
	local shown = {}
	for k in numbers do
		if string.find(k, "^leaderstats%.") and not isRank(k) then
			shown[k] = true
		end
	end
	-- Without a list of players on the screen, what the server calls money.
	if not next(shown) then
		for k in numbers do
			if string.sub(k, 1, 1) == "~" and has(leafOf(k), MONEY) and not isRank(k) then
				shown[k] = true
			end
		end
	end
	for k in wanted do
		if next(shown) and not shown[k] then
			wanted[k] = nil
		end
	end
	if not next(wanted) then
		wanted = shown
	end
	R.leave(first)
	advance(4, 1 / 20)
	local raised = false
	poorer = lastSaved()
	-- The save can call it something else than the player sees. Then it's the field that only ever
	-- held amounts the player really had.
	local had = {}
	for stat in wanted do
		had[stat] = { [numbers[stat] or 0] = true }
	end
	for _, a in report.actions do
		for k, d in a.changed or {} do
			if had[k] then
				had[k][d[1]], had[k][d[2]] = true, true
			end
		end
	end
	local function follows(path, stat)
		local first, changed
		for _, s in R.saves do
			local v = s.value
			if not mine(s.key) then
				continue
			end
			for _, k in path do
				v = if type(v) == "table" then v[k] else nil
			end
			if type(v) == "number" then
				if not had[stat][v] then
					return false
				end
				first = first or v
				changed = changed or v ~= first
			end
		end
		return changed
	end
	local function raise(t, path)
		for k, v in table.clone(t) do
			local at = table.clone(path)
			table.insert(at, k)
			if type(v) == "table" and not kind(v) and #path < 5 then
				raise(v, at)
			elseif type(v) == "number" then
				for stat in wanted do
					if tostring(k) == leafOf(stat) or v == numbers[stat] and v > 20 or follows(at, stat) then
						t[k], raised = 1e7, true
						break
					end
				end
			end
		end
	end
	for _, s in R.stores do
		for key, v in s.__data do
			if mine(key) and type(v) == "table" then
				raise(v, {})
			end
		end
	end
	first = R.join("Player1", 1001)
	advance(6, 1 / 20)
	look()
	local rich = false
	for stat in wanted do
		rich = rich or (numbersOf(first.player)[stat] or 0) >= 1e6
	end
	if raised and rich and not first.left then
		report.rich = true
		restart(first)
		keepPlaying(first, 4, 2, true)
		-- Who can buy everything leaves the most behind.
		if not first.left then
			leaveTraces()
		end
	end
end, 0.2)
doing("traces", function()
	if not first.left and not traced and #report.actions > 0 then
		leaveTraces()
	end
end, 0.1)
extra = false
if first.absent or poorer then
	doing("comeback", function()
		if not first.left then
			R.leave(first)
		end
		advance(4, 1 / 20)
		if poorer then
			restoreSaved(poorer)
		end
		first = R.join("Player1", 1001)
		advance(6, 1 / 20)
		restart(first)
	end, 0.1)
end
-- What was never used says more about the run than a percentage.
if first and not first.left then
	local names = {}
	for _, c in controls(first) do
		local name, key = R.nameOf(c.x, SERVER), keyOf(c.x, c.from)
		if not ever[key] and not names[key] then
			names[key] = true
			table.insert(if everAt[c.from] then report.untried else report.missed, name)
		end
	end
end
-- Roblox waits until every BindToClose function is done, 30 seconds at most. Then the server is gone,
-- together with every save that isn't finished.
doing("close", function()
	local before, earned
	for _ = 1, 3 do
		if first.left or not first.again then
			break
		end
		local saves
		before, saves = numbersOf(first.player), #R.saves
		round(first)
		earned = effect(before, numbersOf(first.player), function(k)
			return not unsaved[k]
		end)
		if #R.saves > saves then
			earned = nil
		end
		if earned then
			break
		end
		advance(5, 1 / 10)
	end
	-- A real save takes longer than an instant. A server that doesn't wait for it doesn't get it.
	R.shutting = true
	local count, done, waited = #R.saves, 0, 0
	for _, c in R.closing or {} do
		R.start(function()
			c.fn(R.enum("CloseReason", "RobloxMaintenance"))
			done += 1
		end, c.ctx)
	end
	for _, c in table.clone(R.clients) do
		R.leave(c)
	end
	repeat
		advance(0.1, 1 / 20)
		waited += 0.1
	until done >= #(R.closing or {}) or waited > 30
	if earned then
		report.closed = { stat = earned, saved = savesOf(count), handlers = #(R.closing or {}), at = R.closing and R.closing[1] and R.closing[1].ctx.from, waited = waited }
	end
	advance(5, 1 / 20)
end)

---------------------------------------------------------------- the report
local function listOf(t)
	local out = {}
	for _, v in t do
		table.insert(out, v)
	end
	table.sort(out, function(a, b)
		return (a.order or 0) < (b.order or 0)
	end)
	return out
end
report.errors = listOf(R.log.errors)
report.warnings = listOf(R.log.warnings)
report.stuck = {}
for _, s in R.stuck do
	if not s.over then
		table.insert(report.stuck, s)
	end
end
report.unsavable = R.unsavable
report.tags = { asked = R.askedTags, present = {} }
for tag, list in R.tags do
	if #list > 0 then
		table.insert(report.tags.present, tag)
	end
end
report.hints = {}
for id, name in R.hints do
	report.hints[id] = name or nil
end
-- What is there instead of a missing thing, also when a script made it.
report.near = {}
for full in R.missing do
	local at, name = R.game, nil
	for part in string.gmatch(full, "[^.]+") do
		at = if name == nil then at else at and find(at, name, SERVER)
		name = part
	end
	if at and at ~= R.game and name then
		local list = {}
		for i, x in kids(at, SERVER) do
			if i <= 200 then
				table.insert(list, x.__p.Name)
			end
		end
		report.near[full] = list
	end
end
report.missing, report.approx = R.missing, R.approx
report.kicked, report.teleports = R.kicked, R.teleports
report.time = R.time
report.prints = R.log.prints
report.lines = {}
for name, list in R.chunks do
	local hits = R.covered[name] or {}
	for _, f in list do
		for line, n in host.coverage(f) do
			hits[line] = (hits[line] or 0) + n
		end
	end
	local total, hit, cold = 0, 0, {}
	for line, n in hits do
		total += 1
		if n > 0 then
			hit += 1
		else
			table.insert(cold, line)
		end
	end
	table.sort(cold)
	report.lines[name] = { total = total, hit = hit, cold = cold }
end
report.never = {}
for path in R.scriptAt do
	if not R.ran[path] then
		table.insert(report.never, path)
	end
end
report.wall = host.now() - began
-- A change with nothing on one side would lose its place in a list.
local function pairsIn(d)
	local out = {}
	for k, v in d do
		out[k] = { from = v[1], to = v[2], about = v.about }
	end
	return out
end
if report.lost then
	report.lost.gone = pairsIn(report.lost.gone)
end
for _, e in deeds do
	for _, k in { "first", "other", "base", "world", "later", "poor", "varies", "plenty", "second", "fit", "full" } do
		e[k] = e[k] and pairsIn(e[k])
	end
	e.high = if type(e.high) == "table" then pairsIn(e.high) else e.high
	if e.stranger then
		e.stranger = { mine = pairsIn(e.stranger.mine or {}), theirs = pairsIn(e.stranger.theirs or {}) }
	end
	if e.lasts then
		e.lasts.stays = pairsIn(e.lasts.stays)
		e.lasts.twice = e.lasts.twice and pairsIn(e.lasts.twice)
	end
end
-- What can't be written as JSON stays out of the report.
local function clean(v, depth)
	if type(v) == "table" and not kind(v) and not isUnknown(v) then
		if depth > 12 then
			return "..."
		end
		local out = {}
		for k, x in v do
			out[k] = clean(x, depth + 1)
		end
		return out
	elseif type(v) == "number" and v ~= v then
		return "NaN"
	elseif type(v) == "number" and math.abs(v) == math.huge then
		return if v > 0 then 1e308 else -1e308
	elseif type(v) == "string" or type(v) == "number" or type(v) == "boolean" then
		return v
	end
	return if v == nil then nil else "?"
end
return host.encode(clean(report, 0))
