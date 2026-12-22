-- Roblox datatypes. Vector3 is Luau's own vector, the rest are tables whose metatable carries
-- __kind, which the host reads for type() and typeof().
local host = host
local R = { G = {} }
RT = R
local G, kind, fail = R.G, host.kind, host.fail
local floor, abs, sqrt, min, max, cos, sin, rad = math.floor, math.abs, math.sqrt, math.min, math.max, math.cos, math.sin, math.rad

local function shown(v)
	return if v == nil then "nil" else host.typeof(v)
end
R.shown = shown
local function num(v, n, what)
	if v == nil then
		return 0
	end
	local t = type(v) == "number" and v or type(v) == "string" and tonumber(v)
	if not t then
		fail(`invalid argument #{n} to '{what or "new"}' (number expected, got {shown(v)})`)
	end
	return t
end

-- An immutable value type: get(self, key) answers what isn't a method.
local function value(name, methods, get, ops)
	local mt = ops or {}
	mt.__kind = name
	mt.__metatable = "The metatable is locked"
	mt.__index = function(self, key)
		local m = methods[key]
		if m then
			return m
		end
		local v = get(self, key)
		if v == nil then
			fail(`{tostring(key)} is not a valid member of {name}`)
		end
		return v
	end
	mt.__newindex = function(_, key)
		fail(`{tostring(key)} cannot be assigned to`)
	end
	return mt
end
R.value = value
local function want(v, name, n, what)
	if kind(v) ~= name then
		fail(`invalid argument #{n} to '{what}' ({name} expected, got {shown(v)})`)
	end
	return v
end

-- Vector3
local V3 = vector.create
local zero = V3(0, 0, 0)
local vm = {}
local function unit(v)
	local m = vector.magnitude(v)
	return if m == 0 then V3(0 / 0, 0 / 0, 0 / 0) else v / m
end
function vm.Dot(a, b)
	return vector.dot(a, want(b, "Vector3", 1, "Dot"))
end
function vm.Cross(a, b)
	return vector.cross(a, want(b, "Vector3", 1, "Cross"))
end
function vm.Lerp(a, b, t)
	return a + (want(b, "Vector3", 1, "Lerp") - a) * num(t, 2, "Lerp")
end
function vm.FuzzyEq(a, b, e)
	return vector.magnitude(a - b) <= (e or 1e-5) * (1 + vector.magnitude(a))
end
function vm.Angle(a, b, axis)
	local r = math.acos(math.clamp(vector.dot(unit(a), unit(b)), -1, 1))
	return if axis and vector.dot(vector.cross(a, b), axis) < 0 then -r else r
end
function vm.Max(a, b)
	return vector.max(a, b)
end
function vm.Min(a, b)
	return vector.min(a, b)
end
function vm.Abs(a)
	return vector.abs(a)
end
function vm.Floor(a)
	return vector.floor(a)
end
function vm.Ceil(a)
	return vector.ceil(a)
end
function vm.Sign(a)
	return vector.sign(a)
end
vm.lerp, vm.isClose = vm.Lerp, vm.FuzzyEq
host.vectormeta({
	__kind = "Vector3",
	__index = function(v, key)
		if vm[key] then
			return vm[key]
		elseif key == "Magnitude" or key == "magnitude" then
			return vector.magnitude(v)
		elseif key == "Unit" or key == "unit" then
			return unit(v)
		elseif key == "X" or key == "x" then
			-- The VM reads v.X by itself, but not v[axis].
			return v.x
		elseif key == "Y" or key == "y" then
			return v.y
		elseif key == "Z" or key == "z" then
			return v.z
		end
		fail(`{tostring(key)} is not a valid member of Vector3`)
	end,
	__tostring = function(v)
		return `{v.X}, {v.Y}, {v.Z}`
	end,
	__metatable = "The metatable is locked",
})
G.Vector3 = {
	new = function(x, y, z)
		return V3(num(x, 1), num(y, 2), num(z, 3))
	end,
	zero = zero,
	one = V3(1, 1, 1),
	xAxis = V3(1, 0, 0),
	yAxis = V3(0, 1, 0),
	zAxis = V3(0, 0, 1),
	FromNormalId = function(e)
		return ({ [0] = V3(1, 0, 0), V3(0, 1, 0), V3(0, 0, 1), V3(-1, 0, 0), V3(0, -1, 0), V3(0, 0, -1) })[e.Value]
	end,
	FromAxis = function(e)
		return ({ [0] = V3(1, 0, 0), V3(0, 1, 0), V3(0, 0, 1) })[e.Value]
	end,
}
G.Vector3.fromNormalId, G.Vector3.fromAxis = G.Vector3.FromNormalId, G.Vector3.FromAxis
-- Vector2
local v2m, V2 = {}, nil
local v2t
v2t = value("Vector2", v2m, function(s, k)
	if k == "X" or k == "x" then
		return s[1]
	elseif k == "Y" or k == "y" then
		return s[2]
	elseif k == "Magnitude" or k == "magnitude" then
		return sqrt(s[1] ^ 2 + s[2] ^ 2)
	elseif k == "Unit" or k == "unit" then
		local m = sqrt(s[1] ^ 2 + s[2] ^ 2)
		return V2(s[1] / m, s[2] / m)
	end
	return nil
end, {
	__add = function(a, b)
		want(b, "Vector2", 2, "add")
		return V2(a[1] + b[1], a[2] + b[2])
	end,
	__sub = function(a, b)
		want(b, "Vector2", 2, "sub")
		return V2(a[1] - b[1], a[2] - b[2])
	end,
	__mul = function(a, b)
		if type(a) == "number" then
			return V2(a * b[1], a * b[2])
		elseif type(b) == "number" then
			return V2(a[1] * b, a[2] * b)
		end
		want(b, "Vector2", 2, "mul")
		return V2(a[1] * b[1], a[2] * b[2])
	end,
	__div = function(a, b)
		if type(a) == "number" then
			return V2(a / b[1], a / b[2])
		elseif type(b) == "number" then
			return V2(a[1] / b, a[2] / b)
		end
		return V2(a[1] / b[1], a[2] / b[2])
	end,
	__unm = function(a)
		return V2(-a[1], -a[2])
	end,
	__eq = function(a, b)
		return kind(a) == kind(b) and rawget(a, 1) == rawget(b, 1) and rawget(a, 2) == rawget(b, 2)
	end,
	__tostring = function(a)
		return `{a[1]}, {a[2]}`
	end,
})
function V2(x, y)
	return setmetatable({ x, y }, v2t)
