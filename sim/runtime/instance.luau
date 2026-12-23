-- Classes, instances, signals and the scheduler.
-- One tree serves every side. What a client creates or changes stays with that client, and it
-- can't see ServerStorage or ServerScriptService, as in a real game.
local host, R = host, RT
local G, kind, fail, shown = R.G, host.kind, host.fail, R.shown
local api = host.decode((...))

---------------------------------------------------------------- enums
R.enums = api.enums
local items, enumObjects = {}, {}
local itemMeta = { __kind = "EnumItem", __metatable = "The metatable is locked" }
itemMeta.__index = function(s, k)
	if k == "Name" then
		return rawget(s, "\0n")
	elseif k == "Value" then
		return rawget(s, "\0v")
	elseif k == "EnumType" then
		return enumObjects[rawget(s, "\0e")]
	elseif k == "IsA" then
		return function(_, n)
			return n == rawget(s, "\0e")
		end
	end
	fail(`{tostring(k)} is not a valid member of "Enum.{rawget(s, "\0e")}.{rawget(s, "\0n")}"`)
end
itemMeta.__newindex = function()
	fail("Enum items are read-only")
end
itemMeta.__tostring = function(s)
	return `Enum.{rawget(s, "\0e")}.{rawget(s, "\0n")}`
end
function R.enum(name, key)
	local all = items[name]
	if not all then
		if not api.enums[name] then
			return nil
		end
		all = { list = {} }
		items[name] = all
		for n, v in api.enums[name] do
			local item = setmetatable({ ["\0n"] = n, ["\0v"] = v, ["\0e"] = name }, itemMeta)
			all[n] = item
			all[v] = all[v] or item
			table.insert(all.list, item)
		end
		table.sort(all.list, function(a, b)
			return rawget(a, "\0v") < rawget(b, "\0v")
		end)
	end
	return if key == nil then all.list else all[key]
end
local enumMeta = { __kind = "Enum", __metatable = "The metatable is locked" }
enumMeta.__index = function(s, k)
	local name = rawget(s, "__name")
	local item = k ~= "list" and R.enum(name, k)
	if item then
		return item
	elseif k == "GetEnumItems" then
		return function()
			return table.clone(R.enum(name))
		end
	elseif k == "FromName" or k == "FromValue" then
		return function(_, v)
			return R.enum(name, v)
		end
	elseif name == "KeyCode" and k == "Unknown" then
		return R.enum(name, "None")
	end
	fail(`{tostring(k)} is not a valid member of "Enum.{name}"`)
end
enumMeta.__tostring = function(s)
	return rawget(s, "__name")
end
G.Enum = setmetatable({}, {
	__kind = "Enums",
	__metatable = "The metatable is locked",
	__index = function(_, k)
		if api.enums[k] then
			enumObjects[k] = enumObjects[k] or setmetatable({ __name = k }, enumMeta)
			return enumObjects[k]
		elseif k == "GetEnums" then
			return function()
				local all = {}
				for name in api.enums do
					table.insert(all, G.Enum[name])
				end
				return all
			end
		end
		fail(`{tostring(k)} is not a valid member of "Enum"`)
	end,
})
R.enumsReady()
for name in api.enums do
	enumObjects[name] = setmetatable({ __name = name }, enumMeta)
end

---------------------------------------------------------------- sides, threads and time
local SERVER = { name = "server" }
R.SERVER = SERVER
R.side = SERVER
R.time = 0
R.epoch = 1767225600
function R.clock()
	return R.epoch + R.time
end
-- What a thread belongs to: a side, the script that started it and the place that created it.
local ctxOf = setmetatable({}, { __mode = "k" })
R.ctxOf = ctxOf
local current = { side = SERVER }
R.current = function()
	return current
end
R.engine = current
local ready, deferred, timed, seq = {}, {}, {}, 0
R.cost, R.measuring = {}, false
R.log = { errors = {}, warnings = {}, order = 0, prints = 0 }
R.phase = "start"

local function where(co)
	local src, line = host.where(co)
	return if src then src .. ":" .. line else "?"
end
R.where = where

local function live(ctx)
	return not (ctx.script and ctx.script.__d) and not ctx.side.left
end
R.live = live

local nested = 0
-- Roblox stops a script after about ten seconds without a pause. Building a large map takes a while too.
local BUDGET = 40_000_000
local function resume(co, ctx, ...)
	if not live(ctx) then
		return false
	end
	local before, side, steps, old = current, R.side, host.steps(), host.budget(BUDGET)
	current, R.side = ctx, ctx.side
	ctxOf[co] = ctx
	nested += 1
	if nested > 180 then
		nested -= 1
		current, R.side = before, side
		host.budget(old)
		R.report("Maximum event re-entrancy depth exceeded", co, ctx)
		return false
	end
	local result = table.pack(coroutine.resume(co, ...))
	nested -= 1
	local spent = host.steps() - steps
	current, R.side = before, side
	host.budget(old)
	if R.measuring then
		local key = ctx.from or "?"
		local c = R.cost[key]
		if not c then
			c = { steps = 0, runs = 0, most = 0, kind = ctx.kind, side = ctx.side.name, first = R.time, last = R.time }
			R.cost[key] = c
		end
		c.last = R.time
		c.steps += spent
		c.runs += 1
		if spent > c.most then
			c.most = spent
			-- A loop is waiting now, and where it waits says which loop it is.
			c.wait = if coroutine.status(co) == "suspended" then where(co) else nil
		end
	end
	if not result[1] then
		R.report(result[2], co, ctx)
	end
	return result[1], result
end
R.resume = resume

local function push(at, co, ctx, ...)
	seq += 1
	local item = { at = at, seq = seq, co = co, ctx = ctx, args = if select("#", ...) > 0 then table.pack(...) else nil }
	-- a binary heap by time, then by order
	local i = #timed + 1
	timed[i] = item
	while i > 1 do
		local p = i // 2
		if timed[p].at < at or timed[p].at == at and timed[p].seq < item.seq then
			break
		end
		timed[i], timed[p] = timed[p], item
		i = p
	end
	return item
end
R.push = push
local function pop()
	local top, n = timed[1], #timed
	local last = timed[n]
	timed[n] = nil
	n -= 1
	if n > 0 then
		local i = 1
		while true do
			local c = i * 2
			if c > n then
				break
			end
			if c < n and (timed[c + 1].at < timed[c].at or timed[c + 1].at == timed[c].at and timed[c + 1].seq < timed[c].seq) then
				c += 1
			end
			if last.at < timed[c].at or last.at == timed[c].at and last.seq < timed[c].seq then
				break
			end
			timed[i] = timed[c]
			i = c
		end
		timed[i] = last
	end
	return top
