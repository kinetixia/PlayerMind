-- The parts of the engine a game talks to: services, players, characters, remotes, storage.
local host, R = host, RT
local G, kind, fail, shown = R.G, host.kind, host.fail, R.shown
local new, sig, emit, put, read, kids, find, fire, where, tally = R.new, R.sig, R.emit, R.put, R.read, R.kids, R.find, R.fire, R.where, R.tally
local SERVER, isInstance, isUnknown, text = R.SERVER, R.isInstance, R.isUnknown, R.text
local V3, V2, M = vector.create, R.V2, R.methods
local function on(name)
	M[name] = M[name] or {}
	return M[name]
end
local function getter(name)
	R.getters[name] = R.getters[name] or {}
	return R.getters[name]
end
local function setter(name)
	R.setters[name] = R.setters[name] or {}
	return R.setters[name]
end
local function default(name, t)
	R.defaults[name] = t
end
-- Engine work at a later time. It belongs to a side, not to a script.
local function later(t, f, side)
	return R.push(R.time + t, coroutine.create(f), { side = side or R.side, kind = "engine" })
end
R.later = later
R.clients = {}
local function wanted(v, class, n, what)
	if isUnknown(v) then
		R.note()
		return false
	end
	if not isInstance(v) or not v.__n.isa[class] then
		fail(if v == nil then `Argument {n} missing or nil` else `Unable to cast {if isInstance(v) then v.__n.name else shown(v)} to {class}`)
	end
	return true
end
local function called(f, n, what)
	if type(f) ~= "function" and not isUnknown(f) then
		fail(`invalid argument #{n} to '{what}' (function expected, got {shown(f)})`)
	end
end

---------------------------------------------------------------- what crosses the network
local function pack(v, from, to, seen, depth)
	local k = type(v)
	if k == "function" or k == "thread" or k == "userdata" then
		return nil
	elseif isUnknown(v) then
		return v
	elseif isInstance(v) then
		-- The other side only knows what both can see.
		if v.__o and v.__o ~= to or to ~= SERVER and from ~= to and (R.inside(v, R.game, SERVER) == false or R.inside(v, R.service("ServerStorage"), SERVER) or R.inside(v, R.service("ServerScriptService"), SERVER)) then
			return nil
		end
		return v
	elseif k ~= "table" or kind(v) then
		return v
	end
	if seen[v] then
		fail("tables cannot be cyclic")
	end
	seen[v] = true
	local out = {}
	if #v > 0 then
		for i = 1, #v do
			out[i] = pack(v[i], from, to, seen)
		end
	else
		for key, x in v do
			out[if type(key) == "number" then tostring(key) elseif type(key) == "string" then key else tostring(key)] = pack(x, from, to, seen)
		end
	end
	seen[v] = nil
	return out
end
local function packed(from, to, ...)
	local a = table.pack(...)
	for i = 1, a.n do
		a[i] = pack(a[i], from, to, {})
	end
	return a
