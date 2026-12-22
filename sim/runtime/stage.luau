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
local function numbersOf(p)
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
local report = { phases = {}, actions = {}, exploits = {}, spam = {}, snapshots = {}, version = 1, missed = {} }
local function phase(name, f, share)
	R.phase, R.action = name, nil
	local t, w = R.time, host.now()
	-- A slow game must not spend all the time on one part, or its slowness is never measured.
	stopAt = if share then math.min(limit, host.now() - began + limit * share) else limit
	local ok, err = pcall(f)
	if err == "\0time" and stopAt < limit and host.now() - began < limit then
		report.moreToTry = true
		ok = true
	end
	table.insert(report.phases, { name = name, seconds = R.time - t, wall = host.now() - w, stopped = not ok or nil })
	if not ok then
		if err == "\0time" then
			report.timeout = name
			return false
		end
		report.broken = { phase = name, error = tostring(err) }
	end
	R.side = SERVER
	return ok
end
local advance = R.advance
local first, second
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
				return c.ctx.from or "?"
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
local usedAt, used = {}, {}
local function fresh(x, from, limitPerPlace)
	local key = R.nameOf(x, SERVER) .. "|" .. from
	if used[key] then
		return false
	end
	if (usedAt[from] or 0) >= limitPerPlace then
		return false
	end
	used[key] = true
	usedAt[from] = (usedAt[from] or 0) + 1
	return true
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
		if not c.shown and not used[R.nameOf(c.x, SERVER) .. "|" .. c.from] and (usedAt[c.from] or 0) < 4 then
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
local function nextAction(side)
	local p = side.player
	local gui = find(p, "PlayerGui", SERVER)
	R.side = side
	local all = R.descendants(gui, side)
	R.side = SERVER
	for _, x in all do
		if x.__n.isa.GuiObject then
			local from = listens(x, pressed, side)
			if from and (x.__n.isa.GuiButton or x.Active) then
				R.side = side
				local ok = shownOnScreen(x, side)
				R.side = SERVER
				if ok and fresh(x, from, 4) then
					return { kind = "button", name = R.nameOf(x, SERVER), at = from, x = x, run = function()
						pressAndLook(x, side)
					end }
				end
			end
			if x.__n.name == "TextBox" then
				local f = listens(x, { "FocusLost" }, side)
				if f and fresh(x, f, 2) then
					return { kind = "text", name = R.nameOf(x, SERVER), at = f, x = x, run = function()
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
			if from and x.Enabled and fresh(x, from, 3) then
				return { kind = "prompt", name = R.nameOf(x, SERVER), at = from, x = x, run = function()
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
			if from and fresh(x, from, 3) then
				return { kind = "click", name = R.nameOf(x, SERVER), at = from, x = x, run = function()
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
		if fresh(t[1], t[2], 3) then
			local x = t[1]
			return { kind = "touch", name = R.nameOf(x, SERVER), at = t[2], x = x, run = function()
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
			return { kind = "tool", name = x.__p.Name, at = x.__p.Name, run = function()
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
			return { kind = "action", name = name, at = a.ctx.from, run = function()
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
				return { kind = "key", name = k, at = from, run = function()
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
			return { kind = "key", name = "MouseButton1", at = from, run = function()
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
			return { kind = "key", name = "Mouse.Button1Down", at = f, run = function()
				R.emit(side.mouse, "Button1Down", side)
				advance(0.1)
				R.emit(side.mouse, "Button1Up", side)
			end }
		end
	end
	local chat = listens(p, { "Chatted" })
	if chat and not used.chat then
		used.chat = true
		return { kind = "chat", name = "hello", at = chat, run = function()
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
	end
	for id, at in R.products do
		if not used["product" .. id] then
			used["product" .. id] = true
			return { kind = "purchase", name = tostring(id), at = at, run = function()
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
		local before = numbersOf(side.player)
		a.run()
		advance(0.5, 1 / 30)
		table.insert(report.actions, { kind = a.kind, name = a.name, at = a.at, changed = difference(before, numbersOf(side.player)) })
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
local function round(side)
	side.back = not side.back
	side.rounds = (side.rounds or 0) + 1
	local groups, list = {}, {}
	for _, a in side.again or {} do
		if a.kind == "button" then
			groups[a.at] = groups[a.at] or {}
			table.insert(groups[a.at], a)
		end
	end
	side.widest = 1
	for _, g in groups do
		side.widest = math.max(side.widest, #g)
	end
	for _, a in side.again or {} do
		local g = a.kind == "button" and groups[a.at]
		if not g or g[(side.rounds - 1) // 2 % #g + 1] == a then
			table.insert(list, a)
		end
	end
	for i = 1, #list do
		local a = list[if side.back then #list + 1 - i else i]
		if side.left then
			return
		end
		local x = a.x
		if x.__d then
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
		local before = numbersOf(side.player)
		a.run()
		advance(0.3, 1 / 20)
		local change = difference(before, numbersOf(side.player))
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
local function keepPlaying(side, most, pause)
	local lines, still, quiet = linesRun(), 0, nil
	for i = 1, most do
		if side.left or #(side.again or {}) == 0 then
			return
		end
		local before = numbersOf(side.player)
		round(side)
		play(side, 6)
		advance(pause, 1 / 10)
		snapshot("round " .. i)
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

---------------------------------------------------------------- cheating
local function copyArgs(a)
	local out = { n = a.n }
	for i = 1, a.n do
		out[i] = R.deep(a[i])
	end
	return out
end
-- A negative price goes first: a shop that takes it once may say "already owned" afterwards.
local extreme = { -1e9, 1e9, 0 / 0 }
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
	-- With money in the pocket, or every shop says no before it looks at the price.
	local stats = find(guest.player, "leaderstats", SERVER)
	for _, c in if stats then kids(stats, SERVER) else {} do
		if c.__n.name == "IntValue" or c.__n.name == "NumberValue" then
			c.Value = (c.__p.Value or 0) + 100000
		end
	end
	local a = copyArgs(args)
	for i = 1, a.n do
		if a[i] == old then
			a[i] = guest.player
		end
	end
	for _, v in variants(a) do
		local before = numbersOf(guest.player)
		send(x, v.args, 1, guest)
		for stat, d in difference(before, numbersOf(guest.player)) or {} do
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
local function requestNames()
	local out = {}
	for path, x in R.scriptAt do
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
local function attack(side, other)
	local p = side.player
	local newcomers = 0
	local named = requestNames()
	local remotes = {}
	for _, x in R.descendants(R.game, SERVER) do
		local n = x.__n
		if n.isa.BaseRemoteEvent and listens(x, { "OnServerEvent" }, SERVER) or n.name == "RemoteFunction" and x.__b and x.__b.OnServerInvoke then
			table.insert(remotes, x)
		end
	end
	report.remotes = #remotes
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
	local function restore(who, to)
		R.side = SERVER
		local function back(x, prefix)
			for _, c in kids(x, SERVER) do
				local v = to[prefix .. c.__p.Name]
				if v ~= nil and c.__n.isa.ValueBase then
					c.Value = v
				end
				if #c.__k > 0 and not c.__n.isa.GuiBase then
					back(c, prefix .. c.__p.Name .. ".")
				end
			end
		end
		back(who, "")
		for k, v in to do
			if string.sub(k, 1, 1) == "@" then
				who:SetAttribute(string.sub(k, 2), v)
			end
		end
	end
	for i, x in remotes do
		if i > 60 or side.left then
			break
		end
		local seen = R.seenArgs[x] or {}
		local real = #seen > 0
		if not real then
			seen = { { n = 0 }, { n = 1, 1 }, { n = 1, "test" }, { n = 2, "test", 1 } }
		end
		local handler = if x.__n.name == "RemoteFunction" then x.__b.OnServerInvoke.ctx.from else listens(x, { "OnServerEvent" }, SERVER)
		local remote = R.nameOf(x, SERVER)
		local place, name = handler, remote
		R.action = "message to " .. remote
		-- A remote that carries many requests: the names in the code are the ones the game sends.
		local known, carries = {}, false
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
			seen = first
			for _, a in rest do
				table.insert(seen, a)
			end
		end
		local told = {}
		for s = 1, math.min(#seen, if carries then 12 else 4) do
			if carries then
				told = {}
				local at = named[seen[s][1]]
				place, name = at or handler, if at then `{remote}("{seen[s][1]}")` else remote
			end
			local before = numbersOf(p)
			-- What passes by itself in the same time is not the message's doing.
			advance(1.1, 1 / 10)
			local idle = difference(before, numbersOf(p)) or {}
			before = numbersOf(p)
			send(x, seen[s])
			local fair = difference(before, numbersOf(p)) or {}
			restore(p, before)
			for _, v in variants(seen[s]) do
				before = numbersOf(p)
				send(x, v.args)
				for stat, d in difference(before, numbersOf(p)) or {} do
					local gain = d[2] - d[1]
					local usual = if fair[stat] then math.abs(fair[stat][2] - fair[stat][1]) else 0
					local passive = if idle[stat] then math.abs(idle[stat][2] - idle[stat][1]) else 0
					if (gain ~= gain or gain > math.max(1000, (usual + passive) * 50)) and not told[stat] then
						told[stat] = true
						table.insert(report.exploits, { remote = name, at = place, change = v.label, stat = stat, from = d[1], to = if d[2] ~= d[2] then "NaN" elseif math.abs(d[2]) == math.huge then "infinity" else d[2], usual = usual, real = real })
					end
				end
				restore(p, before)
			end
			if real and other and not other.left and not told["\0other"] then
				for a = 1, seen[s].n do
					if seen[s][a] == p then
						local c = copyArgs(seen[s])
						c[a] = other.player
						local b2 = numbersOf(other.player)
						send(x, c)
						local d = difference(b2, numbersOf(other.player))
						if d then
							told["\0other"] = true
							table.insert(report.exploits, { remote = name, at = place, change = `argument {a} = another player`, other = d, real = true })
							restore(other.player, b2)
						end
					end
				end
			end
			if real and next(fair) and not told["\0spam"] then
				before = numbersOf(p)
				send(x, seen[s], 30)
				for stat, d in difference(before, numbersOf(p)) or {} do
					local one = if fair[stat] then fair[stat][2] - fair[stat][1] else 0
					if one > 0 and d[2] - d[1] >= one * 25 then
						told["\0spam"] = true
						table.insert(report.spam, { remote = name, at = place, stat = stat, one = one, thirty = d[2] - d[1] })
					end
				end
				restore(p, before)
			end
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
					for stat, d in difference(before, numbersOf(p)) or {} do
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

---------------------------------------------------------------- the rehearsal
local wants = {}
for _, n in options.phases or { "play", "measure", "wait", "again", "second", "respawn", "return", "outage", "early", "attack", "cycles", "close" } do
	wants[n] = true
end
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
phase("join", function()
	first = R.join("Player1", 1001)
	advance(6)
	-- What a new player starts with. Seeing it again after coming back says nothing about the save.
	report.fresh = numbersOf(first.player)
end)
doing("play", function()
	play(first, options.actions or 60)
end, 0.3)
doing("measure", function()
	advance(0.3)
	R.cost, R.calls, R.traffic, R.measuring = {}, {}, {}, true
	host.sample(true)
	local steps = host.steps()
	local most, seconds, from = options.measure or 8, 0, host.now()
	repeat
		advance(0.1)
		seconds += 0.1
	until seconds > most - 0.05 or host.now() - from > limit * 0.15
	R.measuring = false
	host.sample(false)
	report.measure = { seconds = seconds, frames = math.round(seconds * 60), steps = host.steps() - steps, cost = R.cost, calls = R.calls, traffic = R.traffic, samples = host.samples() }
end)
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
doing("again", function()
	keepPlaying(first, 12, 12)
end, 0.15)
doing("second", function()
	second = R.join("Player2", 1002)
	advance(4, 1 / 30)
	play(second, 6)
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
local function lastSaved()
	local out = {}
	for key, s in R.stores do
		out[key] = R.deep(s.__data)
	end
	return out
end
local function usesStores()
	return #R.saves > 0
end
doing("return", function()
	if first.left then
		return
	end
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
	R.side = SERVER
	local stats = find(first.player, "leaderstats", SERVER)
	for _, c in if stats then kids(stats, SERVER) else {} do
		if (c.__n.name == "IntValue" or c.__n.name == "NumberValue") then
			c.Value = (c.__p.Value or 0) + 4321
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
	end
	local saves = #R.saves
	R.leave(first)
	advance(4, 1 / 20)
	local leaving = #R.saves - saves
	first = R.join("Player1", 1001)
	advance(6, 1 / 20)
	local has = numbersOf(first.player)
	advance(2, 1 / 20)
	report.back = { had = had, has = has, before = before, saved = #R.saves - saves, leaving = leaving, ever = #R.saves, stores = next(R.stores) ~= nil }
end)
-- One visit of the first player, with or without working data stores. Returns the player's numbers
-- soon after joining and whether the game kicked the player.
local function visit(down)
	R.outage = down
	first = R.join("Player1", 1001)
	advance(6, 1 / 10)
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
local function mine(key)
	return string.find(key, "1001") or string.find(key, "Player1")
end
doing("outage", function()
	if first.left or not next(R.stores) then
		return
	end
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
doing("attack", function()
	R.attacking = true
	attack(first, second)
	R.attacking = false
end)
doing("close", function()
	for _, c in R.closing or {} do
		R.start(c.fn, c.ctx)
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
-- What was never used says more about the run than a percentage.
if first and not first.left then
	local names = {}
	for _, c in controls(first) do
		local name = R.nameOf(c.x, SERVER)
		if not used[name .. "|" .. c.from] and (usedAt[c.from] or 0) == 0 and not names[name] then
			names[name] = true
			table.insert(report.missed, name)
		end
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
report.missing, report.approx = R.missing, R.approx
report.kicked, report.teleports = R.kicked, R.teleports
report.time = R.time
report.prints = R.log.prints
report.lines = {}
for name, list in R.chunks do
	local hits = {}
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
	elseif type(v) == "string" or type(v) == "number" or type(v) == "boolean" then
		return v
	end
	return if v == nil then nil else "?"
end
return host.encode(clean(report, 0))