end
R.V2 = V2
function v2m.Dot(a, b)
	return a[1] * b[1] + a[2] * b[2]
end
function v2m.Cross(a, b)
	return a[1] * b[2] - a[2] * b[1]
end
function v2m.Lerp(a, b, t)
	return a + (b - a) * t
end
function v2m.Max(a, b)
	return V2(max(a[1], b[1]), max(a[2], b[2]))
end
function v2m.Min(a, b)
	return V2(min(a[1], b[1]), min(a[2], b[2]))
end
function v2m.Abs(a)
	return V2(abs(a[1]), abs(a[2]))
end
function v2m.Floor(a)
	return V2(floor(a[1]), floor(a[2]))
end
function v2m.Ceil(a)
	return V2(math.ceil(a[1]), math.ceil(a[2]))
end
function v2m.Angle(a, b)
	return math.acos(math.clamp(a:Dot(b) / (a.Magnitude * b.Magnitude), -1, 1))
end
v2m.lerp = v2m.Lerp
G.Vector2 = {
	new = function(x, y)
		return V2(num(x, 1), num(y, 2))
	end,
	zero = V2(0, 0),
	one = V2(1, 1),
	xAxis = V2(1, 0),
	yAxis = V2(0, 1),
}

-- CFrame: x y z, then the rotation row by row
local cm, cft, C = {}, nil, nil
local function mul(a, b)
	return C(
		a[4] * b[1] + a[5] * b[2] + a[6] * b[3] + a[1],
		a[7] * b[1] + a[8] * b[2] + a[9] * b[3] + a[2],
		a[10] * b[1] + a[11] * b[2] + a[12] * b[3] + a[3],
		a[4] * b[4] + a[5] * b[7] + a[6] * b[10],
		a[4] * b[5] + a[5] * b[8] + a[6] * b[11],
		a[4] * b[6] + a[5] * b[9] + a[6] * b[12],
		a[7] * b[4] + a[8] * b[7] + a[9] * b[10],
		a[7] * b[5] + a[8] * b[8] + a[9] * b[11],
		a[7] * b[6] + a[8] * b[9] + a[9] * b[12],
		a[10] * b[4] + a[11] * b[7] + a[12] * b[10],
		a[10] * b[5] + a[11] * b[8] + a[12] * b[11],
		a[10] * b[6] + a[11] * b[9] + a[12] * b[12]
	)
end
local function inverse(a)
	return C(
		-(a[4] * a[1] + a[7] * a[2] + a[10] * a[3]),
		-(a[5] * a[1] + a[8] * a[2] + a[11] * a[3]),
		-(a[6] * a[1] + a[9] * a[2] + a[12] * a[3]),
		a[4], a[7], a[10], a[5], a[8], a[11], a[6], a[9], a[12]
	)
end
local function spin(a, v)
	return V3(a[4] * v.X + a[5] * v.Y + a[6] * v.Z, a[7] * v.X + a[8] * v.Y + a[9] * v.Z, a[10] * v.X + a[11] * v.Y + a[12] * v.Z)
end
cft = value("CFrame", cm, function(s, k)
	if k == "Position" or k == "p" then
		return V3(s[1], s[2], s[3])
	elseif k == "LookVector" or k == "lookVector" then
		return V3(-s[6], -s[9], -s[12])
	elseif k == "X" or k == "x" then
		return s[1]
	elseif k == "Y" or k == "y" then
		return s[2]
	elseif k == "Z" or k == "z" then
		return s[3]
	elseif k == "RightVector" or k == "rightVector" or k == "XVector" then
		return V3(s[4], s[7], s[10])
	elseif k == "UpVector" or k == "upVector" or k == "YVector" then
		return V3(s[5], s[8], s[11])
	elseif k == "ZVector" then
		return V3(s[6], s[9], s[12])
	elseif k == "Rotation" then
		return C(0, 0, 0, s[4], s[5], s[6], s[7], s[8], s[9], s[10], s[11], s[12])
	end
	return nil
end, {
	__mul = function(a, b)
		local k = kind(b)
		if k == "CFrame" then
			return mul(a, b)
		elseif k == "Vector3" then
			return spin(a, b) + V3(a[1], a[2], a[3])
		end
		fail(`invalid argument #2 (CFrame expected, got {shown(b)})`)
	end,
	__add = function(a, b)
		want(b, "Vector3", 2, "add")
		return C(a[1] + b.X, a[2] + b.Y, a[3] + b.Z, a[4], a[5], a[6], a[7], a[8], a[9], a[10], a[11], a[12])
	end,
	__sub = function(a, b)
		want(b, "Vector3", 2, "sub")
		return C(a[1] - b.X, a[2] - b.Y, a[3] - b.Z, a[4], a[5], a[6], a[7], a[8], a[9], a[10], a[11], a[12])
	end,
	__eq = function(a, b)
		if kind(a) ~= kind(b) then
			return false
		end
		for i = 1, 12 do
			if rawget(a, i) ~= rawget(b, i) then
				return false
			end
		end
		return true
	end,
	__tostring = function(a)
		return table.concat(a, ", ")
	end,
})
function C(...)
	return setmetatable({ ... }, cft)