end
-- Work waiting for its time, by the place that started it. A list that grows with every
-- respawn is a loop nobody stops.
function R.waiting(client)
	local out = {}
	for _, item in timed do
		if not item.off and item.ctx.from and live(item.ctx) and (item.ctx.side.name == "server" or item.ctx.side == client) then
			local key = item.ctx.side.name .. "|" .. item.ctx.from
			out[key] = (out[key] or 0) + 1
		end
	end
	return out
end
local cancelled = setmetatable({}, { __mode = "k" })
local waits = setmetatable({}, { __mode = "k" })
R.waits = waits

-- Every thread the engine starts goes through here.
local function start(f, ctx, ...)
	local co = if type(f) == "thread" then f else coroutine.create(f)
	resume(co, ctx, ...)
	return co
end
R.start = start
local function context(kindName, from)
	return { side = current.side, script = current.script, from = from or where(), kind = kindName }
end
R.context = context

local function flush()
	local n = 0
	while #deferred > 0 do
		local all = deferred
		deferred = {}
		for _, d in all do
			if not cancelled[d.co] then
				resume(d.co, d.ctx, unpack(d.args, 1, d.args.n))
			end
		end
		n += 1
		if n > 80 then
			R.warn("Maximum re-entrancy depth (80) exceeded calling task.defer")
			deferred = {}
			return
		end
	end
end
R.flush = flush
local function callable(f, n, what)
	if type(f) ~= "function" and type(f) ~= "thread" then
		fail(`invalid argument #{n} to '{what}' (function or thread expected, got {shown(f)})`)
	end
end
local function duration(n)
	if n ~= nil and type(n) ~= "number" and not tonumber(n) then
		fail(`invalid argument #1 to 'wait' (number expected, got {shown(n)})`)
	end
	n = tonumber(n) or 0
	return if n ~= n or n < 0 then 0 else n
end
-- Waiting for nothing still means waiting for the next frame.
local function after(t)
	return R.time + math.max(t, 1e-6)
end
local task = {}
G.task = task
function task.spawn(f, ...)
	callable(f, 1, "spawn")
	return start(f, if type(f) == "thread" then ctxOf[f] or context("spawn") else context("spawn"), ...)
end
function task.defer(f, ...)
	callable(f, 1, "defer")
	local co = if type(f) == "thread" then f else coroutine.create(f)
	table.insert(deferred, { co = co, ctx = ctxOf[co] or context("defer"), args = table.pack(...) })
	return co
end
function task.delay(t, f, ...)
	callable(f, 2, "delay")
	local co = if type(f) == "thread" then f else coroutine.create(f)
	push(after(duration(t)), co, ctxOf[co] or context("delay"), ...)
	return co
end
function task.wait(t)
	local began, co = R.time, coroutine.running()
	t = duration(t)
	if not coroutine.isyieldable() then
		fail("attempt to yield across metamethod/C-call boundary")
	end
	waits[co] = t
	local ctx = ctxOf[co] or current
	-- The loop is named after the place that waits, not after the script that holds it.
	if not ctx.from then
		ctx.from = where()
	end
	push(after(t), co, ctx)
	coroutine.yield()
	return R.time - began
end
function task.cancel(co)
	if type(co) ~= "thread" then
		fail(`invalid argument #1 to 'cancel' (thread expected, got {shown(co)})`)
	end
	cancelled[co] = true
	for _, item in timed do
		if item.co == co then
			item.off = true
		end
	end
	pcall(coroutine.close, co)
end
function task.synchronize() end
function task.desynchronize() end
function G.wait(t)
	local passed = task.wait(math.max(duration(t), 1 / 30))
	return passed, R.time
end
function G.delay(t, f)
	callable(f, 2, "delay")
	push(R.time + math.max(duration(t), 1 / 30), coroutine.create(f), context("delay"), 0, R.time)
end
function G.spawn(f)
	callable(f, 1, "spawn")
	push(R.time + 1 / 30, coroutine.create(f), context("spawn"), 0, R.time)
end
G.Wait, G.Delay, G.Spawn = G.wait, G.delay, G.spawn
-- Hold the running thread for a while, as a call to a Roblox web service does.
function R.hold(t)
	if coroutine.isyieldable() then
		local co = coroutine.running()
		push(R.time + t, co, ctxOf[co] or current)
		coroutine.yield()
	end
end
function R.due(untilTime)
	local n = 0
	while timed[1] and timed[1].at <= untilTime + 1e-9 do
		local item = pop()
		if not item.off and not cancelled[item.co] and coroutine.status(item.co) == "suspended" then
			local a = item.args
			if a then
				resume(item.co, item.ctx, unpack(a, 1, a.n))
			else
				resume(item.co, item.ctx)
			end
			flush()
		end
		n += 1
		if n > 200_000 then
			break
		end
	end
end

---------------------------------------------------------------- what went wrong, and how sure we are
R.touched = {} -- scripts that used something the project doesn't contain
R.missing = {} -- what those things were
R.approx = {} -- API calls answered without modelling them
local function sourceOf(place)
	return string.match(place or "", "^(.*):%d+$") or place
end
R.sourceOf = sourceOf
-- The same per thread: a thread that never met an unknown thing can be believed.
local met = setmetatable({}, { __mode = "k" })
function R.metUnknown(co)
	local m = met[co or coroutine.running()]
	return if m == nil then nil elseif m then "hard" else "soft"
end
function R.note(name, soft)
	local co = coroutine.running()
	met[co] = met[co] or not soft
	local src, line = host.where()
	if src then
		local t = R.touched[src]
		if not t then
			t = {}
			R.touched[src] = t
		end
		t[if soft then "soft" else "hard"] = true
		if name then
			local key = name
			R.missing[key] = R.missing[key] or src .. ":" .. line
		end
	end
end
local LIMIT = 300
function R.report(message, co, ctx)
	-- A state that was put together to try something out proves nothing about the game.
	if R.probing then
		ctx.failed = true
		return
	end
	message = if type(message) == "string" then message elseif R.isUnknown(message) then "?" elseif message == nil then "nil" else "Error object: " .. host.typeof(message)
	local frames = {}
	for level = 0, 60 do
		local src, line, name = debug.info(co, level, "sln")
		if not src then
			break
		end
		if string.sub(src, 1, 3) ~= "rt/" and src ~= "[C]" then
			table.insert(frames, { src, line, name or "" })
			if #frames >= 12 then
				break
			end
		end
	end
	if not frames[1] then
		-- The stack is gone when a callback failed inside pcall. The message still knows the place.
		local src, line = string.match(message, "^([^:\n]+):(%d+): ")
		if src and string.sub(src, 1, 3) ~= "rt/" then
			frames[1] = { src, tonumber(line), "" }
		end
	end
	local key = ctx.side.name .. (if frames[1] then frames[1][1] .. ":" .. frames[1][2] else "?") .. string.gsub(message, "%d+", "#")
	local e = R.log.errors[key]
	ctx.failed = true
	if e then
		e.count += 1
		return
	end
	if R.log.order >= LIMIT then
		return
	end
	R.log.order += 1
	local far = false
	for _, f in frames do
		far = far or R.touched[f[1]] ~= nil
	end
	local m = R.metUnknown(co)
	local origin = ctx.script and R.nameOf(ctx.script)
	R.log.errors[key] = {
		message = string.sub(message, 1, 600), frames = frames, side = ctx.side.name, phase = R.phase, action = R.action, at = R.time,
		count = 1, order = R.log.order, script = origin, from = ctx.from, hard = m == "hard" or nil, soft = m == "soft" or nil, far = far or nil,
	}