end
R.packed = packed
local function size(v)
	local k = type(v)
	if k == "string" then
		return #v + 2
	elseif k == "number" then
		return 9
	elseif k == "table" and not kind(v) then
		local n = 2
		for key, x in v do
			n += size(x) + (if type(key) == "string" then #key + 2 else 0)
		end
		return n
	end
	local t = kind(v)
	return if t == "CFrame" then 20 elseif t == "Vector3" then 13 elseif t == "Instance" then 5 else 2
end
R.traffic, R.seenArgs = {}, {}
local function traffic(self, way, args, times)
	local name = R.nameOf(self, SERVER)
	if R.measuring == true then
		local key = `{way}|{name}|{where()}`
		local t = R.traffic[key]
		if not t then
			t = { calls = 0, bytes = 0, class = self.ClassName }
			R.traffic[key] = t
		end
		t.calls += times or 1
		local n = 9
		for i = 1, args.n do
			n += size(args[i])
		end
		t.bytes += n * (times or 1)
	end
	if way == "up" and R.sent then
		table.insert(R.sent, { name = name, first = args[1], args = args, x = self })
	end
	if way == "up" and not R.attacking then
		-- Real arguments, kept as the starting point for checking what the server accepts.
		local s = R.seenArgs[self]
		if not s then
			s = {}
			R.seenArgs[self] = s
		end
		-- One remote can carry many requests, each with its name first. Every name gets a place.
		local name, same = if type(args[1]) == "string" then args[1] else "", 0
		for _, a in s do
			if (if type(a[1]) == "string" then a[1] else "") == name then
				same += 1
			end
		end
		args.by = self and R.side.player
		local room = #s < (if name == "" then 6 else 24) and same < 6
		if room then
			table.insert(s, args)
		else
			-- A message that did something shows more than one that was refused.
			for i, a in s do
				if a.did == false and (if type(a[1]) == "string" then a[1] else "") == name then
					s[i], room = args, true
					break
				end
			end
		end
		if room and R.remember and args.by then
			args.before = R.remember(args.by)
		end
	end
end
local PING = 0.05
local function deliver(self, event, side, ...)
	local s = sig(self, event)
	local args = table.pack(...)
	later(PING, function()
		if fire(s, side, unpack(args, 1, args.n)) == 0 then
			-- Roblox keeps events until somebody listens.
			s.__queue = s.__queue or {}
			if #s.__queue < 64 then
				table.insert(s.__queue, { side = side, args = args })
			end
		end
	end, side)
end
R.unheard = {}
R.connected = function(s, c)
	local owner = s.__owner
	if owner then
		local name = s.__name
		local side = c.ctx.side
		if owner.__n.isa.BaseRemoteEvent then
			if name == "OnServerEvent" and side ~= SERVER then
				fail("OnServerEvent can only be used on the server")
			elseif name == "OnClientEvent" and side == SERVER then
				fail("OnClientEvent can only be used on the client")
			end
		elseif owner.__n.name == "RunService" and side == SERVER and (name == "RenderStepped" or name == "PreRender") then
			fail(`{name} event can only be used from local scripts`)
		end
		if name == "DescendantAdded" or name == "DescendantRemoving" then
			R.watchDescendants = true
		elseif name == "AncestryChanged" then
			R.watchAncestry = true
		end
	end
	local q = s.__queue
	if q then
		s.__queue = nil
		local rest = {}
		for _, item in q do
			if item.side == c.ctx.side then
				later(0, function()
					fire(s, item.side, unpack(item.args, 1, item.args.n))
				end, item.side)
			else
				table.insert(rest, item)
			end
		end
		if #rest > 0 then
			s.__queue = rest
		end
	end
end
local function clientOnly(name)
	if R.side == SERVER then
		fail(`{name} can only be called from the client`)
	end
end
local function serverOnly(name)
	if R.side ~= SERVER then
		fail(`{name} can only be called from the server`)
	end
end
for _, name in { "RemoteEvent", "UnreliableRemoteEvent" } do
	local m = on(name)
	function m.FireServer(s, ...)
		clientOnly("FireServer")
		local from = R.side
		local a = packed(from, SERVER, ...)
		tally("FireServer")
		traffic(s, "up", a)
		if s.__o then
			return -- A remote this client made itself. Nobody else has it.
		end
		deliver(s, "OnServerEvent", SERVER, from.player, unpack(a, 1, a.n))
	end
	function m.FireClient(s, player, ...)
		serverOnly("FireClient")
		if not wanted(player, "Player", 1, "FireClient") then
			return
		end
		local to = player.__side
		if to and not to.left then
			local a = packed(SERVER, to, ...)
			tally("FireClient")
			traffic(s, "down", a)
			deliver(s, "OnClientEvent", to, unpack(a, 1, a.n))
		end
	end
	function m.FireAllClients(s, ...)
		serverOnly("FireAllClients")
		tally("FireAllClients")
		local n = 0
		for _, c in R.clients do
			if not c.left then
				n += 1
				local a = packed(SERVER, c, ...)
				deliver(s, "OnClientEvent", c, unpack(a, 1, a.n))
			end
		end
		traffic(s, "down", packed(SERVER, SERVER, ...), n)
	end
end
-- Run a callback on the other side and bring back what it returns.
local function invoke(self, name, side, from, ...)
	local co = coroutine.running()
	local ctx = R.ctxOf[co] or R.current()
	local place = where()
	if not coroutine.isyieldable() then
		fail("attempt to yield across metamethod/C-call boundary")
	end
	local args, done = table.pack(...), false
	local function run()
		local cb = self.__b and self.__b[name]
		if not cb then
			self.__waiting = self.__waiting or {}
			table.insert(self.__waiting, { name = name, run = run, side = side })
			return
		end
		R.start(function()
			local out = table.pack(pcall(cb.fn, unpack(args, 1, args.n)))
			if not out[1] then
				R.report(out[2], coroutine.running(), cb.ctx)
			end
			local back = packed(side, from, unpack(out, 2, out.n))
			R.push(R.time + PING, co, ctx, out[1], unpack(back, 1, back.n))
			done = true
		end, cb.ctx)
	end
	later(PING, run, side)
	later(20, function()
		if not done then
			local waiting = not (self.__b and self.__b[name])
			table.insert(R.stuck, { path = R.nameOf(self, SERVER), name = name, place = place, side = from.name, invoke = true, noHandler = waiting, phase = R.phase })
		end
	end, from)
	local out = table.pack(coroutine.yield())
	if not out[1] then
		error(if type(out[2]) == "string" then out[2] else "The callback failed", 0)
	end
	return unpack(out, 2, out.n)
end
R.callbackSet = function(self, name)
	local w = self.__waiting
	if w and self.__b[name] then
		self.__waiting = nil
		for _, x in w do
			later(0, x.run, x.side)
		end
	end
	if name == "OnServerInvoke" and R.side ~= SERVER then
		fail("OnServerInvoke can only be used on the server")
	end
end
local rf = on("RemoteFunction")
function rf.InvokeServer(s, ...)
	clientOnly("InvokeServer")
	local from = R.side
	local a = packed(from, SERVER, ...)
	tally("InvokeServer")
	traffic(s, "up", a)
	return invoke(s, "OnServerInvoke", SERVER, from, from.player, unpack(a, 1, a.n))
end
function rf.InvokeClient(s, player, ...)
	serverOnly("InvokeClient")
	if not wanted(player, "Player", 1, "InvokeClient") then
		return nil
	end
	local a = packed(SERVER, player.__side, ...)
	return invoke(s, "OnClientInvoke", player.__side, SERVER, unpack(a, 1, a.n))
end
on("BindableEvent").Fire = function(s, ...)
	local a = packed(R.side, R.side, ...)
	fire(sig(s, "Event"), R.side, unpack(a, 1, a.n))
end
on("BindableFunction").Invoke = function(s, ...)
	local cb = s.__b and s.__b.OnInvoke
	local began = R.time
	while not cb do
		R.hold(0.1)
		cb = s.__b and s.__b.OnInvoke
		if R.time - began > 20 then
			table.insert(R.stuck, { path = R.nameOf(s, SERVER), name = "OnInvoke", place = where(), side = R.side.name, invoke = true, noHandler = true, phase = R.phase })
			R.hold(1e9)
		end
	end
	return cb.fn(...)
end

---------------------------------------------------------------- parts and models
local bp, bpg, bps = on("BasePart"), getter("BasePart"), setter("BasePart")
local function cf(s)
	return read(s, "CFrame") or G.CFrame.identity
end
R.cf = cf
local function spot(c)
	return V3(c[1], c[2], c[3])
end
local function place(s, c)
	put(s, "CFrame", c)
	local x = s.__s
	if x then
		for _, name in { "Position", "Orientation", "Rotation" } do
			if x["=" .. name] then
				fire(x["=" .. name], nil)
			end
		end
	end
end
R.place = place
bps.CFrame = place
bpg.CFrame = cf
function bpg.Position(s)
	return spot(cf(s))
end
function bps.Position(s, v)
	local c = cf(s)
	place(s, c - spot(c) + v)
end
local function angles(s)
	local x, y, z = cf(s):ToEulerAnglesYXZ()
	return V3(math.deg(x), math.deg(y), math.deg(z))
end
bpg.Orientation, bpg.Rotation = angles, angles
function bps.Orientation(s, v)
	local p = spot(cf(s))
	place(s, R.yxz(math.rad(v.X), math.rad(v.Y), math.rad(v.Z)) + p)
end
bps.Rotation = bps.Orientation
function bps.Size(s, v)
	put(s, "Size", vector.max(v, V3(0.001, 0.001, 0.001)))
end
function bpg.BrickColor(s)
	return s.__p.BrickColor or R.nearest(s.Color)
end
function bps.BrickColor(s, v)
	put(s, "BrickColor", v)
	put(s, "Color", v.Color)
end
function bps.Color(s, v)
	s.__p.BrickColor = nil
	put(s, "Color", v)
end
function bpg.Mass(s)
	local v = s.Size
	return v.X * v.Y * v.Z * 0.7
end
bpg.AssemblyMass = bpg.Mass
function bpg.AssemblyRootPart(s)
	return s
end
function bpg.AssemblyCenterOfMass(s)
	return spot(cf(s))
end
function bpg.CenterOfMass()
	return vector.zero
end
function bpg.ExtentsCFrame(s)
	return cf(s)
end
function bpg.ExtentsSize(s)
	return s.Size
end
function bpg.AssemblyLinearVelocity(s)
	return read(s, "AssemblyLinearVelocity") or read(s, "Velocity") or vector.zero
end
bpg.Velocity = bpg.AssemblyLinearVelocity
function bp.GetMass(s)
	return bpg.Mass(s)
end
function bp.GetTouchingParts(s)
	tally("GetTouchingParts")
	return {}
end
function bp.GetConnectedParts(s)
	return { s }
end
function bp.GetRootPart(s)
	return s
end
local function owner(s)
	if s.Anchored then
		fail("Network Ownership API cannot be called on Anchored parts or parts welded to Anchored parts.")
	elseif not R.inside(s, R.service("Workspace"), SERVER) then
		fail("Can only call Network Ownership API on a part that is descendant of Workspace")
	end
end
function bp.SetNetworkOwner(s, p)
	serverOnly("Network Ownership API")
	owner(s)
	s.__net = p
end
function bp.GetNetworkOwner(s)
	owner(s)
	return s.__net
end
function bp.SetNetworkOwnershipAuto(s)
	owner(s)
	s.__net = nil
end
function bp.IsGrounded(s)
	return s.Anchored
end
function bp.GetVelocityAtPosition(s)
	return bpg.AssemblyLinearVelocity(s)
end
function bp.GetClosestPointOnSurface(s)
	return spot(cf(s))
end
local pv = on("PVInstance")
local function parts(m)
	local out = {}
	for _, x in R.descendants(m, R.side) do
		if x.__n.isa.BasePart then
			table.insert(out, x)
		end
	end
	return out
end
local function box(m)
	local list = parts(m)
	if #list == 0 then
		return G.CFrame.identity, vector.zero
	end
	local lo, hi = V3(math.huge, math.huge, math.huge), V3(-math.huge, -math.huge, -math.huge)
	for _, x in list do
		local c, h = cf(x), x.Size / 2
		local e = V3(math.abs(c[4]) * h.X + math.abs(c[5]) * h.Y + math.abs(c[6]) * h.Z, math.abs(c[7]) * h.X + math.abs(c[8]) * h.Y + math.abs(c[9]) * h.Z, math.abs(c[10]) * h.X + math.abs(c[11]) * h.Y + math.abs(c[12]) * h.Z)
		lo, hi = vector.min(lo, spot(c) - e), vector.max(hi, spot(c) + e)
	end
	return R.at((lo + hi) / 2), hi - lo
end
local function pivot(s)
	if s.__n.isa.BasePart then
		return cf(s)
	end
	local pp = read(s, "PrimaryPart")
	if pp and not pp.__d then
		return cf(pp)
	end
	return read(s, "WorldPivot") or (box(s))
end
R.pivot = pivot
local function pivotTo(s, to)
	if kind(to) ~= "CFrame" then
		if isUnknown(to) then
			R.note()
			return
		end
		fail(`Argument 1 missing or nil`)
	end
	if s.__n.isa.BasePart then
		return place(s, to)
	end
	local d = R.mul(to, R.inverse(pivot(s)))
	for _, x in parts(s) do
		place(x, R.mul(d, cf(x)))
	end
	put(s, "WorldPivot", to)
end
R.pivotTo = pivotTo
function pv.GetPivot(s)
	return pivot(s)
end
function pv.PivotTo(s, to)
	tally("PivotTo")
	pivotTo(s, to)
end
local mo = on("Model")
function mo.GetBoundingBox(s)
	return box(s)
end
function mo.GetExtentsSize(s)
	local _, z = box(s)
	return z
end
function mo.MoveTo(s, p)
	local c = pivot(s)
	pivotTo(s, c - spot(c) + p)
end
mo.moveTo = mo.MoveTo
function mo.TranslateBy(s, d)
	pivotTo(s, pivot(s) + d)
end
function mo.SetPrimaryPartCFrame(s, c)
	if not read(s, "PrimaryPart") then
		fail("Model:SetPrimaryPartCFrame() failed because no PrimaryPart has been set, or the PrimaryPart no longer exists. Please set Model.PrimaryPart before using this.")
	end
	pivotTo(s, c)
end
function mo.GetPrimaryPartCFrame(s)
	local pp = read(s, "PrimaryPart")
	if not pp then
		fail("Model:GetPrimaryPartCFrame() failed because no PrimaryPart has been set, or the PrimaryPart no longer exists. Please set Model.PrimaryPart before using this.")
	end
	return cf(pp)
end
function mo.GetScale(s)
	return s.__scale or 1
end
function mo.ScaleTo(s, n)
	s.__scale = n
end
local at = getter("Attachment")
function at.WorldCFrame(s)
	local p = R.parentOf(s, R.side)
	local own = read(s, "CFrame") or G.CFrame.identity
	return if p and p.__n.isa.BasePart then R.mul(cf(p), own) else own
end
function at.WorldPosition(s)
	return spot(at.WorldCFrame(s))
end
function at.Position(s)
	return spot(read(s, "CFrame") or G.CFrame.identity)
end
setter("Attachment").Position = function(s, v)
	put(s, "CFrame", R.at(v))
end

---------------------------------------------------------------- the world
local w = on("WorldRoot")
local function allowed(params)
	local list, set = if params then params.FilterDescendantsInstances else {}, {}
	for _, x in list do
		if isInstance(x) then
			set[x] = true
		end
	end
	local include = params and params.FilterType.Name ~= "Exclude" and params.FilterType.Name ~= "Blacklist"
	return function(x)
		local p, hit = x, false
		while p do
			if set[p] then
				hit = true
				break
			end
			p = p.__u
		end
		return hit == (include or false)
	end
end
local function worldParts()
	-- Parts change rarely compared with how often games look for them.
	if not R.partList or R.partTime ~= R.time then
		R.partList, R.partTime = parts(R.service("Workspace")), R.time
	end
	return R.partList
end
local function cast(from, dir, ok)
	local best, bestT, normal
	local len = vector.magnitude(dir)
	for _, x in worldParts() do
		local c, h = cf(x), x.Size / 2
		local p = spot(c)
		-- Skip what lies too far away before doing the exact test.
		if vector.magnitude(p - from) > len + vector.magnitude(h) then
			continue
		end
		local i = R.inverse(c)
		local o, d = R.spin(i, from) + spot(i), R.spin(i, dir)
		local t0, t1, n = 0, 1, nil
		for _, a in { "X", "Y", "Z" } do
			local oo, dd, hh = o[a], d[a], h[a]
			if math.abs(dd) < 1e-9 then
				if math.abs(oo) > hh then
					t0 = 2
					break
				end
			else
				local a0, a1 = (-hh - oo) / dd, (hh - oo) / dd
				local s = -1
				if a0 > a1 then
					a0, a1, s = a1, a0, 1
				end
				if a0 > t0 then
					t0 = a0
					n = if a == "X" then V3(s, 0, 0) elseif a == "Y" then V3(0, s, 0) else V3(0, 0, s)
				end
				t1 = math.min(t1, a1)
			end
		end
		if n and t0 <= t1 and (not bestT or t0 < bestT) and x.CanQuery and ok(x) then
			best, bestT, normal = x, t0, R.spin(c, n)
		end
	end
	return best, bestT, normal
end
local function v3(v, n, what)
	if kind(v) ~= "Vector3" then
		if isUnknown(v) then
			R.note()
			return nil
		end
		fail(if v == nil then `Argument {n} missing or nil` else `Unable to cast {shown(v)} to Vector3`)
	end
	return v
end
function w.Raycast(s, from, dir, params)
	tally("Raycast")
	if not v3(from, 1) or not v3(dir, 2) then
		return nil
	end
	local x, t, n = cast(from, dir, allowed(params))
	if not x then
		if R.service("Workspace").__q then
			R.note(nil, true)
		end
		return nil
	end
	return R.hit(x, from + dir * t, n, x.Material, vector.magnitude(dir) * t)
end
function w.Blockcast(s, c, _, dir, params)
	return w.Raycast(s, c.Position, dir, params)
end
function w.Spherecast(s, p, _, dir, params)
	return w.Raycast(s, p, dir, params)
end
function w.Shapecast(s, p, dir, params)
	return w.Raycast(s, p.Position, dir, params)
end
local function oldRay(include)
	return function(s, ray, list)
		tally("FindPartOnRay")
		local x, t, n = cast(ray.Origin, ray.Direction, allowed({ FilterDescendantsInstances = if isInstance(list) then { list } else list or {}, FilterType = { Name = if include then "Include" else "Exclude" } }))
		if not x then
			R.note(nil, true)
			return nil, ray.Origin + ray.Direction, vector.zero, G.Enum.Material.Air
		end
		return x, ray.Origin + ray.Direction * t, n, x.Material
	end
end
w.FindPartOnRay, w.FindPartOnRayWithIgnoreList, w.FindPartOnRayWithWhitelist = oldRay(), oldRay(), oldRay(true)
w.findPartOnRay = w.FindPartOnRay
local function near(center, reach, ok)
	local out = {}
	for _, x in worldParts() do
		local d = vector.abs(spot(cf(x)) - center)
		local h = x.Size / 2 + reach
		if d.X <= h.X and d.Y <= h.Y and d.Z <= h.Z and x.CanQuery and ok(x) then
			table.insert(out, x)
		end
	end
	tally("Spatial query", #worldParts())
	return out
end
function w.GetPartBoundsInBox(s, c, z, params)
	return near(spot(c), z / 2, allowed(params))
end
function w.GetPartBoundsInRadius(s, p, r, params)
	return near(p, V3(r, r, r), allowed(params))
end
function w.GetPartsInPart(s, x, params)
	local ok = allowed(params)
	return near(spot(cf(x)), x.Size / 2, function(y)
		return y ~= x and ok(y)
	end)
end
function w.FindPartsInRegion3(s, r, ignore)
	return near(spot(r.CFrame), r.Size / 2, function(x)
		return not ignore or x ~= ignore and not R.inside(x, ignore, R.side)
	end)
end
function w.FindPartsInRegion3WithIgnoreList(s, r, list)
	return near(spot(r.CFrame), r.Size / 2, allowed({ FilterDescendantsInstances = list, FilterType = { Name = "Exclude" } }))
end
function w.FindPartsInRegion3WithWhiteList(s, r, list)
	return near(spot(r.CFrame), r.Size / 2, allowed({ FilterDescendantsInstances = list, FilterType = { Name = "Include" } }))
end
function w.BulkMoveTo(s, list, frames)
	for i, x in list do
		place(x, frames[i])
	end
end
local ws = on("Workspace")
function ws.GetServerTimeNow()
	return R.clock()
end
function ws.GetRealPhysicsFPS()
	return 60
end
function ws.GetNumAwakeParts()
	return 0
end
local wsg = getter("Workspace")
function wsg.CurrentCamera(s)
	local side = R.side
	if side == SERVER then
		return nil
	end
	if not side.camera then
		side.camera = new("Camera", side)
		side.camera.__p.CFrame = G.CFrame.new(0, 20, 20)
	end
	return read(s, "CurrentCamera") or side.camera
end
function wsg.DistributedGameTime()
	return R.time
end
function wsg.Terrain(s)
	return find(s, "Terrain", R.side)
end
local cam = on("Camera")
getter("Camera").ViewportSize = function()
	return R.viewport
end
R.viewport = V2(1920, 1080)
local function toScreen(s, p)
	local v = R.inverse(read(s, "CFrame") or G.CFrame.identity) * p
	local depth = -v.Z
	local f = R.viewport.Y / 2 / math.tan(math.rad(35))
	return V3(R.viewport.X / 2 + v.X / math.max(depth, 0.01) * f, R.viewport.Y / 2 - v.Y / math.max(depth, 0.01) * f, depth), depth > 0
end
cam.WorldToViewportPoint, cam.WorldToScreenPoint = toScreen, toScreen
function cam.ViewportPointToRay(s, x, y)
	local c = read(s, "CFrame") or G.CFrame.identity
	return G.Ray.new(c.Position, c.LookVector)
end
cam.ScreenPointToRay = cam.ViewportPointToRay
function cam.GetPartsObscuringTarget()
	return {}
end
getter("Camera").CoordinateFrame = function(s)
	return read(s, "CFrame")
end
setter("Camera").CoordinateFrame = function(s, v)
	put(s, "CFrame", v)
end

---------------------------------------------------------------- humanoids and characters
default("Humanoid", { Health = 100, WalkSpeed = 16 })
local hm, hg, hs = on("Humanoid"), getter("Humanoid"), setter("Humanoid")
function hs.Health(s, v)
	local old = s.__p.Health or 100
	v = math.clamp(if v ~= v then 0 else v, 0, s.MaxHealth)
	if s.__dead then
		return
	end
	put(s, "Health", v)
	if v ~= old then
		emit(s, "HealthChanged", nil, v)
	end
	if v <= 0 and R.side == SERVER then
		s.__dead = true
		emit(s, "StateChanged", nil, G.Enum.HumanoidStateType.Running, G.Enum.HumanoidStateType.Dead)
		emit(s, "Died", nil)
		if s.__died then
			s.__died()
		end
	end
end
setter("Humanoid").MaxHealth = function(s, v)
	put(s, "MaxHealth", v)
	if (s.__p.Health or 100) > v then
		hs.Health(s, v)
	end
end
function hm.TakeDamage(s, n)
	if type(n) ~= "number" then
		if isUnknown(n) then
			return
		end
		fail(`Argument 1 missing or nil`)
	end
	local c = R.parentOf(s, SERVER)
	if not (c and c:FindFirstChildOfClass("ForceField")) then
		hs.Health(s, (s.__p.Health or 100) - n)
	end
end
hm.takeDamage = hm.TakeDamage
function hg.RootPart(s)
	local c = R.parentOf(s, R.side)
	return if c then find(c, "HumanoidRootPart", R.side) else nil
end
function hg.MoveDirection()
	return vector.zero
end
function hg.FloorMaterial()
	return G.Enum.Material.Plastic
end
function hm.GetState(s)
	return if s.__dead then G.Enum.HumanoidStateType.Dead else s.__state or G.Enum.HumanoidStateType.Running
end
function hm.ChangeState(s, v)
	local old = hm.GetState(s)
	local to = if kind(v) == "EnumItem" then v else R.enum("HumanoidStateType", v)
	if to == G.Enum.HumanoidStateType.Dead then
		return hs.Health(s, 0)
	end
	s.__state = to
	emit(s, "StateChanged", nil, old, to)
end
function hm.GetStateEnabled()
	return true
end
function hm.MoveTo(s, p, part)
	if not v3(p, 1) then
		return
	end
	local root = hg.RootPart(s)
	if not root then
		return
	end
	local from = spot(cf(root))
	local t = math.min(vector.magnitude((p - from) * V3(1, 0, 1)) / math.max(s.WalkSpeed, 0.1), 8)
	s.__walk = (s.__walk or 0) + 1
	local turn = s.__walk
	later(t, function()
		if s.__walk == turn and not s.__d and not root.__d then
			pivotTo(R.parentOf(root, SERVER), R.look(V3(p.X, from.Y, p.Z), V3(p.X, from.Y, p.Z) + (if t > 0.01 then (p - from) * V3(1, 0, 1) else V3(0, 0, -1))))
			emit(s, "MoveToFinished", nil, t < 8)
		end
	end)
end
hm.moveTo = hm.MoveTo
function hm.Move() end
function hm.EquipTool(s, tool)
	if not wanted(tool, "Tool", 1) then
		return
	end
	local c = R.parentOf(s, R.side)
	hm.UnequipTools(s)
	R.setParent(tool, c)
end
function hm.UnequipTools(s)
	local c = R.parentOf(s, R.side)
	local p = c and R.playerOf(c)
	for _, x in if c then kids(c, R.side) else {} do
		if x.__n.isa.Tool then
			R.setParent(x, if p then find(p, "Backpack", SERVER) else nil)
		end
	end
end
function hm.AddAccessory(s, a)
	R.setParent(a, R.parentOf(s, R.side))
end
function hm.GetAccessories(s)
	return {}
end
function hm.ApplyDescription() end
hm.ApplyDescriptionAsync, hm.ApplyDescriptionReset = hm.ApplyDescription, hm.ApplyDescription
function hm.GetAppliedDescription()
	return new("HumanoidDescription", R.side)
end
function hm.LoadAnimation(s, a)
	return R.methods.Animator.LoadAnimation(s, a)
end
function hm.GetPlayingAnimationTracks()
	return {}
end
local limbs = { { "Head", V3(0, 1.5, 0), V3(1.2, 1.2, 1.2) }, { "UpperTorso", V3(0, 0.3, 0), V3(2, 1.6, 1) }, { "LowerTorso", V3(0, -0.8, 0), V3(2, 0.4, 1) }, { "LeftUpperArm", V3(-1.5, 0.5, 0), V3(1, 1.2, 1) }, { "LeftLowerArm", V3(-1.5, -0.2, 0), V3(1, 1, 1) }, { "LeftHand", V3(-1.5, -0.9, 0), V3(1, 0.3, 1) }, { "RightUpperArm", V3(1.5, 0.5, 0), V3(1, 1.2, 1) }, { "RightLowerArm", V3(1.5, -0.2, 0), V3(1, 1, 1) }, { "RightHand", V3(1.5, -0.9, 0), V3(1, 0.3, 1) }, { "LeftUpperLeg", V3(-0.5, -1.5, 0), V3(1, 1.2, 1) }, { "LeftLowerLeg", V3(-0.5, -2.2, 0), V3(1, 1.2, 1) }, { "LeftFoot", V3(-0.5, -2.8, 0), V3(1, 0.3, 1) }, { "RightUpperLeg", V3(0.5, -1.5, 0), V3(1, 1.2, 1) }, { "RightLowerLeg", V3(0.5, -2.2, 0), V3(1, 1.2, 1) }, { "RightFoot", V3(0.5, -2.8, 0), V3(1, 0.3, 1) } }
local joints = { Neck = { "Head", "UpperTorso" }, Waist = { "UpperTorso", "LowerTorso" }, Root = { "LowerTorso", "HumanoidRootPart" }, RightShoulder = { "RightUpperArm", "UpperTorso" }, LeftShoulder = { "LeftUpperArm", "UpperTorso" }, RightHip = { "RightUpperLeg", "LowerTorso" }, LeftHip = { "LeftUpperLeg", "LowerTorso" } }
local function child(parent, class, name, props)
	local x = new(class, SERVER)
	x.__p.Name = name or class
	for k, v in props or {} do
		x.__p[k] = v
	end
	x.__u = parent
	table.insert(parent.__k, x)
	return x
end
R.child = child
-- Which rig a game uses isn't in its code, so names that only exist on R6 stay unknown.
local r6 = { Torso = true, ["Left Arm"] = true, ["Right Arm"] = true, ["Left Leg"] = true, ["Right Leg"] = true, Animate = true, ["Body Colors"] = true, Shirt = true, Pants = true, Health = true, Sound = true }
local rootParts = { RootJoint = true, Died = true, Running = true, Jumping = true }
function R.rig(name, at3)
	local m = new("Model", SERVER)
	m.__p.Name = name
	m.__q = r6
	local root = child(m, "Part", "HumanoidRootPart", { Size = V3(2, 2, 1), CFrame = R.at(at3), Transparency = 1 })
	root.__q = rootParts
	child(root, "Attachment", "RootAttachment")
	local by = { HumanoidRootPart = root }
	for _, l in limbs do
		by[l[1]] = child(m, if l[1] == "Head" then "Part" else "MeshPart", l[1], { Size = l[3], CFrame = R.at(at3 + l[2]) })
	end
	for j, pair in joints do
		child(by[pair[1]], "Motor6D", j, { Part0 = by[pair[2]], Part1 = by[pair[1]] })
	end
	child(by.Head, "Decal", "face")
	for _, a in { "HatAttachment", "HairAttachment", "FaceFrontAttachment" } do
		child(by.Head, "Attachment", a)
	end
	child(by.RightHand, "Attachment", "RightGripAttachment")
	by.RightHand.__q, by.LeftHand.__q = { RightGrip = true }, { LeftGrip = true }
	local h = child(m, "Humanoid", nil, { RigType = G.Enum.HumanoidRigType.R15, HipHeight = 2 })
	child(h, "Animator")
	child(h, "HumanoidDescription")
	m.__p.PrimaryPart = root
	return m, h
end

-- Animations have no length outside Roblox, so every track lasts one second.
local track = on("AnimationTrack")
on("Animator").LoadAnimation = function(s, a)
	if isUnknown(a) then
		R.note()
	elseif not isInstance(a) or a.__n.name ~= "Animation" then
		fail(if a == nil then "Argument 1 missing or nil" else "Unable to cast value to Object")
	elseif not R.inside(s, R.game, R.side) then
		fail("Cannot load the AnimationClipProvider Service.")
	end
	local t = new("AnimationTrack", R.side)
	t.__p.Animation = if isUnknown(a) then nil else a
	t.__p.Name = if isUnknown(a) then "Animation" else a.__p.Name
	return t
end
M.AnimationController = { LoadAnimation = M.Animator.LoadAnimation }
function M.Animator.GetPlayingAnimationTracks()
	return {}
end
getter("AnimationTrack").Length = function()
	return 1
end
getter("AnimationTrack").IsPlaying = function(s)
	return s.__play == true
end
function track.Play(s)
	s.__play = true
	s.__turn = (s.__turn or 0) + 1
	local turn = s.__turn
	if not s.Looped then
		later(1, function()
			if s.__turn == turn and s.__play then
				track.Stop(s)
			end
		end)
	end
end
function track.Stop(s)
	if s.__play then
		s.__play = false
		later(0, function()
			emit(s, "Stopped", nil)
			emit(s, "Ended", nil)
		end)
	end
end
function track.GetMarkerReachedSignal(s, name)
	return sig(s, "marker " .. tostring(name))
end

---------------------------------------------------------------- players
local ps, psg = on("Players"), getter("Players")
function psg.LocalPlayer()
	return R.side.player
end
psg.localPlayer = psg.LocalPlayer
function psg.NumPlayers(s)
	return #ps.GetPlayers(s)
end
psg.numPlayers = psg.NumPlayers
psg.MaxPlayers = function(s)
	return s.__p.MaxPlayers or 12
end
function ps.GetPlayers(s)
	local out = {}
	for _, x in s.__k do
		if x.__n.name == "Player" then
			table.insert(out, x)
		end
	end
	return out
end
ps.getPlayers = ps.GetPlayers
function R.playerOf(c)
	for _, p in ps.GetPlayers(R.service("Players")) do
		if p.__p.Character == c then
			return p
		end
	end
	return nil
end
function ps.GetPlayerFromCharacter(s, c)
	if isUnknown(c) then
		R.note()
		return nil
	elseif c ~= nil and not isInstance(c) then
		fail(`Unable to cast value to Object`)
	end
	return if c == nil then nil else R.playerOf(c)
end
ps.getPlayerFromCharacter, ps.playerFromCharacter = ps.GetPlayerFromCharacter, ps.GetPlayerFromCharacter
function ps.GetPlayerByUserId(s, id)
	for _, p in ps.GetPlayers(s) do
		if p.__p.UserId == id then
			return p
		end
	end
	return nil
end
function ps.GetNameFromUserIdAsync(s, id)
	R.hold(0.1)
	local p = ps.GetPlayerByUserId(s, id)
	return if p then p.Name else "Player" .. tostring(id)
end
function ps.GetUserIdFromNameAsync(s, name)
	R.hold(0.1)
	local p = find(s, tostring(name), SERVER)
	return if p then p.UserId else 1
end
function ps.GetUserThumbnailAsync()
	R.hold(0.1)
	return "rbxasset://textures/ui/GuiImagePlaceholder.png", true
end
function ps.CreateHumanoidModelFromUserId()
	R.hold(0.1)
	return (R.rig("Player", vector.zero))
end
ps.CreateHumanoidModelFromDescription = ps.CreateHumanoidModelFromUserId
ps.CreateHumanoidModelFromUserIdAsync, ps.CreateHumanoidModelFromDescriptionAsync = ps.CreateHumanoidModelFromUserId, ps.CreateHumanoidModelFromUserId
function ps.GetHumanoidDescriptionFromUserId()
	R.hold(0.1)
	return new("HumanoidDescription", R.side)
end
ps.GetHumanoidDescriptionFromUserIdAsync = ps.GetHumanoidDescriptionFromUserId
function ps.GetFriendsAsync()
	return R.pages({})
end
local pl = on("Player")
default("Player", { AccountAge = 400, LocaleId = "en-us", FollowUserId = 0 })
function pl.GetMouse(s)
	local side = R.side
	if side == SERVER then
		return nil
	end
	if not side.mouse then
		side.mouse = new("PlayerMouse", side)
	end
	return side.mouse
end
function pl.Kick(s)
	R.kicked = R.kicked or {}
	table.insert(R.kicked, { player = s.Name, place = where(), phase = R.phase })
	local side = s.__side
	later(0, function()
		if side and not side.left then
			R.leave(side)
		end
	end, SERVER)
end
function pl.LoadCharacter(s)
	serverOnly("LoadCharacter")
	R.spawnCharacter(s.__side)
end
pl.LoadCharacterAsync, pl.LoadCharacterWithHumanoidDescription, pl.LoadCharacterWithHumanoidDescriptionAsync = pl.LoadCharacter, pl.LoadCharacter, pl.LoadCharacter
function pl.IsInGroup()
	return false
end
pl.IsInGroupAsync, pl.IsFriendsWith, pl.IsFriendsWithAsync, pl.IsBestFriendsWith = pl.IsInGroup, pl.IsInGroup, pl.IsInGroup, pl.IsInGroup
function pl.GetRankInGroup()
	return 0
end
pl.GetRankInGroupAsync = pl.GetRankInGroup
function pl.GetRoleInGroup()
	return "Guest"
end
pl.GetRoleInGroupAsync = pl.GetRoleInGroup
function pl.GetJoinData()
	return { Members = {}, TeleportData = nil }
end
function pl.GetNetworkPing()
	return PING
end
function pl.HasAppearanceLoaded()
	return true
end
function pl.RequestStreamAroundAsync() end
function pl.ClearCharacterAppearance() end
function pl.DistanceFromCharacter(s, p)
	local c = s.__p.Character
	local r = c and find(c, "HumanoidRootPart", SERVER)
	return if r then vector.magnitude(spot(cf(r)) - p) else 0
end
setter("Player").Team = function(s, v)
	local old = s.__p.Team
	put(s, "Team", v)
	put(s, "Neutral", v == nil)
	if old and old ~= v then
		emit(old, "PlayerRemoved", nil, s)
	end
	if v and old ~= v then
		put(s, "TeamColor", v.TeamColor)
		emit(v, "PlayerAdded", nil, s)
	end
end
setter("Player").TeamColor = function(s, v)
	for _, t in kids(R.service("Teams"), SERVER) do
		if t.TeamColor == v then
			s.Team = t
		end
	end
	put(s, "TeamColor", v)
end
on("Team").GetPlayers = function(s)
	local out = {}
	for _, p in ps.GetPlayers(R.service("Players")) do
		if p.__p.Team == s then
			table.insert(out, p)
		end
	end
	return out
end
on("Teams").GetTeams = function(s)
	return kids(s, SERVER)
end
local mg = getter("Mouse")
function mg.Hit()
	return G.CFrame.new(0, 0, -10)
end
mg.hit = mg.Hit
function mg.Target()
	R.note(nil, true)
	return nil
end
mg.target = mg.Target
function mg.X()
	return R.viewport.X / 2
end
function mg.Y()
	return R.viewport.Y / 2
end
function mg.UnitRay()
	return G.Ray.new(V3(0, 20, 20), V3(0, 0, -1))
end
function mg.Origin()
	return G.CFrame.new(0, 20, 20)
end
function mg.ViewSizeX()
	return R.viewport.X
end
function mg.ViewSizeY()
	return R.viewport.Y
end
local tl = on("Tool")
function tl.Activate(s)
	emit(s, "Activated", nil)
end
function tl.Deactivate(s)
	emit(s, "Deactivated", nil)
end

---------------------------------------------------------------- storage
R.stores, R.saves, R.removed, R.outage = {}, {}, {}, false
local function storable(v, seen)
	local k = type(v)
	if k == "table" and not kind(v) then
		if seen[v] then
			fail("104: Cannot store cyclic table in data store. Data stores can only accept valid UTF-8 characters.")
		end
		seen[v] = true
		local out = {}
		local array = #v > 0
		for key, x in v do
			if array and type(key) ~= "number" or not array and type(key) ~= "string" and type(key) ~= "number" then
				if array then
					continue
				end
				fail("104: Cannot store Dictionary in data store. Data stores can only accept valid UTF-8 characters.")
			end
			out[if array then key else tostring(key)] = storable(x, seen)
		end
		seen[v] = nil
		return out
	elseif k == "string" or k == "number" or k == "boolean" or v == nil then
		if v ~= v then
			fail("104: Cannot store NaN in data store.")
		end
		return v
	elseif isUnknown(v) then
		return v
	end
	fail(`104: Cannot store {if isInstance(v) then "Instance" else shown(v)} in data store. Data stores can only accept valid UTF-8 characters.`)
end
local function deep(v)
	if type(v) ~= "table" or kind(v) or isUnknown(v) then
		return v
	end
	local out = {}
	for k, x in v do
		out[k] = deep(x)
	end
	return out
end
R.deep = deep
local function store(s, key)
	serverOnly("DataStore")
	if type(key) ~= "string" then
		if type(key) == "number" then
			key = tostring(key)
		elseif isUnknown(key) then
			R.note()
			key = "?"
		else
			fail("Argument 1 missing or nil")
		end
	end
	if #key == 0 then
		fail("101: Key name can't be empty.")
	elseif #key > 50 then
		fail("102: Key name exceeds the 50 character limit.")
	end
	R.hold(if R.shutting then 0.7 else 0.1)
	if R.outage then
		fail("502: API Services rejected request with error. HTTP 500 (Internal Server Error)")
	end
	return key
end
local function saved(s, key, v)
	local old = s.__data[key]
	local ok, clean = pcall(storable, v, {})
	if not ok then
		-- Games wrap saving in pcall, so nobody would hear that this can never be saved.
		if not R.attacking and not R.unsavable and R.metUnknown() ~= "hard" then
			R.unsavable = { store = s.__p.Name, at = where(), why = tostring(clean) }
		end
		error(clean, 0)
	end
	s.__data[key] = clean
	table.insert(R.saves, { store = s.__p.Name, key = key, phase = R.phase, place = where(), at = R.time, old = old, value = s.__data[key], hard = R.metUnknown() == "hard" or nil })
end
local keyInfo = R.record("DataStoreKeyInfo", { "Version", "CreatedTime", "UpdatedTime" }, { GetUserIds = function()
	return {}
end, GetMetadata = function()
	return {}
end })
local function info()
	return keyInfo("1", R.epoch * 1000, R.clock() * 1000)
end
for _, name in { "GlobalDataStore", "DataStore", "OrderedDataStore" } do
	local d = on(name)
	function d.GetAsync(s, key)
		key = store(s, key)
		return deep(s.__data[key]), info()
	end
	function d.SetAsync(s, key, v)
		key = store(s, key)
		if v == nil then
			fail("Argument 2 missing or nil")
		elseif name == "OrderedDataStore" and (type(v) ~= "number" or v % 1 ~= 0) and not isUnknown(v) then
			fail(`103: {shown(v)} is not allowed in data stores.`)
		end
		saved(s, key, v)
		return "1"
	end
	function d.UpdateAsync(s, key, f)
		called(f, 2, "UpdateAsync")
		key = store(s, key)
		local v = f(deep(s.__data[key]), info())
		if v ~= nil then
			saved(s, key, v)
		end
		return deep(s.__data[key]), info()
	end
	function d.IncrementAsync(s, key, n)
		key = store(s, key)
		saved(s, key, (tonumber(s.__data[key]) or 0) + (n or 1))
		return s.__data[key]
	end
	function d.RemoveAsync(s, key)
		key = store(s, key)
		local old = s.__data[key]
		s.__data[key] = nil
		R.removed[s.__p.Name .. "/" .. key] = where()
		return old
	end
	function d.ListKeysAsync(s)
		return R.pages({})
	end
	function d.GetVersionAsync()
		R.hold(0.1)
		return nil
	end
end
local pagesMeta = { __kind = "Pages", __metatable = "The metatable is locked" }
pagesMeta.__index = function(s, k)
	if k == "IsFinished" then
		return true
	elseif k == "GetCurrentPage" then
		return function()
			return s.__list
		end
	elseif k == "AdvanceToNextPageAsync" then
		return function()
			fail("No pages to advance to")
		end
	end
	fail(`{tostring(k)} is not a valid member of Pages`)
end
function R.pages(list)
	return setmetatable({ __list = list }, pagesMeta)
end
function M.OrderedDataStore.GetSortedAsync(s, up, count)
	R.hold(0.1)
	if R.outage then
		fail("502: API Services rejected request with error. HTTP 500 (Internal Server Error)")
	end
	local list = {}
	for k, v in s.__data do
		table.insert(list, { key = k, value = v })
	end
	table.sort(list, function(a, b)
		return if up then a.value < b.value else a.value > b.value
	end)
	return R.pages({ unpack(list, 1, math.min(#list, tonumber(count) or 50)) })
end
local dss = on("DataStoreService")
local function openStore(class)
	return function(s, name, scope)
		serverOnly("DataStoreService")
		if name == nil and class ~= "GlobalDataStore" then
			fail("Argument 1 missing or nil")
		end
		local key = `{class}/{tostring(name)}/{tostring(scope or "global")}`
		if not R.stores[key] then
			local d = new(class, SERVER)
			d.__p.Name = tostring(name or "global")
			d.__data = {}
			R.stores[key] = d
		end
		return R.stores[key]
	end
end
dss.GetDataStore, dss.GetOrderedDataStore, dss.GetGlobalDataStore = openStore("DataStore"), openStore("OrderedDataStore"), openStore("GlobalDataStore")
function dss.GetRequestBudgetForRequestType()
	return 100
end
local mss = on("MemoryStoreService")
local function memory(name)
	local x = { __data = {} }
	local mt = { __kind = "Instance", __metatable = "The metatable is locked" }
	local m = {}
	function m.GetAsync(_, k)
		R.hold(0.05)
		return deep(x.__data[k])
	end
	function m.SetAsync(_, k, v)
		R.hold(0.05)
		x.__data[k] = deep(v)
		return true
	end
	function m.UpdateAsync(_, k, f)
		R.hold(0.05)
		local v = f(deep(x.__data[k]))
		if v ~= nil then
			x.__data[k] = v
		end
		return v
	end
	function m.RemoveAsync(_, k)
		x.__data[k] = nil
	end
	function m.GetRangeAsync()
		local out = {}
		for k, v in x.__data do
			table.insert(out, { key = k, value = v })
		end
		return out
	end
	function m.AddAsync(_, v)
		table.insert(x.__data, v)
	end
	function m.ReadAsync()
		R.hold(1)
		return {}, nil
	end
	function m.ListItemsAsync()
		return R.pages(m.GetRangeAsync())
	end
	mt.__index = function(_, k)
		return m[k] or fail(`{tostring(k)} is not a valid member of {name}`)
	end
	return setmetatable({}, mt)
end
for method, name in { GetSortedMap = "MemoryStoreSortedMap", GetHashMap = "MemoryStoreHashMap", GetQueue = "MemoryStoreQueue" } do
	mss[method] = function(s, id)
		s.__maps = s.__maps or {}
		local key = name .. tostring(id)
		s.__maps[key] = s.__maps[key] or memory(name)
		return s.__maps[key]
	end
end
local msg = on("MessagingService")
function msg.PublishAsync(s, topic, data)
	R.hold(0.05)
	fire(sig(s, "topic " .. tostring(topic)), SERVER, { Data = data, Sent = R.clock() })
end
function msg.SubscribeAsync(s, topic, f)
	called(f, 2, "SubscribeAsync")
	R.hold(0.05)
	return R.connect(sig(s, "topic " .. tostring(topic)), f)
end

---------------------------------------------------------------- the smaller services
local gm, gg = on("DataModel"), getter("DataModel")
local ready = {}
function R.service(name)
	return ready[name]
end
local function service(name, quiet)
	local s = ready[name]
	if not s then
		local c = if type(name) == "string" then R.class(name) else nil
		if not c or not (c.service or c.isa.ServiceProvider or string.match(name, "Service$")) then
			if quiet then
				return nil
			end
			fail(`'{tostring(name)}' is not a valid Service name`)
		end
		s = new(name, SERVER)
		s.__n = table.clone(c)
		s.__n.service = true
		ready[name] = s
		s.__u = R.game
		table.insert(R.game.__k, s)
	end
	return s
end
R.open = service
local sp = on("ServiceProvider")
function sp.GetService(_, name)
	if isUnknown(name) then
		R.note()
		return name
	end
	return service(name)
end
sp.getService, sp.service = sp.GetService, sp.GetService
function sp.FindService(_, name)
	return service(name, true)
end
function gm.IsLoaded()
	return true
end
function gm.BindToClose(s, a, b)
	serverOnly("BindToClose")
	local f = b or a
	called(f, 1, "BindToClose")
	R.closing = R.closing or {}
	table.insert(R.closing, { fn = f, ctx = R.context("BindToClose") })
end
gg.PlaceId = function()
	return R.placeId or 1818
end
gg.GameId = function()
	return 13058
end
gg.JobId = function()
	return "00000000-0000-4000-8000-000000000001"
end
gg.PrivateServerId = function()
	return ""
end
gg.PrivateServerOwnerId = function()
	return 0
end
gg.CreatorId = function()
	return 1
end
gg.PlaceVersion = function()
	return 1
end
gg.Workspace = function()
	return ready.Workspace
end
gg.workspace = gg.Workspace
gg.lighting = function()
	return ready.Lighting
end
gg.RunService = function()
	return service("RunService")
end
local rs = on("RunService")
function rs.IsServer()
	return R.side == SERVER
end
function rs.IsClient()
	return R.side ~= SERVER
end
function rs.IsStudio()
	return false
end
function rs.IsRunning()
	return true
end
rs.IsRunMode, rs.IsEdit = rs.IsStudio, rs.IsStudio
function rs.BindToRenderStep(s, name, order, f)
	clientOnly("RunService:BindToRenderStep")
	called(f, 3, "BindToRenderStep")
	local list = R.side.steps or {}
	R.side.steps = list
	table.insert(list, { name = name, order = tonumber(order) or (if kind(order) == "EnumItem" then order.Value else 0), fn = f, ctx = R.context("render step " .. tostring(name)) })
	table.sort(list, function(a, b)
		return a.order < b.order
	end)
end
function rs.UnbindFromRenderStep(s, name)
	clientOnly("RunService:UnbindFromRenderStep")
	local list = R.side.steps or {}
	for i = #list, 1, -1 do
		if list[i].name == name then
			table.remove(list, i)
			return
		end
	end
	fail(`RunService:UnbindFromRenderStep removed different functions with same reference name {tostring(name)} 0 times.`)
end

local ts, tw = on("TweenService"), on("TweenBase")
local lerpable = { Float32 = 1, Float64 = 1, Int32 = 1, Int64 = 1, Bool = 1, CFrame = 1, Color3 = 1, Vector3 = 1, Vector2 = 1, UDim2 = 1, UDim = 1, Rect = 1, ["?"] = 1 }
function ts.Create(s, x, how, goals)
	tally("TweenService:Create")
	if isUnknown(x) or isUnknown(how) or isUnknown(goals) then
		R.note()
		return R.unknown("Tween")
	elseif not isInstance(x) then
		fail(if x == nil then "Argument 1 missing or nil" else `Unable to cast {shown(x)} to Object`)
	elseif kind(how) ~= "TweenInfo" then
		fail(if how == nil then "Argument 2 missing or nil" else `Unable to cast {shown(how)} to TweenInfo`)
	elseif type(goals) ~= "table" then
		fail(if goals == nil then "Argument 3 missing or nil" else "Unable to cast to Dictionary")
	end
	local to = {}
	for name, v in goals do
		local m = R.member(x.__n, name)
		if not m or m.k ~= "p" then
			fail(`TweenService:Create no property named '{tostring(name)}' for object '{x.Name}'`)
		elseif not lerpable[m.t] then
			fail(`TweenService:Create property named '{name}' cannot be tweened due to type mismatch (property is a '{m.t}', but given type is '{shown(v)}')`)
		elseif m.t ~= "?" and not isUnknown(v) then
			local have = x[name]
			if type(v) ~= type(have) or kind(v) ~= kind(have) then
				fail(`TweenService:Create property named '{name}' cannot be tweened due to type mismatch (property is a '{shown(have)}', but given type is '{shown(v)}')`)
			end
		end
		to[name] = v
	end
	local t = new("Tween", R.side)
	t.__p.Instance, t.__p.TweenInfo, t.__goals = x, how, to
	return t
end
function ts.GetValue(s, a)
	return math.clamp(a, 0, 1)
end
local states = G.Enum.PlaybackState
getter("TweenBase").PlaybackState = function(s)
	return s.__state or states.Begin
end
function tw.Play(s)
	local i = s.__p.TweenInfo
	s.__state = states.Playing
	s.__turn = (s.__turn or 0) + 1
	local turn = s.__turn
	if i.RepeatCount < 0 or i.RepeatCount > 1e5 then
		return
	end
	later(i.DelayTime + i.Time * (i.RepeatCount + 1) * (if i.Reverses then 2 else 1), function()
		if s.__turn ~= turn or s.__state ~= states.Playing then
			return
		end
		local x = s.__p.Instance
		if not i.Reverses and not x.__d then
			for name, v in s.__goals do
				x[name] = v
			end
		end
		s.__state = states.Completed
		emit(s, "Completed", nil, states.Completed)
	end)
end
function tw.Cancel(s)
	if s.__state == states.Playing then
		s.__state = states.Cancelled
		later(0, function()
			emit(s, "Completed", nil, states.Cancelled)
		end)
	end
end
function tw.Pause(s)
	s.__state = states.Paused
end
M.Tween = { Play = tw.Play, Cancel = tw.Cancel, Pause = tw.Pause }
local function drop(s, x, t)
	if isUnknown(x) then
		R.note()
		return
	elseif not isInstance(x) then
		fail(if x == nil then "Argument 1 missing or nil" else `Unable to cast {shown(x)} to Object`)
	end
	later(tonumber(t) or 10, function()
		R.destroy(x)
	end)
end
on("Debris").AddItem, on("Debris").addItem = drop, drop

local cs = on("CollectionService")
local tags = {}
R.tags = tags
local function tagged(x, tag, added)
	local list = tags[tag]
	if not list then
		list = {}
		tags[tag] = list
	end
	local i = table.find(list, x)
	if added and not i then
		table.insert(list, x)
	elseif not added and i then
		table.remove(list, i)
	end
	if ready.CollectionService and R.inside(x, R.game, R.side) then
		emit(ready.CollectionService, (if added then "+" else "-") .. tag, x.__o, x)
	end
end
R.tagged = tagged
-- Which tags the game looks for, and where.
R.askedTags = {}
local function asked(tag)
	if type(tag) == "string" and not R.askedTags[tag] then
		R.askedTags[tag] = where()
	end
end
function cs.GetTagged(s, tag)
	asked(tag)
	local out = {}
	for _, x in tags[text(tag, 1, "GetTagged") or "?"] or {} do
		if not x.__d and (not x.__o or x.__o == R.side) and R.inside(x, R.game, R.side) then
			table.insert(out, x)
		end
	end
	tally("GetTagged", #out)
	if #out == 0 and R.partial then
		R.note(nil, true)
	end
	return out
end
function cs.GetInstanceAddedSignal(s, tag)
	asked(tag)
	return sig(s, "+" .. tostring(tag))
end
function cs.GetInstanceRemovedSignal(s, tag)
	return sig(s, "-" .. tostring(tag))
end
function cs.AddTag(s, x, tag)
	if wanted(x, "Instance", 1) then
		x:AddTag(tag)
	end
end
function cs.RemoveTag(s, x, tag)
	if wanted(x, "Instance", 1) then
		x:RemoveTag(tag)
	end
end
function cs.HasTag(s, x, tag)
	return if wanted(x, "Instance", 1) then x:HasTag(tag) else false
end
function cs.GetTags(s, x)
	return if wanted(x, "Instance", 1) then x:GetTags() else {}
end

local hsv = on("HttpService")
local function plain(v, seen)
	if type(v) ~= "table" then
		return if type(v) == "function" or type(v) == "thread" or type(v) == "vector" then nil else v
	elseif kind(v) or isUnknown(v) then
		return nil
	elseif seen[v] then
		fail("tables cannot be cyclic")
	end
	seen[v] = true
	local out = {}
	for k, x in v do
		out[k] = plain(x, seen)
	end
	seen[v] = nil
	return out
end
function hsv.JSONEncode(s, v)
	tally("JSONEncode")
	return host.encode(plain(v, {}))
end
function hsv.JSONDecode(s, t)
	tally("JSONDecode")
	if isUnknown(t) then
		R.note()
		return R.unknown("JSON")
	end
	if type(t) ~= "string" then
		fail(if t == nil then "Argument 1 missing or nil" else "Can't parse JSON")
	end
	local ok, out = pcall(host.decode, t)
	if not ok then
		fail("Can't parse JSON")
	end
	return out
end
local guid = 0
function hsv.GenerateGUID(s, wrap)
	guid += 1
	local g = string.format("%08X-0000-4000-8000-%012X", guid * 2654435761 % 4294967296, guid)
	return if wrap == false then g else "{" .. g .. "}"
end
function hsv.UrlEncode(s, t)
	return (string.gsub(tostring(t), "[^%w_%-%.~]", function(c)
		return string.format("%%%02X", string.byte(c))
	end))
end
for _, name in { "GetAsync", "PostAsync", "RequestAsync" } do
	hsv[name] = function()
		R.hold(0.1)
		R.note(nil)
		fail("Http requests are not enabled. Enable via game settings")
	end
end
function hsv.GetSecret()
	R.note(nil)
	return R.unknown("Secret")
end

local mp = on("MarketplaceService")
R.products, R.passes = {}, {}
function mp.PromptProductPurchase(s, p, id)
	if wanted(p, "Player", 1) and type(id) == "number" then
		R.products[id] = R.products[id] or where()
		later(1, function()
			emit(s, "PromptProductPurchaseFinished", nil, p.UserId, id, false)
		end)
	end
end
function mp.PromptGamePassPurchase(s, p, id)
	if wanted(p, "Player", 1) and type(id) == "number" then
		R.passes[id] = R.passes[id] or where()
		later(1, function()
			emit(s, "PromptGamePassPurchaseFinished", nil, p, id, false)
		end)
	end
end
function mp.PromptPurchase(s, p, id)
	later(1, function()
		emit(s, "PromptPurchaseFinished", nil, p, id, false)
	end)
end
function mp.UserOwnsGamePassAsync(s, user, id)
	if type(id) ~= "number" and not isUnknown(id) then
		fail("Argument 2 missing or nil")
	end
	R.hold(0.1)
	return false
end
function mp.PlayerOwnsAsset()
	R.hold(0.1)
	return false
end
mp.PlayerOwnsAssetAsync, mp.PlayerOwnsBundle, mp.PlayerOwnsBundleAsync = mp.PlayerOwnsAsset, mp.PlayerOwnsAsset, mp.PlayerOwnsAsset
function mp.GetProductInfo(s, id)
	R.hold(0.1)
	return { Name = "Item " .. tostring(id), Description = "", PriceInRobux = 100, AssetId = id, ProductId = id, IsForSale = true, IconImageAssetId = 0, Creator = { Id = 1, Name = "Roblox", CreatorType = "User" }, AssetTypeId = 1, IsLimited = false, Updated = "2026-01-01T00:00:00Z", Created = "2026-01-01T00:00:00Z" }
end
mp.GetProductInfoAsync = mp.GetProductInfo
local uis, uig = on("UserInputService"), getter("UserInputService")
for name, v in { KeyboardEnabled = true, MouseEnabled = true, TouchEnabled = false, GamepadEnabled = false, VREnabled = false, MouseIconEnabled = true } do
	uig[name] = function(s)
		local x = read(s, name)
		return if x == nil then (R.device or {})[name] or (R.device == nil and v) or false else x
	end
end
function uis.IsKeyDown(s, k)
	return (R.side.keys or {})[k] == true
end
function uis.GetMouseLocation()
	return R.viewport / 2
end
function uis.GetLastInputType()
	return G.Enum.UserInputType.MouseMovement
end
function uis.GetPlatform()
	return G.Enum.Platform.Windows
end
local cas = on("ContextActionService")
local function bind(at)
	return function(s, name, f, touch, ...)
		clientOnly("BindAction")
		called(f, 2, "BindAction")
		R.side.actions = R.side.actions or {}
		R.side.actions[tostring(name)] = { fn = f, ctx = R.context("action " .. tostring(name)), keys = { select(at, ...) } }
	end
end
cas.BindAction, cas.BindActionAtPriority = bind(1), bind(2)
function cas.UnbindAction(s, name)
	if R.side.actions then
		R.side.actions[tostring(name)] = nil
	end
end
function cas.UnbindAllActions()
	R.side.actions = {}
end
function cas.GetBoundActionInfo()
	return {}
end
function cas.GetButton()
	return nil
end
local gs = on("GuiService")
function gs.GetGuiInset()
	return V2(0, 58), V2(0, 0)
end
function gs.IsTenFootInterface()
	return false
end
getter("GuiService").TopbarInset = function()
	return G.Rect.new(0, 0, R.viewport.X, 58)
end
local sg = on("StarterGui")
function sg.SetCore() end
function sg.SetCoreGuiEnabled() end
function sg.GetCoreGuiEnabled()
	return true
end
function sg.GetCore(s, name)
	R.note(nil, true)
	return nil
end
local txs = on("TextService")
local function measure(t, z, width)
	t = string.gsub(tostring(t), "<[^>]*>", "")
	local w, lines = 0, 1
	for line in string.gmatch(t .. "\n", "(.-)\n") do
		w = math.max(w, (utf8.len(line) or #line) * z * 0.5)
	end
	if width and width > 0 and w > width then
		lines, w = math.ceil(w / width), width
	end
	return V2(math.ceil(w), math.ceil(lines * z))
end
function txs.GetTextSize(s, t, z, f, frame)
	return measure(t, z, frame and frame.X)
end
function txs.GetTextBoundsAsync(s, p)
	return measure(p.Text, p.Size, p.Width)
end
function txs.FilterStringAsync(s, t)
	R.hold(0.1)
	local r = new("TextFilterResult", SERVER)
	r.__text = t
	return r
end
local tf = on("TextFilterResult")
for _, name in { "GetNonChatStringForBroadcastAsync", "GetNonChatStringForUserAsync", "GetChatForUserAsync" } do
	tf[name] = function(s)
		return s.__text
	end
end
on("Chat").FilterStringForBroadcast = function(s, t)
	return t
end
on("Chat").FilterStringAsync = M.Chat.FilterStringForBroadcast
local snd = on("Sound")
getter("Sound").IsPlaying = function(s)
	return s.__play == true
end
getter("Sound").Playing = getter("Sound").IsPlaying
setter("Sound").Playing = function(s, v)
	if v then
		snd.Play(s)
	else
		snd.Stop(s)
	end
end
getter("Sound").IsLoaded = function()
	return true
end
getter("Sound").TimeLength = function()
	return 2
end
R.heard = {}
function snd.Play(s)
	tally("Sound:Play")
	s.__play = true
	s.__turn = (s.__turn or 0) + 1
	local turn = s.__turn
	emit(s, "Played", nil, s.SoundId)
	if not s.Looped then
		later(2, function()
			if s.__turn == turn and s.__play then
				s.__play = false
				emit(s, "Ended", nil, s.SoundId)
			end
		end)
	end
end
function snd.Stop(s)
	s.__play = false
	emit(s, "Stopped", nil, s.SoundId)
end
function snd.Pause(s)
	s.__play = false
end
function snd.Resume(s)
	snd.Play(s)
end
snd.play, snd.stop, snd.pause = snd.Play, snd.Stop, snd.Pause
on("SoundService").PlayLocalSound = function(s, x)
	if wanted(x, "Sound", 1) then
		snd.Play(x)
	end
end
on("ContentProvider").PreloadAsync = function(s, list, f)
	R.hold(0.1)
	for _, x in list do
		if f then
			f(if isInstance(x) then "rbxassetid://0" else x, G.Enum.AssetFetchStatus.Success)
		end
	end
end
local path = on("Path")
on("PathfindingService").CreatePath = function()
	return new("Path", R.side)
end
on("PathfindingService").FindPathAsync = function(s, a, b)
	local p = new("Path", R.side)
	path.ComputeAsync(p, a, b)
	return p
end
function path.ComputeAsync(s, a, b)
	if not v3(a, 1) or not v3(b, 2) then
		return
	end
	tally("Path:ComputeAsync")
	R.hold(0.05)
	s.__p.Status = G.Enum.PathStatus.Success
	s.__points = { G.PathWaypoint.new(a), G.PathWaypoint.new((a + b) / 2), G.PathWaypoint.new(b) }
end
function path.GetWaypoints(s)
	return s.__points or {}
end
function path.CheckOcclusionAsync()
	return -1
end
local ph = on("PhysicsService")
function ph.CollisionGroupSetCollidable() end
function ph.RegisterCollisionGroup() end
ph.CreateCollisionGroup, ph.SetPartCollisionGroup, ph.UnregisterCollisionGroup, ph.RenameCollisionGroup = ph.RegisterCollisionGroup, ph.RegisterCollisionGroup, ph.RegisterCollisionGroup, ph.RegisterCollisionGroup
function ph.GetMaxCollisionGroups()
	return 32
end
function ph.IsCollisionGroupRegistered()
	return true
end
local tp = on("TeleportService")
R.teleports = {}
local function teleport()
	table.insert(R.teleports, { place = where(), phase = R.phase })
	R.note(nil, true)
	return nil
end
for _, name in { "Teleport", "TeleportAsync", "TeleportToPlaceInstance", "TeleportPartyAsync", "TeleportToPrivateServer", "TeleportToSpawnByName" } do
	tp[name] = teleport
end
function tp.GetLocalPlayerTeleportData()
	return nil
end
function tp.ReserveServer()
	R.hold(0.1)
	return "code", "id"
end
tp.ReserveServerAsync = tp.ReserveServer
local bs = on("BadgeService")
function bs.AwardBadge()
	R.hold(0.1)
	return true
end
bs.AwardBadgeAsync = bs.AwardBadge
function bs.UserHasBadgeAsync()
	R.hold(0.1)
	return false
end
bs.UserHasBadge = bs.UserHasBadgeAsync
function bs.GetBadgeInfoAsync()
	return { Name = "Badge", Description = "", IconImageId = 0, IsEnabled = true }
end
on("PolicyService").GetPolicyInfoForPlayerAsync = function()
	R.hold(0.1)
	return { AreAdsAllowed = true, ArePaidRandomItemsRestricted = false, AllowedExternalLinkReferences = {}, IsPaidItemTradingAllowed = true, IsSubjectToChinaPolicies = false }
end
on("GroupService").GetGroupInfoAsync = function(s, id)
	return { Id = id, Name = "Group", Description = "", Owner = { Name = "Roblox", Id = 1 }, Roles = {}, EmblemUrl = "" }
end
on("GroupService").GetGroupsAsync = function()
	return {}
end
default("LocalizationService", { RobloxLocaleId = "en-us", SystemLocaleId = "en-us" })
on("ReplicatedFirst").RemoveDefaultLoadingScreen = function() end
local lg = on("Lighting")
function lg.GetMinutesAfterMidnight(s)
	return (s.ClockTime or 14) * 60
end
function lg.SetMinutesAfterMidnight(s, n)
	s.ClockTime = n / 60 % 24
end
default("Lighting", { ClockTime = 14 })
setter("Lighting").TimeOfDay = function(s, v)
	local h, m = string.match(tostring(v), "(%d+):?(%d*)")
	put(s, "ClockTime", (tonumber(h) or 0) + (tonumber(m) or 0) / 60)
end
getter("Lighting").TimeOfDay = function(s)
	local t = s.ClockTime
	return string.format("%02d:%02d:00", t // 1, t % 1 * 60 // 1)
end
on("InsertService").LoadAsset = function()
	R.hold(0.1)
	R.note()
	return R.unknown("InsertService asset")
end
M.InsertService.LoadAssetAsync = M.InsertService.LoadAsset
R.statics.TextChatService = { TextChannels = function(s)
	local f = find(s, "TextChannels", SERVER)
	if not f then
		f = child(s, "Folder", "TextChannels")
		child(f, "TextChannel", "RBXGeneral")
		child(f, "TextChannel", "RBXSystem")
	end
	return f
end }
on("TextChannel").SendAsync = function(s)
	return nil
end
on("TextChannel").DisplaySystemMessage = function() end
on("KeyframeSequenceProvider").GetKeyframeSequenceAsync = function()
	R.note()
	return R.unknown("KeyframeSequence")
end

---------------------------------------------------------------- interface
local function viewSize(side)
	return R.viewport
end
local layoutAxis = { UIListLayout = true, UIGridLayout = true }
local measureGui
local function outer(s)
	local p = R.parentOf(s, R.side)
	while p and not p.__n.isa.GuiBase2d do
		p = R.parentOf(p, R.side)
	end
	return p
end
local function pad(p, side)
	local l, t, r, b = 0, 0, 0, 0
	for _, c in kids(p, side) do
		if c.__n.name == "UIPadding" then
			local x, y = measureGui(p, "size").X, measureGui(p, "size").Y
			l, r = c.PaddingLeft.Scale * x + c.PaddingLeft.Offset, c.PaddingRight.Scale * x + c.PaddingRight.Offset
			t, b = c.PaddingTop.Scale * y + c.PaddingTop.Offset, c.PaddingBottom.Scale * y + c.PaddingBottom.Offset
		end
	end
	return l, t, r, b
end
-- Size and place on screen. Lists and paddings count, automatic sizes are estimated.
function measureGui(s, what, depth)
	depth = depth or 0
	local side = R.side
	if s.__n.isa.LayerCollector then
		if s.__n.name == "ScreenGui" then
			local inset = if s.IgnoreGuiInset then 0 else 58
			return if what == "size" then V2(R.viewport.X, R.viewport.Y - inset) else V2(0, 0)
		end
		return if what == "size" then V2(400, 300) else V2(0, 0)
	elseif not s.__n.isa.GuiObject or depth > 60 then
		return V2(0, 0)
	end
	local p = outer(s)
	local base = if p then measureGui(p, "size", depth + 1) else V2(0, 0)
	if p and p.__n.name == "ScrollingFrame" then
		local cz = p.CanvasSize
		base = V2(math.max(base.X, cz.X.Scale * base.X + cz.X.Offset), math.max(base.Y, cz.Y.Scale * base.Y + cz.Y.Offset))
	end
	local l, t, r, b = 0, 0, 0, 0
	if p then
		l, t, r, b = pad(p, side)
	end
	base = V2(math.max(base.X - l - r, 0), math.max(base.Y - t - b, 0))
	local grid
	for _, c in if p then kids(p, side) else {} do
		if c.__n.name == "UIGridLayout" or c.__n.name == "UIListLayout" then
			grid = c
		end
	end
	local z = if grid and grid.__n.name == "UIGridLayout" then grid.CellSize else s.Size
	local width, height = z.X.Scale * base.X + z.X.Offset, z.Y.Scale * base.Y + z.Y.Offset
	for _, c in kids(s, side) do
		if c.__n.name == "UIAspectRatioConstraint" then
			local ratio = c.AspectRatio
			if width / math.max(height, 0.01) > ratio then
				width = height * ratio
			else
				height = width / ratio
			end
		elseif c.__n.name == "UISizeConstraint" then
			width, height = math.clamp(width, c.MinSize.X, math.max(c.MaxSize.X, c.MinSize.X)), math.clamp(height, c.MinSize.Y, math.max(c.MaxSize.Y, c.MinSize.Y))
		end
	end
	local auto = s.AutomaticSize.Name
	if auto ~= "None" and s.__n.isa.GuiLabel or s.__n.isa.GuiButton and auto ~= "None" then
		local m = if s.__n.members.TextSize then measure(s.Text, s.TextSize) else V2(0, 0)
		if auto ~= "Y" then
			width = math.max(width, m.X)
		end
		if auto ~= "X" then
			height = math.max(height, m.Y)
		end
	end
	if what == "size" then
		return V2(width, height)
	end
	local at2 = if p then measureGui(p, "place", depth + 1) else V2(0, 0)
	if grid then
		local order = {}
		for i, c in kids(p, side) do
			if c.__n.isa.GuiObject and c.Visible then
				table.insert(order, { c, i })
			end
		end
		if grid.SortOrder.Name == "LayoutOrder" then
			table.sort(order, function(a, b)
				return if a[1].LayoutOrder ~= b[1].LayoutOrder then a[1].LayoutOrder < b[1].LayoutOrder else a[2] < b[2]
			end)
		end
		local x, y = l, t
		if grid.__n.name == "UIListLayout" then
			local down = grid.FillDirection.Name == "Vertical"
			for _, o in order do
				if o[1] == s then
					break
				end
				local zz = measureGui(o[1], "size", depth + 1)
				local gap = grid.Padding.Offset + grid.Padding.Scale * (if down then base.Y else base.X)
				if down then
					y += zz.Y + gap
				else
					x += zz.X + gap
				end
			end
		else
			local gx, gy = grid.CellPadding.X.Offset + grid.CellPadding.X.Scale * base.X, grid.CellPadding.Y.Offset + grid.CellPadding.Y.Scale * base.Y
			local columns = math.max(1, (base.X + gx) // math.max(width + gx, 1))
			for i, o in order do
				if o[1] == s then
					x += (i - 1) % columns * (width + gx)
					y += (i - 1) // columns * (height + gy)
				end
			end
		end
		return V2(at2.X + x, at2.Y + y)
	end
	local pos, anchor = s.Position, s.AnchorPoint
	return V2(at2.X + l + pos.X.Scale * base.X + pos.X.Offset - anchor.X * width, at2.Y + t + pos.Y.Scale * base.Y + pos.Y.Offset - anchor.Y * height)
end
R.measureGui = measureGui
local gb = getter("GuiBase2d")
function gb.AbsoluteSize(s)
	return measureGui(s, "size")
end
function gb.AbsolutePosition(s)
	return measureGui(s, "place")
end
function gb.AbsoluteRotation()
	return 0
end
local go = on("GuiObject")
local function glide(names)
	return function(s, ...)
		local a = { ... }
		local cb
		for i, name in names do
			if kind(a[i]) ~= "UDim2" then
				if isUnknown(a[i]) then
					return true
				end
				fail(if a[i] == nil then `Argument {i} missing or nil` else `Unable to cast {shown(a[i])} to UDim2`)
			end
		end
		local t = 1
		for i = #names + 1, #a do
			if type(a[i]) == "number" then
				t = a[i]
			elseif type(a[i]) == "function" then
				cb = a[i]
			end
		end
		later(t, function()
			if not s.__d then
				for i, name in names do
					s[name] = a[i]
				end
			end
		end)
		if cb then
			G.task.delay(t, cb, G.Enum.TweenStatus.Completed)
		end
		return true
	end
end
go.TweenPosition, go.TweenSize, go.TweenSizeAndPosition = glide({ "Position" }), glide({ "Size" }), glide({ "Size", "Position" })
for _, name in { "TextLabel", "TextButton", "TextBox" } do
	local g = getter(name)
	function g.TextBounds(s)
		return measure(s.Text, s.TextSize, if s.TextWrapped then measureGui(s, "size").X else nil)
	end
	function g.TextFits(s)
		local a, b = g.TextBounds(s), measureGui(s, "size")
		return a.X <= b.X and a.Y <= b.Y
	end
	function g.ContentText(s)
		return s.Text
	end
end
local function contentSize(s)
	local p = R.parentOf(s, R.side)
	local x, y = 0, 0
	local down = s.__n.name ~= "UIListLayout" or s.FillDirection.Name == "Vertical"
	local n = 0
	for _, c in if p then kids(p, R.side) else {} do
		if c.__n.isa.GuiObject and c.Visible then
			local z = measureGui(c, "size")
			local gap = if n > 0 and s.__n.name == "UIListLayout" then s.Padding.Offset else 0
			x, y = if down then math.max(x, z.X) else x + z.X + gap, if down then y + z.Y + gap else math.max(y, z.Y)
			n += 1
		end
	end
	return V2(x, y)
end
getter("UIGridStyleLayout").AbsoluteContentSize = contentSize
getter("ScrollingFrame").AbsoluteCanvasSize = function(s)
	return measureGui(s, "size")
end
getter("ScrollingFrame").AbsoluteWindowSize = getter("ScrollingFrame").AbsoluteCanvasSize
on("TextBox").CaptureFocus = function(s)
	emit(s, "Focused", nil)
end
on("TextBox").ReleaseFocus = function(s, enter)
	emit(s, "FocusLost", nil, enter == true)
end

---------------------------------------------------------------- scripts
getter("BaseScript").Enabled = function(s)
	return not read(s, "Disabled")
end
setter("BaseScript").Enabled = function(s, v)
	s.Disabled = not v
end
setter("BaseScript").Disabled = function(s, v)
	put(s, "Disabled", v)
	-- A script that is switched on starts.
	if not v and not s.__ran and R.inside(s, R.game, R.side) then
		R.entered(s, R.side)
	end
end
R.sources, R.ran, R.chunks = {}, {}, {}
local libs = { "math", "string", "table", "utf8", "bit32", "buffer", "vector", "coroutine" }
local base = {}
for _, name in libs do
	base[name] = _G[name]
end
for _, name in { "assert", "error", "getmetatable", "setmetatable", "ipairs", "next", "pairs", "pcall", "xpcall", "rawequal", "rawget", "rawset", "rawlen", "select", "tonumber", "tostring", "unpack", "newproxy", "gcinfo", "getfenv", "setfenv", "_VERSION" } do
	base[name] = _G[name]
end
for name, v in G do
	base[name] = v
end
base.type, base.typeof = host.type, host.typeof
base.game, base.Game = nil, nil
function base.print()
	R.log.prints += 1
end
function base.warn(...)
	local out = {}
	for i = 1, select("#", ...) do
		out[i] = tostring((select(i, ...)))
	end
	R.warn(table.concat(out, " "), where())
end
function base.tick()
	return R.clock() + 0.123
end
function base.time()
	return R.time
end
base.elapsedTime, base.ElapsedTime = base.time, base.time
function base.collectgarbage(what)
	return if what == "count" then gcinfo() else fail("collectgarbage must be called with 'count'; use gcinfo() instead")
end
function base.loadstring()
	fail("loadstring() is not available")
end
function base.version()
	return "0.751.0.7511587"
end
function base.settings()
	R.note(nil)
	return R.unknown("settings()")
end
base.UserSettings, base.stats = base.settings, base.settings
base.os = {
	clock = function()
		return R.time + 1000
	end,
	time = function(t)
		return if t then os.time(t) else math.floor(R.clock())
	end,
	date = function(f, t)
		return os.date(f or "%c", t or math.floor(R.clock()))
	end,
	difftime = function(a, b)
		return a - (b or 0)
	end,
}
base.debug = { traceback = debug.traceback, info = debug.info, profilebegin = function() end, profileend = function() end, setmemorycategory = function() end, resetmemorycategory = function() end, getmemorycategory = function()
	return ""
end, dumpcodesize = function() end }
local shares = setmetatable({}, { __mode = "k" })
R.shares = shares
local function environment(script, side)
	local env = table.clone(base)
	shares[side] = shares[side] or { {}, {} }
	env._G, env.shared = shares[side][1], shares[side][2]
	env.game, env.Game, env.workspace, env.Workspace, env.script = R.game, R.game, ready.Workspace, ready.Workspace, script
	env.require = R.require
	return env
end
local function chunkOf(script)
	local name = script.__src and script.__src.path or R.nameOf(script, SERVER)
	return if #name > 250 then string.sub(name, 1, 250) else name
end
R.chunkOf = chunkOf
local function broken(message, name, ctx)
	local line = tonumber(string.match(message, ":(%d+):")) or 1
	local key = "syntax" .. name
	if not R.log.errors[key] then
		R.log.order += 1
		R.log.errors[key] = { message = string.gsub(message, "^.-:%d+:%s*", ""), frames = { { name, line, "" } }, syntax = true, side = ctx.side.name, phase = R.phase, at = R.time, count = 1, order = R.log.order }
	end
end
-- A loaded script keeps its functions, and through them the player. What ran in it is written down first.
local chunkSide = setmetatable({}, { __mode = "k" })
R.covered = {}
local function settle(name, f)
	local lines = R.covered[name] or {}
	R.covered[name] = lines
	for line, n in host.coverage(f) do
		lines[line] = (lines[line] or 0) + n
	end
end
local function load(script, side)
	local src = script.__src
	local name = chunkOf(script)
	local env = environment(script, side)
	local f, err = host.compile(src.text, "=" .. name, env, true)
	if f then
		R.chunks[name] = R.chunks[name] or {}
		table.insert(R.chunks[name], f)
		chunkSide[f] = side
		if #R.chunks[name] > 40 then
			settle(name, table.remove(R.chunks[name], 2))
		end
	end
	return f, err, name
end
local modules = setmetatable({}, { __mode = "k" })
R.modules = modules
local LOADING = {}
function R.require(x)
	if type(x) == "string" then
		x = R.byPath(x)
	end
	if isUnknown(x) then
		R.note()
		return R.unknown(x.__name)
	elseif type(x) == "number" then
		R.note("require(" .. x .. ")")
		return R.unknown("require(" .. x .. ")")
	elseif not isInstance(x) or x.__n.name ~= "ModuleScript" then
		fail("Attempted to call require with invalid argument(s).")
	end
	local side = R.side
	modules[side] = modules[side] or setmetatable({}, { __mode = "k" })
	-- A replicated module is one object with one result on each side.
	local entry = modules[side][x]
	if entry then
		if entry.state == LOADING then
			if entry.co == coroutine.running() then
				fail("Requested module was required recursively")
			end
			while entry.state == LOADING do
				R.hold(0.05)
			end
		end
		if entry.failed then
			fail("Requested module experienced an error while loading")
		end
		return entry.value
	end
	if not x.__src then
		R.note(R.nameOf(x))
		return R.unknown(R.nameOf(x))
	end
	entry = { state = LOADING, co = coroutine.running() }
	modules[side][x] = entry
	local f, err, name = load(x, side)
	if not f then
		entry.state, entry.failed = nil, true
		broken(err, name, R.current())
		fail("Requested module experienced an error while loading")
	end
	R.ran[name] = true
	-- The module runs in its own thread, so an error in it is reported at its own line.
	local ctx = { side = side, script = x, from = name .. ":1", kind = "module" }
	local out
	local co = coroutine.create(function()
		out = table.pack(f())
		entry.state = nil
	end)
	entry.co = co
	local ok = R.resume(co, ctx)
	while ok and entry.state == LOADING do
		if coroutine.status(co) == "dead" then
			break
		end
		R.hold(0.05)
	end
	if not out then
		entry.state, entry.failed = nil, true
		fail("Requested module experienced an error while loading")
	end
	if out.n ~= 1 then
		entry.failed = true
		broken(":1: Module code did not return exactly one value", name, ctx)
		fail("Module code did not return exactly one value")
	end
	entry.value = out[1]
	return entry.value
end
function R.byPath(p)
	local ctx = R.current()
	local src = host.where()
	local at2 = src and R.scriptAt and R.scriptAt[src] or ctx.script
	if string.sub(p, 1, 6) == "@self/" then
		p = string.sub(p, 7)
	elseif string.sub(p, 1, 6) == "@game/" then
		at2, p = R.game, string.sub(p, 7)
	elseif string.sub(p, 1, 1) == "@" then
		R.note(p)
		return R.unknown(p)
	else
		at2 = at2 and R.parentOf(at2, SERVER)
	end
	for part in string.gmatch(p, "[^/]+") do
		if not at2 then
			break
		elseif part == ".." then
			at2 = R.parentOf(at2, SERVER)
		elseif part ~= "." then
			at2 = find(at2, part, R.side) or (if R.openTo(at2, part) then R.unknown(part) else nil)
			if isUnknown(at2) then
				R.note(p)
				return at2
			end
		end
	end
	return at2 or fail(`error requiring module "{p}": could not resolve child component`)
end
local function runs(x, side)
	local name = x.__n.name
	if (name ~= "Script" and name ~= "LocalScript") or not x.__src or x.__ran or x.Disabled then
		return false
	end
	local context = x.RunContext and x.RunContext.Name or "Legacy"
	if name == "LocalScript" or context == "Client" then
		if side == SERVER then
			return false
		end
		if context == "Client" then
			return not R.inside(x, ready.StarterGui, side) and not R.inside(x, ready.StarterPlayer, side) and not R.inside(x, ready.StarterPack, side)
		end
		local p = side.player
		return R.inside(x, p, side) or (p.__p.Character ~= nil and R.inside(x, p.__p.Character, side)) or R.inside(x, ready.ReplicatedFirst, side)
	end
	return side == SERVER and (R.inside(x, ready.Workspace, side) or R.inside(x, ready.ServerScriptService, side) or context == "Server" and R.inside(x, ready.ReplicatedStorage, side))
end
local function run(x, side)
	x.__ran = true
	local f, err, name = load(x, side)
	local ctx = { side = side, script = x, from = name .. ":1", kind = "script" }
	if not f then
		return broken(err, name, ctx)
	end
	R.ran[name] = true
	R.start(f, ctx)
end
function R.entered(top, side)
	local found
	R.walk(top, SERVER, function(x)
		local n = x.__n.name
		if x.__t then
			for tag in x.__t do
				tagged(x, tag, true)
			end
		end
		if n == "Script" or n == "LocalScript" then
			found = found or {}
			table.insert(found, x)
		elseif n == "Tool" then
			local p = R.parentOf(x, SERVER)
			local owner2 = p and R.playerOf(p)
			if owner2 then
				later(0, function()
					emit(x, "Equipped", nil, pl.GetMouse(owner2))
				end, owner2.__side)
			end
		end
	end)
	for _, x in found or {} do
		later(0, function()
			if x.__d then
				return
			elseif runs(x, SERVER) then
				return run(x, SERVER)
			end
			for _, c in R.clients do
				if not c.left and runs(x, c) then
					return run(x, c)
				end
			end
		end, SERVER)
	end
end
function R.exited(top, side)
	if ready.CollectionService and next(tags) then
		R.walk(top, side, function(x)
			for tag in x.__t or {} do
				emit(ready.CollectionService, "-" .. tag, x.__o, x)
			end
		end)
	end
end

---------------------------------------------------------------- joining, spawning, leaving
local function ground()
	for _, x in R.descendants(ready.Workspace, SERVER) do
		if x.__n.isa.SpawnLocation then
			return spot(cf(x)) + V3(0, x.Size.Y / 2 + 3, 0)
		end
	end
	return V3(0, 5, 0)
end
local function startAll(top, side)
	for _, x in R.descendants(top, side) do
		if runs(x, side) then
			run(x, side)
		end
	end
end
R.startAll = startAll
local function give(from, to, side)
	for _, x in kids(from, SERVER) do
		local c = R.copy(x, side)
		if c then
			c.__u = to
			table.insert(to.__k, c)
		end
	end
end
function R.spawnCharacter(side)
	local p = side.player
	if side.left then
		return
	end
	local before = R.side
	R.side = SERVER
	local old = p.__p.Character
	if old then
		emit(p, "CharacterRemoving", nil, old)
		R.destroy(old)
	end
	local c, h = R.rig(p.__p.Name, ground())
	local sp2 = ready.StarterPlayer
	h.__p.WalkSpeed, h.__p.JumpPower, h.__p.JumpHeight, h.__p.DisplayName = sp2.CharacterWalkSpeed, sp2.CharacterJumpPower, sp2.CharacterJumpHeight, p.__p.Name
	h.__died = function()
		if ready.Players.CharacterAutoLoads then
			later(ready.Players.RespawnTime, function()
				if p.__p.Character == c then
					R.spawnCharacter(side)
				end
			end, SERVER)
		end
	end
	local scripts = find(sp2, "StarterCharacterScripts", SERVER)
	if scripts then
		give(scripts, c, SERVER)
	end
	local gui, pack2 = find(p, "PlayerGui", SERVER), find(p, "Backpack", SERVER)
	for _, x in table.clone(gui.__k) do
		if x.__fromStarter and (not x.__n.isa.LayerCollector or x.ResetOnSpawn ~= false) then
			R.destroy(x)
		end
	end
	for _, x in kids(ready.StarterGui, SERVER) do
		local keep = x.__n.isa.LayerCollector and x.ResetOnSpawn == false
		if not (keep and find(gui, x.__p.Name, SERVER)) then
			local g = R.copy(x, SERVER)
			if g then
				g.__fromStarter = true
				g.__u = gui
				table.insert(gui.__k, g)
			end
		end
	end
	R.destroy(pack2)
	pack2 = child(p, "Backpack")
	give(ready.StarterPack, pack2, SERVER)
	give(find(p, "StarterGear", SERVER), pack2, SERVER)
	p.__p.Character = c
	R.setParent(c, ready.Workspace)
	put(p, "Character", nil)
	put(p, "Character", c)
	emit(p, "CharacterAdded", nil, c)
	emit(p, "CharacterAppearanceLoaded", nil, c)
	R.side = before
	later(0.02, function()
		startAll(gui, side)
		startAll(pack2, side)
		if not c.__d then
			startAll(c, side)
		end
	end, side)
end
local id = 1000
function R.join(name, userId)
	id += 1
	local p = new("Player", SERVER)
	p.__p.Name, p.__p.DisplayName, p.__p.UserId = name, name, userId or id
	local side = { name = "client", player = p, id = #R.clients + 1 }
	p.__side = side
	table.insert(R.clients, side)
	local gui = child(p, "PlayerGui")
	gui.__q = ready.StarterGui.__q
	child(p, "Backpack")
	child(p, "StarterGear")
	local own = child(p, "PlayerScripts")
	local starter = find(ready.StarterPlayer, "StarterPlayerScripts", SERVER)
	own.__q = if starter and starter.__q then true else { PlayerModule = true, RbxCharacterSounds = true, PlayerScriptsLoader = true, ChatScript = true, BubbleChat = true }
	if starter then
		give(starter, own, SERVER)
	end
	R.setParent(p, ready.Players)
	emit(ready.Players, "PlayerAdded", nil, p)
	if #ready.Players.__k > 0 and next(kids(ready.Teams, SERVER)) then
		for _, t in kids(ready.Teams, SERVER) do
			if t.AutoAssignable then
				local before = R.side
				R.side = SERVER
				p.Team = t
				R.side = before
				break
			end
		end
	end
	later(0, function()
		startAll(ready.ReplicatedFirst, side)
		startAll(own, side)
		for _, top in { ready.ReplicatedStorage, ready.Workspace } do
			startAll(top, side)
		end
	end, side)
	if ready.Players.CharacterAutoLoads then
		later(0.1, function()
			R.spawnCharacter(side)
		end, SERVER)
	end
	return side
end
function R.leave(side)
	local p = side.player
	if side.left then
		return
	end
	local before = R.side
	R.side = SERVER
	emit(ready.Players, "PlayerRemoving", nil, p)
	side.left = true
	local c = p.__p.Character
	if c then
		emit(p, "CharacterRemoving", nil, c)
		R.destroy(c)
	end
	later(0.05, function()
		R.setParent(p, nil)
	end, SERVER)
	-- A save that is still running may read the player's values for a moment.
	later(3, function()
		R.destroy(p)
	end, SERVER)
	R.side = before
end

-- Drop everything the simulator itself keeps of a player who left: their own scripts, what these
-- listened to, and their view of the world. Whatever still holds the player then is the game's server.
function R.forget(side)
	local i = table.find(R.clients, side)
	if i then
		table.remove(R.clients, i)
	end
	for s in R.signals do
		for _, c in table.clone(s.__c) do
			if c.ctx.side == side then
				if c.fn then
					R.disconnect(c)
				else
					table.remove(s.__c, table.find(s.__c, c))
				end
			end
		end
	end
	modules[side], shares[side] = nil, nil
	for name, list in R.chunks do
		for k = #list, 1, -1 do
			if chunkSide[list[k]] == side then
				settle(name, table.remove(list, k))
			end
		end
	end
	for _, x in R.descendants(R.game, SERVER) do
		if x.__v then
			x.__v[side] = nil
		end
		if x.__x then
			x.__x[side] = nil
		end
	end
	side.again, side.keys, side.mouse, side.player = nil, nil, nil, nil
end

---------------------------------------------------------------- one frame
local function step(name, side, ...)
	local s = ready.RunService and ready.RunService.__s and ready.RunService.__s[name]
	if s then
		fire(s, side, ...)
		R.flush()
	end
end
-- A game that does much in every frame would use up all the time of a run, and the later parts
-- would never happen. So once its frames took their share, frame events come up to half a second
-- apart. Waits, messages and timers stay exact. `saving` starts after the work was measured.
local spent, passed = 0, 0
R.saving = nil
local function skips(dt)
	passed += dt
	local s = R.saving
	if s and spent > s.free and spent > 0.35 * (host.now() - s.since) and passed < 0.5 then
		return true
	end
	return false
end
function R.frame(dt)
	R.time += dt
	local hidden = skips(dt)
	local began, whole = host.now(), passed
	if hidden then
		R.thinned = true
	else
		passed = 0
	end
	for _, c in if hidden then {} else R.clients do
		local dt = whole
		if not c.left then
			step("PreRender", c, dt)
			step("RenderStepped", c, dt)
			for _, b in table.clone(c.steps or {}) do
				R.start(b.fn, b.ctx, dt)
			end
		end
	end
	if not hidden then
		step("PreAnimation", nil, whole)
		step("Stepped", nil, R.time, whole)
		step("PreSimulation", nil, whole)
		spent += host.now() - began
	end
	-- In a hurry the per-frame events come less often, but every wait still ends on time.
	local late = R.time
	local parts = math.max(1, math.floor(dt * 30 + 0.5))
	for i = 1, parts do
		R.time = late - dt * (1 - i / parts)
		R.due(R.time)
		R.flush()
	end
	R.time = late
	if not hidden then
		began = host.now()
		step("Heartbeat", nil, whole)
		step("PostSimulation", nil, whole)
		spent += host.now() - began
	end
end
function R.advance(seconds, dt)
	dt = dt or 1 / 60
	for _ = 1, math.ceil(seconds / dt) do
		R.frame(dt)
	end
end

---------------------------------------------------------------- the place
-- Names from the first years that old games still call.
R.methods.Players.players, R.methods.Players.playerFromCharacter = R.methods.Players.GetPlayers, R.methods.Players.GetPlayerFromCharacter
R.methods.Model.move = R.methods.Model.MoveTo
R.game = new("DataModel", SERVER)
R.game.__p.Name = "Game"
for _, name in { "Workspace", "Players", "Lighting", "ReplicatedFirst", "ReplicatedStorage", "ServerScriptService", "ServerStorage", "StarterGui", "StarterPack", "StarterPlayer", "Teams", "SoundService", "TextChatService", "RunService", "CollectionService" } do
	service(name)
end
R.game.__k = table.clone(R.game.__k)
child(ready.Workspace, "Terrain")
R.statics.StarterPlayer = {}
for _, name in { "StarterPlayerScripts", "StarterCharacterScripts" } do
	child(ready.StarterPlayer, name)
end
return ""