end
local function at(p)
	return C(p.X, p.Y, p.Z, 1, 0, 0, 0, 1, 0, 0, 0, 1)
end
local function look(from, to, up)
	local z = from - to
	if vector.magnitude(z) < 1e-6 then
		return at(from)
	end
	z = unit(z)
	local x = vector.cross(up or V3(0, 1, 0), z)
	if vector.magnitude(x) < 1e-6 then
		x = vector.cross(V3(0, 0, 1), z)
		if vector.magnitude(x) < 1e-6 then
			x = V3(1, 0, 0)
		end
	end
	x = unit(x)
	local y = vector.cross(z, x)
	return C(from.X, from.Y, from.Z, x.X, y.X, z.X, x.Y, y.Y, z.Y, x.Z, y.Z, z.Z)
end
local function rx(a)
	local c, s = cos(a), sin(a)
	return C(0, 0, 0, 1, 0, 0, 0, c, -s, 0, s, c)
end
local function ry(a)
	local c, s = cos(a), sin(a)
	return C(0, 0, 0, c, 0, s, 0, 1, 0, -s, 0, c)
end
local function rz(a)
	local c, s = cos(a), sin(a)
	return C(0, 0, 0, c, -s, 0, s, c, 0, 0, 0, 1)
end
local function euler(x, y, z)
	return mul(mul(rx(num(x, 1)), ry(num(y, 2))), rz(num(z, 3)))
end
local function yxz(x, y, z)
	return mul(mul(ry(num(y, 2)), rx(num(x, 1))), rz(num(z, 3)))
end
local function axis(v, a)
	v = unit(v)
	local c, s = cos(a), sin(a)
	local t, x, y, z = 1 - c, v.X, v.Y, v.Z
	return C(0, 0, 0, t * x * x + c, t * x * y - s * z, t * x * z + s * y, t * x * y + s * z, t * y * y + c, t * y * z - s * x, t * x * z - s * y, t * y * z + s * x, t * z * z + c)
end
local function toAxis(a)
	local c = math.clamp((a[4] + a[8] + a[12] - 1) / 2, -1, 1)
	local angle = math.acos(c)
	local v = V3(a[11] - a[9], a[6] - a[10], a[7] - a[5])
	return if vector.magnitude(v) < 1e-9 then V3(1, 0, 0) else unit(v), angle
end
function cm.Inverse(a)
	return inverse(a)
end
function cm.ToWorldSpace(a, b)
	return mul(a, want(b, "CFrame", 1, "ToWorldSpace"))
end
function cm.ToObjectSpace(a, b)
	return mul(inverse(a), want(b, "CFrame", 1, "ToObjectSpace"))
end
function cm.PointToWorldSpace(a, v)
	return spin(a, v) + V3(a[1], a[2], a[3])
end
function cm.PointToObjectSpace(a, v)
	local i = inverse(a)
	return spin(i, v) + V3(i[1], i[2], i[3])
end
function cm.VectorToWorldSpace(a, v)
	return spin(a, v)
end
function cm.VectorToObjectSpace(a, v)
	return spin(inverse(a), v)
end
function cm.GetComponents(a)
	return unpack(a, 1, 12)
end
function cm.ToEulerAnglesYXZ(a)
	return math.asin(math.clamp(-a[9], -1, 1)), math.atan2(a[6], a[12]), math.atan2(a[7], a[8])
end
function cm.ToEulerAnglesXYZ(a)
	return math.atan2(-a[9], a[12]), math.asin(math.clamp(a[6], -1, 1)), math.atan2(-a[5], a[4])
end
function cm.ToOrientation(a)
	return cm.ToEulerAnglesYXZ(a)
end
function cm.ToEulerAngles(a)
	return cm.ToEulerAnglesXYZ(a)
end
function cm.ToAxisAngle(a)
	return toAxis(a)
end
function cm.Orthonormalize(a)
	return a
end
function cm.Lerp(a, b, t)
	want(b, "CFrame", 1, "Lerp")
	local v, angle = toAxis(mul(inverse(a), b))
	local r = mul(C(0, 0, 0, unpack(a, 4, 12)), axis(v, angle * t))
	return C(a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t, a[3] + (b[3] - a[3]) * t, unpack(r, 4, 12))
end
function cm.FuzzyEq(a, b, e)
	for i = 1, 12 do
		if abs(a[i] - b[i]) > (e or 1e-5) * (1 + abs(a[i])) then
			return false
		end
	end
	return true
end
function cm.AngleBetween(a, b)
	local _, angle = toAxis(mul(inverse(a), b))
	return angle