end
function R.warn(message, place)
	if R.probing then
		return
	end
	local key = message .. (place or "")
	local w = R.log.warnings[key]
	if w then
		w.count += 1
	else
		R.log.warnings[key] = { message = string.sub(message, 1, 300), place = place, count = 1, side = R.side.name, phase = R.phase }
	end
end

---------------------------------------------------------------- unknown things
-- The project files don't always hold everything: a map kept in the place, a package that
-- isn't installed. Such a thing answers every question with another unknown, so the rest of
-- the game still runs, and marks the script so that nothing here is called proven.
local unknownMeta = {}
local function unknown(name)
	return setmetatable({ __name = name }, unknownMeta)
end
R.unknown = unknown
function R.isUnknown(v)
	return host.getmeta(v) == unknownMeta
end
local isUnknown = R.isUnknown
unknownMeta.__index = function(s, k)
	R.note()
	if k == "IsA" then
		return function()
			return true
		end
	elseif k == "Name" then
		return string.match(s.__name, "[^.]*$")
	elseif k == "Connect" or k == "Once" or k == "connect" then
		return function()
			return unknown(s.__name .. ".Connection")
		end
	elseif k == "Wait" or k == "wait" then
		return function()
			task.wait(1)
			return unknown(s.__name)
		end
	elseif type(k) == "number" then
		return nil
	end
	local child = unknown(s.__name .. "." .. tostring(k))
	rawset(s, k, child)
	return child
end
unknownMeta.__call = function(s, first, ...)
	-- x:Name() can only be a method. A child that the project leaves out can't be called, so
	-- this is a wrong name and not a gap in the project.
	local from = rawget(s, "__from")
	if from ~= nil and first == from then
		local co = coroutine.running()
		met[co], R.missing[s.__name] = rawget(s, "__met"), nil
		R.invalid(from, rawget(s, "__key"))
	end
	R.note()
	-- Callbacks given to an unknown library never run: what it would do with them is unknown.
	return unknown(s.__name .. "()")
end
local function other(a, b)
	R.note()
	return if type(a) == "number" then a elseif type(b) == "number" then b elseif kind(a) then a elseif kind(b) then b else 1
end
for _, op in { "__add", "__sub", "__mul", "__div", "__mod", "__pow", "__idiv" } do
	unknownMeta[op] = other
end
unknownMeta.__unm = function(s)
	R.note()
	return s
end
unknownMeta.__len = function()
	R.note()
	return 0
end
unknownMeta.__lt = function()
	R.note()
	return false
end
unknownMeta.__le = unknownMeta.__lt
unknownMeta.__concat = function(a, b)
	R.note()
	return (if isUnknown(a) then "?" else tostring(a)) .. (if isUnknown(b) then "?" else tostring(b))
end
unknownMeta.__tostring = function()
	R.note()
	return "?"
end
unknownMeta.__iter = function()
	R.note()
	return function() end
end

---------------------------------------------------------------- signals
local signalMeta, connMeta = { __kind = "RBXScriptSignal", __metatable = "The metatable is locked" }, { __kind = "RBXScriptConnection", __metatable = "The metatable is locked" }
local sm = {}
-- How many connections made at a place are still there. Every player has their own list.
local function count(c, by)
	local side = c.ctx.side
	local list = side.connections
	if not list then
		list = {}
		side.connections = list
	end
	local key = side.name .. "|" .. c.ctx.from
	list[key] = (list[key] or 0) + by
end
local signals = setmetatable({}, { __mode = "k" })
R.signals = signals
local function signal(name, owner)
	local s = setmetatable({ __name = name, __owner = owner, __c = {} }, signalMeta)
	signals[s] = true
	return s
end
R.signal = signal
local function disconnect(c)
	if c.on then
		c.on = false
		count(c, -1)
		local list = c.sig.__c
		local i = table.find(list, c)
		if i then
			table.remove(list, i)
		end
	end
end
R.disconnect = disconnect
connMeta.__index = function(s, k)
	local c = rawget(s, "__c")
	if k == "Connected" or k == "connected" then
		return c.on
	elseif k == "Disconnect" or k == "disconnect" then
		return function()
			disconnect(c)
		end
	end
	fail(`{tostring(k)} is not a valid member of RBXScriptConnection`)
end
connMeta.__tostring = function()
	return "Connection"
end
local function connect(sig, f, once)
	if isUnknown(f) then
		R.note()
		f = function() end
	elseif type(f) ~= "function" then
		fail("Attempt to connect failed: Passed value is not a function")
	end
	local c = { fn = f, on = true, sig = sig, once = once, ctx = context("event " .. sig.__name) }
	-- A new list, so that a signal being fired right now isn't disturbed.
	sig.__c = table.clone(sig.__c)
	table.insert(sig.__c, c)
	count(c, 1)
	if R.connected then
		R.connected(sig, c)
	end
	return setmetatable({ __c = c }, connMeta)
end
R.connect = connect
function sm.Connect(s, f)
	return connect(s, f)
end
function sm.Once(s, f)
	return connect(s, f, true)
end
sm.ConnectParallel, sm.connect, sm.connectParallel = sm.Connect, sm.Connect, sm.Connect
function sm.Wait(s)
	local co = coroutine.running()
	if not coroutine.isyieldable() then
		fail("attempt to yield across metamethod/C-call boundary")
	end
	table.insert(s.__c, { co = co, on = true, sig = s, once = true, ctx = ctxOf[co] or current })
	return coroutine.yield()
end
sm.wait = sm.Wait
signalMeta.__index = function(s, k)
	if k == "__queue" or k == "__owner" then
		return nil
	end
	local m = sm[k]
	if m then
		return m
	end
	fail(`{tostring(k)} is not a valid member of RBXScriptSignal`)
end
signalMeta.__tostring = function(s)
	return "Signal " .. s.__name
end
-- Fire on every side, or on one.
local function fire(sig, side, ...)
	local list = sig.__c
	if #list == 0 then
		return 0
	end
	local n = 0
	for _, c in table.clone(list) do
		if c.on and (not side or c.ctx.side == side) then
			if not live(c.ctx) then
				if c.fn then
					disconnect(c)
				end
				continue
			end
			n += 1
			if c.once then
				if c.fn then
					disconnect(c)
				else
					c.on = false
					local i = table.find(sig.__c, c)
					if i then
						table.remove(sig.__c, i)
					end
				end
			end
			if c.fn then
				-- A frame event that failed 200 times in a row stops at the same line again. Once the work
				-- was measured, every twentieth try is enough to notice when that changes.
				local bad = c.bad or 0
				if bad >= 200 and R.saving and bad % 20 ~= 0 then
					c.bad = bad + 1
				else
					c.ctx.failed = nil
					start(c.fn, c.ctx, ...)
					c.bad = if c.ctx.failed then bad + 1 else 0
				end
			elseif coroutine.status(c.co) == "suspended" then
				resume(c.co, c.ctx, ...)
			end
		end
	end
	return n
end
R.fire = fire

---------------------------------------------------------------- classes
local classes, raw = {}, api.classes
R.classes = classes
R.methods, R.getters, R.setters, R.defaults = {}, {}, {}, {}
R.statics = {} -- children that a class always answers to
local extraEvents = { Object = { "Changed" }, Instance = { "childAdded" }, Player = { "Idled", "OnTeleport" } }
local extraCallbacks = { RemoteFunction = { "OnClientInvoke", "OnServerInvoke" }, BindableFunction = { "OnInvoke" }, MarketplaceService = { "ProcessReceipt" }, TextChatService = { "OnIncomingMessage", "OnBubbleAdded" }, TextChannel = { "OnIncomingMessage", "ShouldDeliverCallback" } }

local function class(name)
	local c = classes[name]
	if c then
		return c
	end
	local d = raw[name]
	if not d then
		return nil
	end
	local super = if d.s then class(d.s) else nil
	c = { name = name, super = super, members = if super then table.clone(super.members) else {}, isa = if super then table.clone(super.isa) else {}, creatable = d.c == 1, service = d.v == 1 }
	c.isa[name] = true
	classes[name] = c
	local m = c.members
	for prop, t in d.p do
		local ro = string.sub(t, 1, 1) == "!"
		if ro then
			t = string.sub(t, 2)
		end
		local alias = string.sub(t, 1, 1) == "="
		m[prop] = if alias then { k = "a", to = string.sub(t, 2) } else { k = "p", t = t, ro = ro, name = prop }
	end
	for prop, v in d.d or {} do
		local p = m[prop]
		if p and p.k == "p" then
			p = table.clone(p)
			p.def = R.decode(p.t, v)
			m[prop] = p
		end
	end
	for method, ret in d.m or {} do
		m[method] = { k = "m", ret = ret, name = method, owner = name }
	end
	for _, list in { d.e or {}, extraEvents[name] or {} } do
		for _, event in list do
			m[event] = { k = "e", name = event }
		end
	end
	for _, list in { d.k or {}, extraCallbacks[name] or {} } do
		for _, cb in list do
			m[cb] = { k = "c", name = cb }
		end
	end
	for method, f in R.methods[name] or {} do
		m[method] = { k = "m", f = f, name = method }
	end
	for prop, f in R.getters[name] or {} do
		local p = table.clone(m[prop] or { k = "p", t = "?", name = prop })
		p.k, p.get = "p", f
		m[prop] = p
	end
	for prop, f in R.setters[name] or {} do
		local p = table.clone(m[prop] or { k = "p", t = "?", name = prop })
		p.k, p.set, p.ro = "p", f, nil
		m[prop] = p
	end
	for prop, v in R.defaults[name] or {} do
		local p = table.clone(m[prop] or { k = "p", t = "?", name = prop })
		p.k, p.def = "p", v
		m[prop] = p
	end
	return c
end
R.class = class

local zeroOf = { Bool = false, String = "", Content = "", ContentId = "", Float32 = 0, Float64 = 0, Int32 = 0, Int64 = 0, Vector3 = vector.zero, Vector2 = R.V2(0, 0), CFrame = G.CFrame.new(), Color3 = R.Col(0, 0, 0), UDim2 = G.UDim2.new(), UDim = G.UDim.new(), NumberRange = G.NumberRange.new(0) }
zeroOf.BrickColor = G.BrickColor.new("Medium stone grey")
zeroOf.Rect = G.Rect.new(0, 0, 0, 0)
local function initial(p)
	if p.def ~= nil then
		return p.def
	end
	local z = zeroOf[p.t]
	if z == nil and string.sub(p.t, 1, 1) == "E" then
		local list = R.enum(string.sub(p.t, 2))
		return if list then list[1] else nil
	end
	return z
end
R.initial = initial

---------------------------------------------------------------- instances
local instanceMeta = { __kind = "Instance", __metatable = "The metatable is locked" }
local hiddenFromClients = { ServerStorage = true, ServerScriptService = true }
local creatures = setmetatable({}, { __mode = "k" })

local function new(className, side)
	local c = class(className)
	local self = setmetatable({ __n = c, __p = { Name = className }, __k = {}, __o = if side == SERVER then nil else side }, instanceMeta)
	return self
end
R.new = new
local function isInstance(v)
	return host.getmeta(v) == instanceMeta
end
R.isInstance = isInstance

local function parentOf(self, side)
	local v = self.__v
	if v and v[side] and v[side].Parent ~= nil then
		return v[side].Parent or nil
	end
	return self.__u
end
R.parentOf = parentOf
local function visible(child, side)
	local o = child.__o
	if o and o ~= side then
		return false
	end
	local v = child.__v
	return not (v and v[side] and v[side].Parent ~= nil)
end
-- The children one side sees, as a new list.
local function kids(self, side)
	if side ~= SERVER and hiddenFromClients[self.__n.name] then
		return {}
	end
	local out = {}
	for _, c in self.__k do
		if visible(c, side) then
			table.insert(out, c)
		end
	end
	local extra = self.__x and self.__x[side]
	if extra then
		for _, c in extra do
			table.insert(out, c)
		end
	end
	return out
end
R.kids = kids
local function find(self, name, side)
	if side ~= SERVER and hiddenFromClients[self.__n.name] then
		return nil
	end
	for _, c in self.__k do
		if c.__p.Name == name and visible(c, side) then
			return c
		end
	end
	local extra = self.__x and self.__x[side]
	if extra then
		for _, c in extra do
			if c.__p.Name == name then
				return c
			end
		end
	end
	return nil
end
R.find = find
local function descendants(self, side, out)
	out = out or {}
	for _, c in kids(self, side) do
		table.insert(out, c)
		if #c.__k > 0 or c.__x then
			descendants(c, side, out)
		end
	end
	return out
end
R.descendants = descendants
local function fullName(self, side)
	local parts, p = {}, self
	while p and p ~= R.game do
		table.insert(parts, 1, p.__p.Name)
		p = parentOf(p, side or R.side)
	end
	return table.concat(parts, ".")