end
cm.inverse, cm.toWorldSpace, cm.toObjectSpace, cm.components, cm.lerp = cm.Inverse, cm.ToWorldSpace, cm.ToObjectSpace, cm.GetComponents, cm.Lerp
cm.pointToWorldSpace, cm.pointToObjectSpace, cm.vectorToWorldSpace, cm.vectorToObjectSpace = cm.PointToWorldSpace, cm.PointToObjectSpace, cm.VectorToWorldSpace, cm.VectorToObjectSpace
cm.toEulerAnglesXYZ, cm.toAxisAngle = cm.ToEulerAnglesXYZ, cm.ToAxisAngle
G.CFrame = {
	new = function(...)
		local n = select("#", ...)
		local a, b, c = ...
		if n == 0 then
			return C(0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1)
		elseif kind(a) == "Vector3" then
			if n > 1 and b ~= nil then
				return look(a, want(b, "Vector3", 2, "new"))
			end
			return at(a)
		elseif n == 3 or n == 2 or n == 1 then
			return C(num(a, 1), num(b, 2), num(c, 3), 1, 0, 0, 0, 1, 0, 0, 0, 1)
		elseif n == 7 then
			local x, y, z, qx, qy, qz, qw = ...
			local m = sqrt(qx * qx + qy * qy + qz * qz + qw * qw)
			qx, qy, qz, qw = qx / m, qy / m, qz / m, qw / m
			return C(x, y, z, 1 - 2 * (qy * qy + qz * qz), 2 * (qx * qy - qz * qw), 2 * (qx * qz + qy * qw), 2 * (qx * qy + qz * qw), 1 - 2 * (qx * qx + qz * qz), 2 * (qy * qz - qx * qw), 2 * (qx * qz - qy * qw), 2 * (qy * qz + qx * qw), 1 - 2 * (qx * qx + qy * qy))
		elseif n == 12 then
			return C(...)
		end
		fail("Invalid number of arguments: " .. n)
	end,
	lookAt = look,
	lookAlong = function(p, d, up)
		return look(p, p + d, up)
	end,
	Angles = euler,
	fromEulerAnglesXYZ = euler,
	fromEulerAngles = euler,
	fromEulerAnglesYXZ = yxz,
	fromOrientation = yxz,
	fromAxisAngle = axis,
	fromMatrix = function(p, x, y, z)
		z = z or unit(vector.cross(x, y))
		return C(p.X, p.Y, p.Z, x.X, y.X, z.X, x.Y, y.Y, z.Y, x.Z, y.Z, z.Z)
	end,
	fromRotationBetweenVectors = function(a, b)
		local v = vector.cross(a, b)
		return if vector.magnitude(v) < 1e-9 then at(zero) else axis(v, vm.Angle(a, b))
	end,
	identity = at(zero),
}
R.at, R.look, R.spin, R.mul, R.inverse, R.yxz = at, look, spin, mul, inverse, yxz

-- Color3 and BrickColor
local colm, col, Col = {}, nil, nil
col = value("Color3", colm, function(s, k)
	return if k == "R" or k == "r" then s[1] elseif k == "G" or k == "g" then s[2] elseif k == "B" or k == "b" then s[3] else nil
end, {
	__eq = function(a, b)
		return kind(a) == kind(b) and rawget(a, 1) == rawget(b, 1) and rawget(a, 2) == rawget(b, 2) and rawget(a, 3) == rawget(b, 3)
	end,
	__tostring = function(a)
		return `{a[1]}, {a[2]}, {a[3]}`
	end,
})
function Col(r, g, b)
	return setmetatable({ r, g, b }, col)
end
R.Col = Col
function colm.Lerp(a, b, t)
	want(b, "Color3", 1, "Lerp")
	return Col(a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t, a[3] + (b[3] - a[3]) * t)
end
function colm.ToHSV(a)
	local r, g, b = a[1], a[2], a[3]
	local hi, lo = max(r, g, b), min(r, g, b)
	local d = hi - lo
	local h = if d == 0 then 0 elseif hi == r then ((g - b) / d) % 6 elseif hi == g then (b - r) / d + 2 else (r - g) / d + 4
	return h / 6, if hi == 0 then 0 else d / hi, hi
end
function colm.ToHex(a)
	return string.format("%02x%02x%02x", floor(a[1] * 255 + 0.5), floor(a[2] * 255 + 0.5), floor(a[3] * 255 + 0.5))