end
R.nameOf = fullName
local function inside(self, top, side)
	local p = parentOf(self, side)
	while p do
		if p == top then
			return true
		end
		p = parentOf(p, side)
	end
	return false
end
R.inside = inside

-- Can something be missing here because the project files don't describe this place fully?
local function openTo(self, name)
	local q = self.__q
	if q == true then
		return true
	end
	return type(q) == "table" and q[name] == true
end
R.openTo = openTo
local function lookup(self, name)
	return unknown(fullName(self) .. "." .. tostring(name))
end

local function sig(self, name)
	local s = self.__s
	if not s then
		s = {}
		self.__s = s
	end
	local x = s[name]
	if not x then
		x = signal(name, self)
		s[name] = x
	end
	return x
end
R.sig = sig
-- Fire an event if anybody could be listening.
local function emit(self, name, side, ...)
	local s = self.__s and self.__s[name]
	return if s then fire(s, side, ...) else 0
end
R.emit = emit

local function read(self, name)
	local v = self.__v and self.__v[R.side]
	if v and v[name] ~= nil then
		local x = v[name]
		return if x == R.none then nil else x
	end
	return self.__p[name]
end
R.none = {}
R.read = read
local function changed(self, name, side)
	local s = self.__s
	if s then
		if s["=" .. name] then
			fire(s["=" .. name], side)
		end
		if s.Changed then
			fire(s.Changed, side, if self.__n.isa.ValueBase then self.__p.Value else name)
		end
	end
end
-- Set a property without any checks.
-- A change on the server goes out to every client, if clients can see the object.
R.changes = {}
function R.replicates(x, name)
	local src, line = host.where()
	if not src then
		return
	end
	local top = x
	while top and parentOf(top, SERVER) ~= R.game do
		top = parentOf(top, SERVER)
	end
	if not top or top.__n.name == "ServerStorage" or top.__n.name == "ServerScriptService" then
		return
	end
	local key = src .. ":" .. line
	local c = R.changes[key] or { n = 0, what = name }
	R.changes[key] = c
	c.n += 1
end
local function put(self, name, value)
	local side = R.side
	if side ~= SERVER and self.__o ~= side then
		self.__v = self.__v or {}
		self.__v[side] = self.__v[side] or {}
		local old = read(self, name)
		self.__v[side][name] = if value == nil then R.none else value
		if old ~= value then
			changed(self, name, side)
		end
		return
	end
	local old = self.__p[name]
	self.__p[name] = value
	if old ~= value then
		if R.measuring == true and side == SERVER then
			R.replicates(self, name)
		end
		if R.witness and side == SERVER then
			R.witness(self, name, old, value)
		end
		if self.__v then
			-- The server's value replaces what clients had written over it.
			for _, over in self.__v do
				over[name] = nil
			end
		end
		changed(self, name, self.__o)
	end
end
R.put = put

local function walk(self, side, f)
	f(self)
	for _, c in kids(self, side) do
		walk(c, side, f)
	end
end
R.walk = walk

R.entered = nil -- set by the services: a subtree joined the running game
local function setParent(self, parent)
	local side = R.side
	if self.__d and parent then
		fail(`The Parent property of {self.__p.Name} is locked, current parent: NULL, new parent {parent.__p.Name}`)
	end
	local old = parentOf(self, side)
	if old == parent then
		return
	end
	if parent then
		if parent == self then
			fail(`Attempt to set {fullName(self)} as its own parent`)
		elseif inside(parent, self, side) then
			fail(`Attempt to set parent of {fullName(self)} to {fullName(parent)} would result in circular reference`)
		end
	end
	if self.__n.service and old == R.game then
		fail(`The Parent property of {self.__p.Name} is locked`)
	end
	local wasIn = old and (old == R.game or inside(old, R.game, side))
	if old then
		if R.watchDescendants then
			local top = old
			while top do
				if top.__s and top.__s.DescendantRemoving then
					walk(self, side, function(x)
						emit(top, "DescendantRemoving", if side == SERVER then nil else side, x)
					end)
				end
				top = parentOf(top, side)
			end
		end
	end
	local scope = if side == SERVER then nil else side
	if side ~= SERVER and self.__o ~= side then
		-- A client moves something the server owns: only that client sees it.
		if old and old.__x and old.__x[side] then
			local i = table.find(old.__x[side], self)
			if i then
				table.remove(old.__x[side], i)
			end
		end
		self.__v = self.__v or {}
		self.__v[side] = self.__v[side] or {}
		self.__v[side].Parent = parent or false
		if parent then
			parent.__x = parent.__x or {}
			parent.__x[side] = parent.__x[side] or {}
			table.insert(parent.__x[side], self)
		end
	else
		if old then
			local i = table.find(old.__k, self)
			if i then
				table.remove(old.__k, i)
			end
		end
		self.__u = parent
		if parent then
			table.insert(parent.__k, self)
		end
	end
	if old then
		emit(old, "ChildRemoved", scope, self)
	end
	if self.__s and (self.__s.AncestryChanged or self.__s["=Parent"] or self.__s.Changed) then
		emit(self, "AncestryChanged", scope, self, parent)
		changed(self, "Parent", scope)
	end
	if #self.__k > 0 and R.watchAncestry then
		for _, x in descendants(self, side) do
			emit(x, "AncestryChanged", scope, self, parent)
		end
	end
	local nowIn = parent and (parent == R.game or inside(parent, R.game, side))
	if nowIn and not wasIn and R.entered then
		R.entered(self, side)
	elseif wasIn and not nowIn and R.exited then
		R.exited(self, side)
	end
	if parent then
		emit(parent, "ChildAdded", scope, self)
		emit(parent, "childAdded", scope, self)
		if R.watchDescendants then
			local top = parent
			while top do
				if top.__s and top.__s.DescendantAdded then
					walk(self, side, function(x)
						emit(top, "DescendantAdded", scope, x)
					end)
				end
				top = parentOf(top, side)
			end
		end
	end
end
R.setParent = setParent

local function destroy(self)
	if self.__d then
		return
	end
	local side = R.side
	emit(self, "Destroying", if side == SERVER then nil else side)
	if side ~= SERVER and self.__o ~= side then
		setParent(self, nil)
		return
	end
	setParent(self, nil)
	self.__d = true
	local function finish(x)
		x.__d = true
		if x.__s then
			for _, s in x.__s do
				for _, c in table.clone(s.__c) do
					if c.fn then
						disconnect(c)
					end
				end
			end
		end
		for _, c in table.clone(x.__k) do
			finish(c)
			c.__u = nil
		end
		table.clear(x.__k)
		if x.__made then
			local m = x.__made
			m[1][m[2]] -= 1
			x.__made = nil
		end
	end
	finish(self)
end
R.destroy = destroy

local numbers = { Float32 = true, Float64 = true, Int32 = true, Int64 = true }
local names = { Bool = "bool", Float32 = "float", Float64 = "double", Int32 = "int", Int64 = "int64", String = "string", Ref = "Instance", Content = "Content", ContentId = "ContentId" }
local function coerce(self, p, v)
	local t = p.t
	if t == "?" or isUnknown(v) then
		return v
	end
	local k = type(v)
	if numbers[t] then
		if k == "string" and tonumber(v) then
			v = tonumber(v)
		elseif k ~= "number" then
			fail(`Unable to assign property {p.name}. {names[t]} expected, got {shown(v)}`)
		end
		if t == "Int32" or t == "Int64" then
			return if v ~= v then 0 elseif math.abs(v) == math.huge then v else math.modf(v)
		end
		return v
	elseif t == "String" or t == "ContentId" or t == "Content" then
		if k == "string" then
			return v
		elseif k == "number" then
			return tostring(v)
		elseif t == "Content" and kind(v) == "Content" then
			return v
		end
		fail(`Unable to assign property {p.name}. {names[t]} expected, got {shown(v)}`)
	elseif t == "Bool" then
		if k ~= "boolean" then
			fail(`Unable to assign property {p.name}. bool expected, got {shown(v)}`)
		end
		return v
	elseif t == "Ref" then
		if v ~= nil and not isInstance(v) then
			fail(`Unable to assign property {p.name}. Instance expected, got {shown(v)}`)
		end
		return v
	elseif string.sub(t, 1, 1) == "E" and R.enums[string.sub(t, 2)] then
		local e = string.sub(t, 2)
		if kind(v) == "EnumItem" then
			if v.EnumType ~= G.Enum[e] then
				fail(`Unable to assign property {p.name}. EnumItem of type {e} expected, got an EnumItem of type {tostring(v.EnumType)}`)
			end
			return v
		end
		local item = if v == nil then nil else R.enum(e, v)
		if not item then
			fail(`Unable to assign property {p.name}. {if v == nil or k == "boolean" or kind(v) then `EnumItem of type {e} expected, got {shown(v)}` else `Invalid value "{tostring(v)}" for enum {e}`}`)
		end
		return item
	elseif zeroOf[t] ~= nil or t == "NumberSequence" or t == "ColorSequence" or t == "Font" or t == "PhysicalProperties" then
		if kind(v) ~= t and not (v == nil and t == "PhysicalProperties") then
			fail(`Unable to assign property {p.name}. {t} expected, got {shown(v)}`)
		end
	end
	return v
end
R.coerce = coerce

local stubs = {}
local function method(self, m)
	if m.f then
		return m.f
	end
	local f = stubs[m]
	if not f then
		local ret, name = m.ret, m.name
		f = function(s)
			if s == nil or not kind(s) and not isUnknown(s) then
				fail(`Expected ':' not '.' calling member function {name}`)
			end
			if ret == "" then
				return
			end
			-- Not modelled. Answer with something of the right type and say so.
			R.approx[m.owner .. "." .. name] = R.approx[m.owner .. "." .. name] or where()
			R.note(nil, true)
			if ret == "n" then
				return 0
			elseif ret == "s" then
				return ""
			elseif ret == "b" then
				return false
			elseif ret == "t" then
				return {}
			elseif ret == "?" then
				return nil
			end
			local z = zeroOf[ret]
			if z ~= nil then
				return z
			end
			R.note()
			return unknown(m.owner .. ":" .. name .. "()")
		end
		stubs[m] = f
	end
	return f
end
-- Old code still calls connect, findFirstChild and friends.
local function member(c, key)
	local m = c.members[key]
	if m == nil and type(key) == "string" and string.match(key, "^%l") then
		m = c.members[string.upper(string.sub(key, 1, 1)) .. string.sub(key, 2)]
		if m and m.k == "p" then
			m = nil
		end
	end
	if m and m.k == "a" then
		return member(c, m.to)
	end
	return m
end
R.member = member

-- The engine's own fields. A missing one is nil and never reaches the game's rules.
local own = {}
for _, k in { "__a", "__b", "__by", "__d", "__data", "__dead", "__died", "__extra", "__fromStarter", "__goals", "__k", "__made", "__maps", "__n", "__net", "__o", "__p", "__play", "__points", "__q", "__ran", "__s", "__scale", "__side", "__src", "__state", "__t", "__text", "__turn", "__u", "__v", "__waiting", "__walk", "__x" } do
	own[k] = true