end
colm.lerp = colm.Lerp
G.Color3 = {
	new = function(r, g, b)
		return Col(num(r, 1), num(g, 2), num(b, 3))
	end,
	fromRGB = function(r, g, b)
		return Col(num(r, 1, "fromRGB") / 255, num(g, 2, "fromRGB") / 255, num(b, 3, "fromRGB") / 255)
	end,
	fromHSV = function(h, s, v)
		local function f(n)
			local k = (n + h * 6) % 6
			return v - v * s * max(0, min(k, 4 - k, 1))
		end
		return Col(f(5), f(3), f(1))
	end,
	fromHex = function(t)
		t = string.gsub(tostring(t), "^#", "")
		if #t == 3 then
			t = string.gsub(t, ".", "%0%0")
		end
		local n = #t == 6 and tonumber(t, 16)
		if not n then
			fail("Unable to convert characters to hex value")
		end
		return Col(floor(n / 65536) / 255, floor(n / 256) % 256 / 255, n % 256 / 255)
	end,
	toHSV = function(c)
		return c:ToHSV()
	end,
}
-- The most used of the 208 brick colours. Any other name still works and keeps its name.
local bricks = { { 1, "White", 242, 243, 243 }, { 21, "Bright red", 196, 40, 28 }, { 23, "Bright blue", 13, 105, 172 }, { 24, "Bright yellow", 245, 205, 48 }, { 26, "Black", 27, 42, 53 }, { 28, "Dark green", 40, 127, 71 }, { 37, "Bright green", 75, 151, 75 }, { 38, "Dark orange", 160, 95, 53 }, { 104, "Bright violet", 107, 50, 124 }, { 106, "Bright orange", 218, 133, 65 }, { 119, "Br. yellowish green", 164, 189, 71 }, { 125, "Light orange", 234, 184, 146 }, { 141, "Earth green", 39, 70, 45 }, { 151, "Sand green", 120, 144, 130 }, { 192, "Reddish brown", 105, 64, 40 }, { 194, "Medium stone grey", 163, 162, 165 }, { 199, "Dark stone grey", 99, 95, 98 }, { 208, "Light stone grey", 229, 228, 223 }, { 226, "Cool yellow", 253, 234, 141 }, { 1001, "Institutional white", 248, 248, 248 }, { 1002, "Mid gray", 205, 205, 205 }, { 1003, "Really black", 17, 17, 17 }, { 1004, "Really red", 255, 0, 0 }, { 1009, "New Yeller", 255, 255, 0 }, { 1010, "Really blue", 0, 0, 255 }, { 1011, "Navy blue", 0, 32, 96 }, { 1013, "Cyan", 4, 175, 236 }, { 1015, "Magenta", 170, 0, 170 }, { 1016, "Pink", 255, 102, 204 }, { 1018, "Teal", 18, 238, 212 }, { 1019, "Toothpaste", 0, 255, 255 }, { 1020, "Lime green", 0, 255, 0 }, { 1021, "Camo", 58, 125, 21 }, { 1022, "Grime", 127, 142, 100 }, { 1032, "Hot pink", 255, 0, 191 } }
local bc = value("BrickColor", {}, function(s, k)
	return if k == "Name" or k == "name" then s[1] elseif k == "Number" or k == "number" then s[2] elseif k == "Color" or k == "color" then s[3] elseif k == "r" then s[3][1] elseif k == "g" then s[3][2] elseif k == "b" then s[3][3] else nil
end, {
	__eq = function(a, b)
		return kind(a) == kind(b) and rawget(a, 1) == rawget(b, 1)
	end,
	__tostring = function(a)
		return a[1]
	end,
})
local function brick(b)
	return setmetatable({ b[2], b[1], Col(b[3] / 255, b[4] / 255, b[5] / 255) }, bc)
end
local function nearest(c)
	local best, d = bricks[16], math.huge
	for _, b in bricks do
		local e = (b[3] / 255 - c[1]) ^ 2 + (b[4] / 255 - c[2]) ^ 2 + (b[5] / 255 - c[3]) ^ 2
		if e < d then
			best, d = b, e
		end
	end
	return brick(best)
end
R.nearest = nearest
G.BrickColor = {
	new = function(a, g, b)
		if kind(a) == "Color3" then
			return nearest(a)
		elseif type(a) == "number" and g then
			return nearest(Col(a, g, b))
		end
		for _, x in bricks do
			if x[2] == a or x[1] == a then
				return brick(x)
			end
		end
		return if type(a) == "string" then setmetatable({ a, 194, Col(0.64, 0.635, 0.647) }, bc) else brick(bricks[16])
	end,
	random = function()
		return brick(bricks[math.random(#bricks)])
	end,
	palette = function(i)
		return brick(bricks[i % #bricks + 1])
	end,
}
for name, i in { White = 1, Red = 2, Blue = 3, Yellow = 4, Black = 5, Green = 6, Gray = 16, DarkGray = 17 } do
	G.BrickColor[name] = function()
		return brick(bricks[i])
	end
end

-- Plain records: fixed fields, compared by value where Roblox does
local kinds = {}
local function record(name, fields, methods, ops, lower)
	local mt = value(name, methods or {}, function(s, k)
		local v = s["\0" .. k]
		if v == nil and lower and lower[k] then
			v = lower[k](s)
		end
		return v
	end, ops)
	mt.__eq = mt.__eq or function(a, b)
		for _, f in fields do
			if rawget(a, "\0" .. f) ~= rawget(b, "\0" .. f) then
				return false
			end
		end
		return true
	end
	mt.__tostring = mt.__tostring or function(s)
		local out = {}
		for _, f in fields do
			table.insert(out, tostring(rawget(s, "\0" .. f)))
		end
		return table.concat(out, ", ")
	end
	mt.__index = (function(old)
		return function(s, k)
			local v = type(k) == "string" and rawget(s, "\0" .. k)
			if v ~= nil and v ~= false then
				return v
			elseif type(k) == "string" and table.find(fields, k) then
				return v
			elseif lower and lower[k] then
				return lower[k](s)
			elseif methods and methods[k] then
				return methods[k]
			end
			fail(`{tostring(k)} is not a valid member of {name}`)
		end
	end)(mt.__index)
	kinds[name] = { mt = mt, fields = fields }
	return function(...)
		local s = {}
		for i, f in fields do
			s["\0" .. f] = (select(i, ...))
		end
		return setmetatable(s, mt)
	end
end
R.record = record

local UD
UD = record("UDim", { "Scale", "Offset" }, nil, {
	__add = function(a, b)
		return UD(a.Scale + b.Scale, a.Offset + b.Offset)
	end,
	__sub = function(a, b)
		return UD(a.Scale - b.Scale, a.Offset - b.Offset)
	end,
	__unm = function(a)
		return UD(-a.Scale, -a.Offset)
	end,
})
G.UDim = { new = function(s, o)
	return UD(num(s, 1), num(o, 2))
end }
local UD2
UD2 = record("UDim2", { "X", "Y" }, {
	Lerp = function(a, b, t)
		local function l(p, q)
			return UD(p.Scale + (q.Scale - p.Scale) * t, p.Offset + (q.Offset - p.Offset) * t)
		end
		return UD2(l(a.X, b.X), l(a.Y, b.Y))
	end,
}, {
	__add = function(a, b)
		want(b, "UDim2", 2, "add")
		return UD2(a.X + b.X, a.Y + b.Y)
	end,
	__sub = function(a, b)
		want(b, "UDim2", 2, "sub")
		return UD2(a.X - b.X, a.Y - b.Y)
	end,
	__unm = function(a)
		return UD2(-a.X, -a.Y)
	end,
	__tostring = function(a)
		return `\{{a.X}}, \{{a.Y}}`
	end,
}, {
	Width = function(s)
		return s.X
	end,
	Height = function(s)
		return s.Y
	end,
})
R.UD2, R.UD = UD2, UD
G.UDim2 = {
	new = function(a, b, c, d)
		if kind(a) == "UDim" then
			return UD2(a, b or UD(0, 0))
		end
		return UD2(UD(num(a, 1), num(b, 2)), UD(num(c, 3), num(d, 4)))
	end,
	fromScale = function(x, y)
		return UD2(UD(num(x, 1), 0), UD(num(y, 2), 0))
	end,
	fromOffset = function(x, y)
		return UD2(UD(0, num(x, 1)), UD(0, num(y, 2)))
	end,
}
local range = record("NumberRange", { "Min", "Max" })
G.NumberRange = { new = function(a, b)
	a = num(a, 1)
	b = if b == nil then a else num(b, 2)
	if a > b then
		fail("NumberRange: invalid range")
	end
	return range(a, b)
end }
local nk = record("NumberSequenceKeypoint", { "Time", "Value", "Envelope" })
G.NumberSequenceKeypoint = { new = function(t, v, e)
	return nk(num(t, 1), num(v, 2), num(e, 3))
end }
local ck = record("ColorSequenceKeypoint", { "Time", "Value" })
G.ColorSequenceKeypoint = { new = function(t, v)
	return ck(num(t, 1), want(v, "Color3", 2, "new"))
end }
local function sequence(name, point, wrap)
	local make = record(name, { "Keypoints" })
	return { new = function(a, b)
		if type(a) == "table" and not kind(a) then
			if #a < 2 then
				fail(`{name}: requires at least 2 keypoints`)
			elseif a[1].Time ~= 0 or a[#a].Time ~= 1 then
				fail(`{name}: must start at time 0 and end at time 1`)
			end
			for i = 2, #a do
				if a[i].Time < a[i - 1].Time then
					fail(`{name}: all keypoints must be ordered by time`)
				end
			end
			return make(table.freeze(table.clone(a)))
		end
		wrap(a)
		return make(table.freeze({ point(0, a, 0), point(1, if b == nil then a else b, 0) }))
	end }
end
G.NumberSequence = sequence("NumberSequence", nk, function(a)
	num(a, 1)
end)
G.ColorSequence = sequence("ColorSequence", ck, function(a)
	want(a, "Color3", 1, "new")
end)
local rect = record("Rect", { "Min", "Max" }, nil, nil, {
	Width = function(s)
		return s.Max.X - s.Min.X
	end,
	Height = function(s)
		return s.Max.Y - s.Min.Y
	end,
})
G.Rect = { new = function(a, b, c, d)
	if kind(a) == "Vector2" then
		return rect(a, b)
	end
	return rect(V2(num(a, 1), num(b, 2)), V2(num(c, 3), num(d, 4)))
end }
local ray
ray = record("Ray", { "Origin", "Direction" }, {
	ClosestPoint = function(s, p)
		local d = s.Direction.Unit
		return s.Origin + d * max(0, (p - s.Origin):Dot(d))
	end,
	Distance = function(s, p)
		return (s:ClosestPoint(p) - p).Magnitude
	end,
}, nil, {
	Unit = function(s)
		return ray(s.Origin, s.Direction.Unit)
	end,
	unit = function(s)
		return ray(s.Origin, s.Direction.Unit)
	end,
})
G.Ray = { new = function(o, d)
	return ray(want(o or zero, "Vector3", 1, "new"), want(d or zero, "Vector3", 2, "new"))
end }
local region = record("Region3", { "CFrame", "Size" }, {
	ExpandToGrid = function(s)
		return s
	end,
})
G.Region3 = { new = function(a, b)
	return region(at((a + b) / 2), b - a)
end }
local r16 = record("Region3int16", { "Min", "Max" })
G.Region3int16 = { new = r16 }
local v316 = record("Vector3int16", { "X", "Y", "Z" })
G.Vector3int16 = { new = function(x, y, z)
	return v316(floor(num(x, 1)), floor(num(y, 2)), floor(num(z, 3)))
end }
local v216 = record("Vector2int16", { "X", "Y" })
G.Vector2int16 = { new = function(x, y)
	return v216(floor(num(x, 1)), floor(num(y, 2)))
end }
local way = record("PathWaypoint", { "Position", "Action", "Label" })
G.PathWaypoint = { new = function(p, a, l)
	return way(p, a or R.enum("PathWaypointAction", 0), l or "")
end }
local phys = record("PhysicalProperties", { "Density", "Friction", "Elasticity", "FrictionWeight", "ElasticityWeight" })
G.PhysicalProperties = { new = function(a, f, e, fw, ew)
	return if kind(a) == "EnumItem" then phys(0.7, 0.3, 0.5, 1, 1) else phys(num(a, 1), num(f, 2), num(e, 3), fw or 1, ew or 1)
end }
local tween = record("TweenInfo", { "Time", "EasingStyle", "EasingDirection", "RepeatCount", "Reverses", "DelayTime" })
G.TweenInfo = { new = function(t, s, d, n, r, w)
	local function item(v, name, default, i)
		if v == nil then
			return R.enum(name, default)
		elseif kind(v) ~= "EnumItem" or v.EnumType.__name ~= name then
			fail(`invalid argument #{i} to 'new' (Enum.{name} expected, got {shown(v)})`)
		end
		return v
	end
	return tween(if t == nil then 1 else num(t, 1), item(s, "EasingStyle", 3, 2), item(d, "EasingDirection", 1, 3), num(n, 4), not not r, num(w, 6))
end }
local font = record("Font", { "Family", "Weight", "Style" }, nil, nil, {
	Bold = function(s)
		return s.Weight.Value >= 600
	end,
})
G.Font = {
	new = function(f, w, s)
		return font(f, w or R.enum("FontWeight", 400), s or R.enum("FontStyle", 0))
	end,
	fromEnum = function(e)
		return font("rbxasset://fonts/families/" .. e.Name .. ".json", R.enum("FontWeight", 400), R.enum("FontStyle", 0))
	end,
	fromName = function(n, w, s)
		return G.Font.new("rbxasset://fonts/families/" .. n .. ".json", w, s)
	end,
	fromId = function(n, w, s)
		return G.Font.new("rbxassetid://" .. n, w, s)
	end,
}
local content = record("Content", { "SourceType", "Uri", "Object" })
G.Content = {
	fromUri = function(u)
		return content(R.enum("ContentSourceType", 1), u)
	end,
	fromAssetId = function(u)
		return content(R.enum("ContentSourceType", 1), "rbxassetid://" .. tostring(u))
	end,
	fromObject = function(o)
		return content(R.enum("ContentSourceType", 2), nil, o)
	end,
	none = content(nil, nil),
}
local faces = record("Faces", { "Top", "Bottom", "Left", "Right", "Back", "Front" })
G.Faces = { new = function(...)
	local on = {}
	for _, e in { ... } do
		on[e.Name] = true
	end
	return faces(on.Top or false, on.Bottom or false, on.Left or false, on.Right or false, on.Back or false, on.Front or false)
end }
local axes = record("Axes", { "X", "Y", "Z" })
G.Axes = { new = function(...)
	local on = {}
	for _, e in { ... } do
		on[e.Name] = true
	end
	return axes(on.X or false, on.Y or false, on.Z or false)
end }

-- Records a script may change
local function open(name, defaults, methods)
	local mt = { __kind = name, __metatable = "The metatable is locked" }
	mt.__index = function(s, k)
		local v = rawget(s, "\0" .. tostring(k))
		if v ~= nil then
			return v
		elseif methods and methods[k] then
			return methods[k]
		elseif defaults[k] ~= nil then
			return nil
		end
		fail(`{tostring(k)} is not a valid member of {name}`)
	end
	mt.__newindex = function(s, k, v)
		if defaults[k] == nil then
			fail(`{tostring(k)} is not a valid member of {name}`)
		end
		rawset(s, "\0" .. k, v)
	end
	return function()
		local s = {}
		for k, v in defaults do
			s["\0" .. k] = if type(v) == "table" and not kind(v) then table.clone(v) else v
		end
		return setmetatable(s, mt)
	end
end
local function filters(s, list)
	local all = table.clone(s.FilterDescendantsInstances)
	for _, x in if kind(list) then { list } else list do
		table.insert(all, x)
	end
	s.FilterDescendantsInstances = all
end
function R.enumsReady()
	G.RaycastParams = { new = open("RaycastParams", { FilterDescendantsInstances = {}, FilterType = R.enum("RaycastFilterType", 1), IgnoreWater = false, CollisionGroup = "Default", RespectCanCollide = false, BruteForceAllSlow = false }, { AddToFilter = filters }) }
	G.OverlapParams = { new = open("OverlapParams", { FilterDescendantsInstances = {}, FilterType = R.enum("RaycastFilterType", 1), MaxParts = 0, CollisionGroup = "Default", RespectCanCollide = false, BruteForceAllSlow = false, Tolerance = 0 }, { AddToFilter = filters }) }
	G.CatalogSearchParams = { new = open("CatalogSearchParams", { SearchKeyword = "", MinPrice = 0, MaxPrice = 0, SortType = false, CategoryFilter = false, AssetTypes = {}, BundleTypes = {} }) }
end
R.hit = record("RaycastResult", { "Instance", "Position", "Normal", "Material", "Distance" })

-- Random and DateTime
local rmt = { __kind = "Random", __metatable = "The metatable is locked" }
local rm = {}
rmt.__index = function(_, k)
	return rm[k] or fail(`{tostring(k)} is not a valid member of Random`)
end
local function draw(s)
	-- Park and Miller. Repeatable, which matters more here than being good.
	local n = (rawget(s, "\0s") * 48271) % 2147483647
	rawset(s, "\0s", n)
	return (n - 1) / 2147483646
end
function rm.NextInteger(s, a, b)
	if type(a) ~= "number" or type(b) ~= "number" then
		fail(`invalid argument #{if type(a) ~= "number" then 1 else 2} to 'NextInteger' (number expected, got {shown(if type(a) ~= "number" then a else b)})`)
	elseif b < a then
		fail("invalid argument #2 to 'NextInteger' (interval is empty)")
	end
	return floor(a) + floor(draw(s) * (floor(b) - floor(a) + 1) * 0.999999999)
end
function rm.NextNumber(s, a, b)
	a = a or 0
	return a + draw(s) * ((b or 1) - a)
end
function rm.NextUnitVector(s)
	return unit(V3(draw(s) - 0.5, draw(s) - 0.5, draw(s) - 0.4999))
end
function rm.Shuffle(s, t)
	for i = #t, 2, -1 do
		local j = floor(draw(s) * i * 0.999999999) + 1
		t[i], t[j] = t[j], t[i]
	end
end
function rm.Clone(s)
	return setmetatable({ ["\0s"] = rawget(s, "\0s") }, rmt)
end
local seed = 7
G.Random = { new = function(n)
	seed += 12345
	return setmetatable({ ["\0s"] = floor(abs(tonumber(n) or seed)) % 2147483645 + 1 }, rmt)
end }
local date
date = record("DateTime", { "UnixTimestampMillis" }, {
	ToIsoDate = function(s)
		return os.date("!%Y-%m-%dT%H:%M:%SZ", s.UnixTimestamp)
	end,
	ToUniversalTime = function(s)
		local d = os.date("!*t", s.UnixTimestamp)
		return { Year = d.year, Month = d.month, Day = d.day, Hour = d.hour, Minute = d.min, Second = d.sec, Millisecond = 0 }
	end,
	ToLocalTime = function(s)
		return s:ToUniversalTime()
	end,
	FormatUniversalTime = function(s)
		return s:ToIsoDate()
	end,
	FormatLocalTime = function(s)
		return s:ToIsoDate()
	end,
}, nil, {
	UnixTimestamp = function(s)
		return floor(s.UnixTimestampMillis / 1000)
	end,
})
G.DateTime = {
	now = function()
		return date(floor(R.clock() * 1000))
	end,
	fromUnixTimestamp = function(n)
		return date(num(n, 1) * 1000)
	end,
	fromUnixTimestampMillis = date,
	fromUniversalTime = function(y, mo, d, h, mi, s)
		return date(os.time({ year = y or 1970, month = mo or 1, day = d or 1, hour = h or 0, min = mi or 0, sec = s or 0 }) * 1000)
	end,
	fromIsoDate = function(t)
		local y, mo, d, h, mi, s = string.match(t, "(%d+)-(%d+)-(%d+)T(%d+):(%d+):(%d+)")
		return if y then date(os.time({ year = y, month = mo, day = d, hour = h, min = mi, sec = s }) * 1000) else nil
	end,
}
G.DateTime.fromLocalTime = G.DateTime.fromUniversalTime

-- A value from a place file, a .model.json or the API description
local V = {}
V.Vector3 = function(v)
	return V3(v[1], v[2], v[3])
end
V.Vector2 = function(v)
	return V2(v[1], v[2])
end
V.Color3 = function(v)
	return Col(v[1], v[2], v[3])
end
V.UDim = function(v)
	return UD(v[1], v[2])
end
V.UDim2 = function(v)
	return UD2(UD(v[1][1], v[1][2]), UD(v[2][1], v[2][2]))
end
V.CFrame = function(v)
	local p = v[1]
	if type(p) == "number" then
		return C(unpack(v, 1, 12))
	end
	local m = v[2]
	return C(p[1], p[2], p[3], m[1][1], m[1][2], m[1][3], m[2][1], m[2][2], m[2][3], m[3][1], m[3][2], m[3][3])
end
V.BrickColor = function(v)
	return G.BrickColor.new(v)
end
V.NumberRange = function(v)
	return range(v[1], v[2])
end
V.Rect = function(v)
	return rect(V.Vector2(v[1]), V.Vector2(v[2]))
end
V.Font = function(v)
	return G.Font.new(if type(v[1]) == "string" then v[1] else "rbxasset://fonts/families/SourceSansPro.json")
end
V.NumberSequence = function(v)
	local k = {}
	for i, p in v.keypoints or v do
		k[i] = nk(p.time or p[1], p.value or p[2], p.envelope or p[3] or 0)
	end
	return if #k > 1 then G.NumberSequence.new(k) else G.NumberSequence.new(0)
end
V.ColorSequence = function(v)
	local k = {}
	for i, p in v.keypoints or v do
		k[i] = ck(p.time or p[1], V.Color3(p.color or p[2]))
	end
	return if #k > 1 then G.ColorSequence.new(k) else G.ColorSequence.new(Col(1, 1, 1))
end
V.Bool = function(v)
	return not not v
end
V.PhysicalProperties = function()
	return nil
end
V.OptionalCoordinateFrame = V.PhysicalProperties
V.Faces = function()
	return faces(true, true, true, true, true, true)
end
V.Axes = function()
	return axes(true, true, true)
end
V.Content = function(v)
	return if type(v) == "string" then G.Content.fromUri(v) else G.Content.none
end
V.ContentId = function(v)
	return if type(v) == "string" then v else ""
end
function R.decode(t, v)
	if v == nil then
		return nil
	elseif string.sub(t, 1, 1) == "E" and R.enums[string.sub(t, 2)] then
		return R.enum(string.sub(t, 2), v)
	end
	local f = V[t]
	if f then
		local ok, out = pcall(f, v)
		return if ok then out else nil
	end
	return if type(v) == "table" then nil else v
end
return ""