end
-- What the author probably meant: the closest property, method, event or child.
R.hints = {}
local function distance(a, b, most)
	if math.abs(#a - #b) > most then
		return most + 1
	end
	local row = table.create(#b + 1, 0)
	for j = 0, #b do
		row[j + 1] = j
	end
	for i = 1, #a do
		local corner = row[1]
		row[1] = i
		for j = 1, #b do
			local up = row[j + 1]
			row[j + 1] = math.min(up + 1, row[j] + 1, corner + (if string.byte(a, i) == string.byte(b, j) then 0 else 1))
			corner = up
		end
	end
	return row[#b + 1]
end
local function invalid(self, key)
	key = tostring(key)
	local c = self.__n
	local id = key .. "|" .. c.name
	if R.hints[id] == nil then
		local limit = if #key < 4 then 1 else 2
		local best, near = nil, limit + 1
		local low = string.lower(key)
		local function try(name)
			local d = distance(low, string.lower(name), limit)
			if d < near then
				best, near = name, d
			end
		end
		for name, m in c.members do
			if m.k ~= "a" then
				try(name)
			end
		end
		for i, child in self.__k or {} do
			if i > 200 then
				break
			end
			try(child.__p.Name)
		end
		R.hints[id] = best or false
	end
	fail(`{key} is not a valid member of {c.name} "{if self == R.game then "Game" else fullName(self)}"`)
end
R.invalid = invalid
instanceMeta.__index = function(self, key)
	if own[key] then
		return nil
	end
	local c = self.__n
	local m = c.members[key]
	if not m or m.k == "a" then
		m = member(c, key)
	end
	if m then
		local k = m.k
		if k == "p" then
			if key == "Parent" then
				return parentOf(self, R.side)
			end
			if m.get then
				return m.get(self)
			end
			local v = read(self, m.name or key)
			return if v == nil then initial(m) else v
		elseif k == "m" then
			return method(self, m)
		elseif k == "e" then
			return sig(self, m.name)
		end
		fail(`{key} is a callback member of {c.name}; you can only set the callback value, get is not available`)
	end
	if type(key) == "string" then
		local child = find(self, key, R.side)
		if child then
			return child
		end
	end
	local s = R.statics[c.name]
	if s and s[key] then
		return s[key](self)
	end
	if isUnknown(key) or openTo(self, key) then
		local u = lookup(self, key)
		if type(key) == "string" then
			rawset(u, "__from", self)
			rawset(u, "__key", key)
			rawset(u, "__met", met[coroutine.running()])
		end
		R.note(u.__name)
		return u
	end
	invalid(self, key)
end
instanceMeta.__newindex = function(self, key, value)
	if own[key] then
		rawset(self, key, value)
		return
	end
	local c = self.__n
	local m = member(c, key)
	if not m then
		invalid(self, key)
	end
	if m.k == "p" then
		if key == "Parent" then
			if isUnknown(value) then
				R.note()
				value = nil
			elseif value ~= nil and not isInstance(value) then
				fail(`invalid argument #3 (Instance expected, got {shown(value)})`)
			end
			return setParent(self, value)
		end
		if m.ro then
			fail(`Unable to assign property {key}. Property is read only`)
		end
		value = coerce(self, m, value)
		if m.set then
			return m.set(self, value)
		end
		return put(self, m.name or key, value)
	elseif m.k == "c" then
		if value ~= nil and type(value) ~= "function" and not isUnknown(value) then
			fail(`Unable to assign property {key}. function expected, got {shown(value)}`)
		end
		self.__b = self.__b or {}
		self.__b[key] = if type(value) == "function" then { fn = value, ctx = context("callback " .. key) } else nil
		if R.callbackSet then
			R.callbackSet(self, key)
		end
		return
	end
	invalid(self, key)
end
instanceMeta.__tostring = function(self)
	return self.__p.Name
end
instanceMeta.__iter = function(self)
	fail(`attempt to iterate over a Instance value`)
end
instanceMeta.__len = function()
	fail("attempt to get length of a Instance value")
end
instanceMeta.__concat = function(a, b)
	fail(`attempt to concatenate {if isInstance(a) then "Instance" else shown(a)} with {if isInstance(b) then "Instance" else shown(b)}`)
end

---------------------------------------------------------------- counting what costs time
R.calls = {}
local function tally(what, n)
	if R.measuring == true then
		local key = R.side.name .. "|" .. what .. "|" .. where()
		local t = R.calls[key]
		if not t then
			t = { calls = 0, items = 0 }
			R.calls[key] = t
		end
		t.calls += 1
		t.items += n or 1
	end
end
R.tally = tally

---------------------------------------------------------------- Instance members
local I = {}
R.methods.Instance = I
R.methods.Object = {}
local O = R.methods.Object
local function text(v, n, what)
	if type(v) == "number" then
		return tostring(v)
	elseif type(v) ~= "string" then
		if isUnknown(v) then
			return nil
		end
		fail(if v == nil then `Argument {n} missing or nil` else `invalid argument #{n} to '{what}' (string expected, got {shown(v)})`)
	end
	return v
end
R.text = text
local function self1(s, name)
	if not isInstance(s) then
		fail(`Expected ':' not '.' calling member function {name}`)
	end
end
function O.IsA(s, name)
	self1(s, "IsA")
	return s.__n.isa[text(name, 1, "IsA") or ""] == true
end
function O.GetPropertyChangedSignal(s, name)
	self1(s, "GetPropertyChangedSignal")
	local m = member(s.__n, text(name, 1, "GetPropertyChangedSignal") or "Name")
	if not m or m.k ~= "p" then
		fail(`{tostring(name)} is not a valid property name.`)
	end
	return sig(s, "=" .. (m.name or name))
end
function I.GetFullName(s)
	return fullName(s)
end
function I.GetDebugId(s)
	return tostring(s.__p):gsub("table: ", "")
end
function I.GetChildren(s)
	self1(s, "GetChildren")
	local out = kids(s, R.side)
	tally("GetChildren", #out)
	if s.__q == true then
		R.note(nil, true)
	end
	return out
end
function I.GetDescendants(s)
	self1(s, "GetDescendants")
	local out = descendants(s, R.side)
	tally("GetDescendants", #out)
	if s.__q == true then
		R.note(nil, true)
	end
	return out
end
function I.FindFirstChild(s, name, deep)
	self1(s, "FindFirstChild")
	name = text(name, 1, "FindFirstChild")
	local out
	if name then
		out = find(s, name, R.side)
		if not out and deep then
			for _, d in descendants(s, R.side) do
				if d.__p.Name == name then
					out = d
					break
				end
			end
		end
	end
	tally(if deep then "FindFirstChild (recursive)" else "FindFirstChild", if deep then #s.__k * 2 else 1)
	if not out then
		if name == nil or openTo(s, name) then
			R.note(fullName(s) .. "." .. tostring(name), true)
		elseif R.statics[s.__n.name] and R.statics[s.__n.name][name] then
			return R.statics[s.__n.name][name](s)
		end
	end
	return out
end
local function firstChild(test, name)
	return function(s, what, deep)
		self1(s, name)
		text(what, 1, name)
		for _, c in if deep then descendants(s, R.side) else kids(s, R.side) do
			if test(c, what) then
				return c
			end
		end
		if s.__q then
			R.note(nil, true)
		end
		return nil
	end
end
I.FindFirstChildOfClass = firstChild(function(c, w)
	return c.__n.name == w
end, "FindFirstChildOfClass")
I.FindFirstChildWhichIsA = firstChild(function(c, w)
	return c.__n.isa[w] == true
end, "FindFirstChildWhichIsA")
function I.FindFirstDescendant(s, name)
	return I.FindFirstChild(s, name, true)
end
local function ancestor(test)
	return function(s, what)
		local p = parentOf(s, R.side)
		while p do
			if test(p, what) then
				return p
			end
			p = parentOf(p, R.side)
		end
		return nil
	end
end
I.FindFirstAncestor = ancestor(function(p, w)
	return p.__p.Name == w
end)
I.FindFirstAncestorOfClass = ancestor(function(p, w)
	return p.__n.name == w
end)
I.FindFirstAncestorWhichIsA = ancestor(function(p, w)
	return p.__n.isa[w] == true
end)
R.stuck = {}
function I.WaitForChild(s, name, limit)
	self1(s, "WaitForChild")
	name = text(name, 1, "WaitForChild")
	local side = R.side
	local c = name and find(s, name, side)
	if c then
		return c
	end
	local st = R.statics[s.__n.name]
	if st and st[name] then
		return st[name](s)
	end
	if name == nil then
		return unknown(fullName(s) .. ".?")
	end
	if not coroutine.isyieldable() then
		fail("attempt to yield across metamethod/C-call boundary")
	end
	-- Give scripts that create it a chance before calling it unknown.
	local place, began = where(), R.time
	local entry
	while true do
		R.hold(0.1)
		c = find(s, name, side)
		if c then
			if entry then
				entry.over = true
			end
			return c
		end
		local passed = R.time - began
		if limit and passed >= (tonumber(limit) or 0) then
			if openTo(s, name) then
				R.note(fullName(s) .. "." .. name, true)
			end
			return nil
		elseif openTo(s, name) and passed >= 3 then
			local u = lookup(s, name)
			R.note(u.__name)
			return u
		elseif s.__d and passed > 1 then
			R.hold(1e9)
		elseif not limit and passed >= 5 and not entry then
			entry = { path = fullName(s), name = name, place = place, side = side.name, class = s.__n.name, phase = R.phase, script = current.script and fullName(current.script, SERVER) }
			entry.hard = R.metUnknown() == "hard" or nil
			table.insert(R.stuck, entry)
		end
		if passed > 60 then
			R.hold(5)
		end
	end
end
function I.IsDescendantOf(s, a)
	if isUnknown(a) then
		R.note()
		return false
	end
	return if a == nil then parentOf(s, R.side) == nil else inside(s, a, R.side)
end
function I.IsAncestorOf(s, d)
	return isInstance(d) and inside(d, s, R.side)
end
function I.ClearAllChildren(s)
	for _, c in kids(s, R.side) do
		destroy(c)
	end
end
function I.Destroy(s)
	self1(s, "Destroy")
	tally("Destroy")
	destroy(s)
end
function I.Remove(s)
	setParent(s, nil)
end
I.remove = I.Remove
I.children, I.getChildren = I.GetChildren, I.GetChildren
function I.isDescendantOf(s, a)
	return I.IsDescendantOf(s, a)
end
R.ambient = {}
local function born(x)
	-- Instances still alive, by the place that created them
	local side = R.side
	local list = side.made
	if not list then
		list = {}
		side.made = list
	end
	local place = side.name .. "|" .. where()
	x.__made = { list, place }
	if side == SERVER then
		x.__by = where()
		-- What also appears while nobody does anything isn't made by a player alone.
		if not R.acting then
			R.ambient[x.__by] = true
		end
	end
	list[place] = (list[place] or 0) + 1
end
local function clone(s, side, map)
	if s.__p.Archivable == false then
		return nil
	end
	local c = new(s.__n.name, side)
	map[s] = c
	c.__p = table.clone(s.__p)
	local over = s.__v and s.__v[side]
	if over then
		for k, v in over do
			if k ~= "Parent" then
				c.__p[k] = if v == R.none then nil else v
			end
		end
	end
	c.__a = s.__a and table.clone(s.__a)
	c.__q, c.__src, c.__extra = s.__q, s.__src, s.__extra
	if s.__t then
		c.__t = table.clone(s.__t)
	end
	for _, k in kids(s, side) do
		local kc = clone(k, side, map)
		if kc then
			kc.__u = c
			table.insert(c.__k, kc)
		end
	end
	return c
end
function R.copy(s, side)
	local map = {}
	local out = clone(s, side, map)
	-- References inside the copy point into the copy.
	for old, c in map do
		for k, v in c.__p do
			if type(v) == "table" and map[v] then
				c.__p[k] = map[v]
			end
		end
	end
	return out
end
function I.Clone(s)
	self1(s, "Clone")
	local n = #descendants(s, R.side)
	tally("Clone", n + 1)
	local out = R.copy(s, R.side)
	if out then
		born(out)
	end
	return out
end
I.clone = I.Clone
local function attribute(v, name)
	local k = kind(v)
	if v == nil or type(v) == "string" or type(v) == "number" or type(v) == "boolean" or isUnknown(v) then
		return
	elseif not k or k == "Instance" then
		fail(`{if k then "Instance" else shown(v)} is not a supported attribute type`)
	end
end
function I.GetAttribute(s, name)
	self1(s, "GetAttribute")
	text(name, 1, "GetAttribute")
	local over = s.__v and s.__v[R.side]
	if over and over["@" .. tostring(name)] ~= nil then
		local v = over["@" .. name]
		return if v == R.none then nil else v
	end
	return if s.__a then s.__a[name] else nil
end
function I.SetAttribute(s, name, v)
	self1(s, "SetAttribute")
	name = text(name, 1, "SetAttribute")
	if name == nil then
		return
	end
	if string.match(name, "[^%w_./%-]") then
		fail(`Attribute name "{name}" contains invalid characters`)
	end
	attribute(v, name)
	local side = R.side
	local old = I.GetAttribute(s, name)
	if side ~= SERVER and s.__o ~= side then
		s.__v = s.__v or {}
		s.__v[side] = s.__v[side] or {}
		s.__v[side]["@" .. name] = if v == nil then R.none else v
	else
		s.__a = s.__a or {}
		s.__a[name] = v
	end
	if old ~= v then
		if R.measuring == true and side == SERVER then
			R.replicates(s, "attribute " .. name)
		end
		if R.witness and side == SERVER then
			R.witness(s, "@" .. name, old, v)
		end
		local scope = if side == SERVER then nil else side
		emit(s, "AttributeChanged", scope, name)
		emit(s, "@" .. name, scope)
	end
end
function I.GetAttributes(s)
	local out = if s.__a then table.clone(s.__a) else {}
	local over = s.__v and s.__v[R.side]
	for k, v in over or {} do
		if string.sub(k, 1, 1) == "@" then
			out[string.sub(k, 2)] = if v == R.none then nil else v
		end
	end
	return out
end
function I.GetAttributeChangedSignal(s, name)
	return sig(s, "@" .. (text(name, 1, "GetAttributeChangedSignal") or "?"))
end
function I.GetTags(s)
	local out = {}
	for t in s.__t or {} do
		table.insert(out, t)
	end
	table.sort(out)
	return out
end
function I.HasTag(s, tag)
	return s.__t ~= nil and s.__t[tag] == true
end
function I.AddTag(s, tag)
	text(tag, 1, "AddTag")
	s.__t = s.__t or {}
	if not s.__t[tag] then
		s.__t[tag] = true
		if R.tagged then
			R.tagged(s, tag, true)
		end
	end
end
function I.RemoveTag(s, tag)
	if s.__t and s.__t[tag] then
		s.__t[tag] = nil
		if R.tagged then
			R.tagged(s, tag, false)
		end
	end
end
function I.GetActor()
	return nil
end
R.setters.Instance = { Name = function(s, v)
	put(s, "Name", v)
end }
R.getters.Object = { ClassName = function(s)
	return s.__n.name
end }

G.Instance = {
	new = function(name, parent)
		if isUnknown(name) then
			R.note()
			return unknown("Instance.new()")
		end
		if type(name) ~= "string" then
			fail(`invalid argument #1 to 'new' (string expected, got {shown(name)})`)
		end
		local c = class(name)
		if not c or not c.creatable then
			fail(`Unable to create an Instance of type "{name}"`)
		end
		local out = new(name, R.side)
		born(out)
		if R.creating then
			R.creating(out)
		end
		tally("Instance.new")
		if parent ~= nil then
			out.Parent = parent
		end
		return out
	end,
	fromExisting = function(x)
		return R.copy(x, R.side)
	end,
}
return ""
