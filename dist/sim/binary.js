// Read .rbxl and .rbxm files: the format Roblox Studio saves by default. Only data is read.
// Limits keep a hostile file from using more memory than a real place would.
import * as zlib from "node:zlib";
const MAGIC = Buffer.from("<roblox!\x89\xff\r\n\x1a\n", "latin1");
const MAX_CHUNK = 400_000_000, MAX_INSTANCES = 400_000;
const bad = () => { throw new Error("This Roblox file is damaged or uses an unknown format."); };
function lz4(src, size) {
    const out = Buffer.alloc(size);
    let i = 0, o = 0;
    const more = (n) => { let b; do {
        b = src[i++] ?? bad();
        n += b;
    } while (b === 255); return n; };
    while (i < src.length) {
        const token = src[i++];
        let n = token >> 4;
        if (n === 15)
            n = more(n);
        if (i + n > src.length || o + n > size)
            bad();
        src.copy(out, o, i, i + n);
        i += n;
        o += n;
        if (i >= src.length)
            break;
        const back = src[i] | src[i + 1] << 8;
        i += 2;
        n = token & 15;
        if (n === 15)
            n = more(n);
        n += 4;
        if (!back || back > o || o + n > size)
            bad();
        for (; n > 0; n--, o++)
            out[o] = out[o - back];
    }
    return o === size ? out : bad();
}
class Reader {
    b;
    at = 0;
    constructor(b) {
        this.b = b;
    }
    need(n) { if (n < 0 || this.at + n > this.b.length)
        bad(); const p = this.at; this.at += n; return p; }
    u8() { return this.b[this.need(1)]; }
    u16() { return this.b.readUInt16LE(this.need(2)); }
    u32() { return this.b.readUInt32LE(this.need(4)); }
    f32() { return this.b.readFloatLE(this.need(4)); }
    f64() { return this.b.readDoubleLE(this.need(8)); }
    bytes(n) { const p = this.need(n); return this.b.subarray(p, p + n); }
    string() { return this.bytes(this.u32()); }
    /** Values stored byte by byte across the whole list. */
    words(n) {
        const p = this.need(n * 4), b = this.b, out = new Array(n);
        for (let i = 0; i < n; i++)
            out[i] = (b[p + i] << 24 | b[p + n + i] << 16 | b[p + 2 * n + i] << 8 | b[p + 3 * n + i]) >>> 0;
        return out;
    }
    ints(n) { return this.words(n).map((v) => (v >>> 1) ^ -(v & 1)); }
    refs(n) { let last = 0; return this.ints(n).map((v) => (last += v)); }
    floats(n) {
        const d = new DataView(new ArrayBuffer(4));
        return this.words(n).map((v) => { d.setUint32(0, (v >>> 1 | v << 31) >>> 0); return d.getFloat32(0); });
    }
    longs(n) {
        const p = this.need(n * 8), out = new Array(n);
        for (let i = 0; i < n; i++) {
            let v = 0n;
            for (let k = 0; k < 8; k++)
                v = v << 8n | BigInt(this.b[p + k * n + i]);
            out[i] = Number(BigInt.asIntN(64, v >> 1n ^ -(v & 1n)));
        }
        return out;
    }
}
const normals = [[1, 0, 0], [0, 1, 0], [0, 0, 1], [-1, 0, 0], [0, -1, 0], [0, 0, -1]];
/** One of the 24 right-angled rotations, as rows. */
export function rotation(id) {
    const x = normals[Math.floor((id - 1) / 6)], y = normals[(id - 1) % 6];
    if (!x || !y)
        return [1, 0, 0, 0, 1, 0, 0, 0, 1];
    const z = [x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]];
    return [x[0], y[0], z[0], x[1], y[1], z[1], x[2], y[2], z[2]];
}
const zip = (...lists) => lists[0].map((_, i) => lists.map((l) => l[i]));
function values(r, type, n) {
    const each = (f) => Array.from({ length: n }, f);
    switch (type) {
        case 0x01: return each(() => r.string());
        case 0x02: return each(() => r.u8() !== 0);
        case 0x03: return r.ints(n);
        case 0x04: return r.floats(n);
        case 0x05: return each(() => r.f64());
        case 0x06: return zip(r.floats(n), r.ints(n));
        case 0x07: {
            const a = [r.floats(n), r.floats(n), r.ints(n), r.ints(n)];
            return a[0].map((_, i) => [[a[0][i], a[2][i]], [a[1][i], a[3][i]]]);
        }
        case 0x0b:
        case 0x12: return r.words(n);
        case 0x0c:
        case 0x0e: return zip(r.floats(n), r.floats(n), r.floats(n));
        case 0x0d: return zip(r.floats(n), r.floats(n));
        case 0x10: {
            const turns = each(() => { const id = r.u8(); return id ? rotation(id) : Array.from({ length: 9 }, () => r.f32()); });
            const p = zip(r.floats(n), r.floats(n), r.floats(n));
            return turns.map((t, i) => [...p[i], ...t]);
        }
        // A reference keeps its own shape, so that it can never pass for a number.
        case 0x13: return r.refs(n).map((v) => v < 0 ? null : { ref: v + 1 });
        case 0x15: return each(() => Array.from({ length: Math.min(r.u32(), 100) }, () => [r.f32(), r.f32(), r.f32()]));
        case 0x16: return each(() => Array.from({ length: Math.min(r.u32(), 100) }, () => { const t = r.f32(), c = [r.f32(), r.f32(), r.f32()]; r.f32(); return [t, c]; }));
        case 0x17: return each(() => [r.f32(), r.f32()]);
        case 0x18: {
            const a = [r.floats(n), r.floats(n), r.floats(n), r.floats(n)];
            return a[0].map((_, i) => [[a[0][i], a[1][i]], [a[2][i], a[3][i]]]);
        }
        case 0x1a: {
            const c = [r.bytes(n), r.bytes(n), r.bytes(n)];
            return each(() => 0).map((_, i) => c.map((x) => x[i] / 255));
        }
        case 0x1b: return r.longs(n);
        case 0x20: return each(() => { const family = r.string().toString("utf8"), weight = r.u16(), style = r.u8(); r.string(); return [family, weight, style]; });
        case 0x22: {
            const kinds = r.ints(n), uris = Array.from({ length: Math.min(r.u32(), n) }, () => r.string().toString("utf8"));
            let u = 0;
            return kinds.map((k) => k === 1 ? uris[u++] ?? null : null);
        }
        default: return null;
    }
}
/** Attributes, stored as one block of bytes. */
export function attributes(b) {
    const out = {}, r = new Reader(b);
    try {
        for (let n = b.length >= 4 ? r.u32() : 0; n > 0; n--) {
            const name = r.string().toString("utf8"), t = r.u8();
            const f = (k) => Array.from({ length: k }, () => r.f32());
            if (t === 0x02)
                out[name] = r.string().toString("utf8");
            else if (t === 0x03)
                out[name] = r.u8() !== 0;
            else if (t === 0x05)
                out[name] = r.f32();
            else if (t === 0x06)
                out[name] = r.f64();
            else if (t === 0x09)
                out[name] = ["UDim", [r.f32(), r.b.readInt32LE(r.need(4))]];
            else if (t === 0x0a)
                out[name] = ["UDim2", [0, 1].map(() => [r.f32(), r.b.readInt32LE(r.need(4))])];
            else if (t === 0x0e)
                out[name] = ["BrickColor", r.u32()];
            else if (t === 0x0f)
                out[name] = ["Color3", f(3)];
            else if (t === 0x10)
                out[name] = ["Vector2", f(2)];
            else if (t === 0x11)
                out[name] = ["Vector3", f(3)];
            else if (t === 0x14) {
                const p = f(3), id = r.u8();
                out[name] = ["CFrame", [...p, ...(id ? rotation(id) : f(9))]];
            }
            else if (t === 0x15) {
                const e = r.string().toString("utf8");
                out[name] = ["E" + e, r.u32()];
            }
            else if (t === 0x17)
                out[name] = ["NumberSequence", Array.from({ length: Math.min(r.u32(), 100) }, () => { const e = r.f32(), time = r.f32(); return [time, r.f32(), e]; })];
            else if (t === 0x19)
                out[name] = ["ColorSequence", Array.from({ length: Math.min(r.u32(), 100) }, () => { r.f32(); const time = r.f32(); return [time, f(3)]; })];
            else if (t === 0x1b)
                out[name] = ["NumberRange", f(2)];
            else if (t === 0x1c)
                out[name] = ["Rect", [f(2), f(2)]];
            else
                break; // Unknown type: its length is unknown too.
        }
    }
    catch { /* keep what was readable */ }
    return out;
}
export const tagList = (b) => b.toString("utf8").split("\0").filter(Boolean).slice(0, 200);
export const isBinary = (b) => b.subarray(0, 14).equals(MAGIC.subarray(0, 14));
/** `only` names the properties to keep. Skipping the rest makes a large map much quicker to read. */
export function readBinary(file, only) {
    if (!isBinary(file))
        bad();
    const head = new Reader(file);
    head.at = 16;
    if (head.u32() > 20_000)
        bad();
    if (head.u32() > MAX_INSTANCES)
        throw new Error(`More than ${MAX_INSTANCES} instances.`);
    head.at += 8;
    const nodes = new Map(), classes = new Map();
    const roots = [], placed = new Set();
    let total = 0;
    while (head.at < file.length) {
        const name = head.bytes(4).toString("latin1"), packed = head.u32(), size = head.u32();
        head.at += 4;
        if (name === "END\0")
            break;
        if (size > MAX_CHUNK || (total += size) > MAX_CHUNK * 2)
            throw new Error("This Roblox file is too large.");
        const raw = head.bytes(packed || size);
        if (name !== "INST" && name !== "PROP" && name !== "PRNT")
            continue;
        let data = raw;
        if (packed) {
            if (raw.readUInt32LE(0) === 0xfd2fb528) {
                const open = zlib.zstdDecompressSync;
                if (!open)
                    throw new Error("This place is compressed with Zstandard. Reading it needs Node.js 22.15 or newer.");
                data = open(raw, { maxOutputLength: size });
            }
            else
                data = lz4(raw, size);
        }
        const r = new Reader(data);
        if (name === "INST") {
            const id = r.u32(), className = r.string().toString("utf8");
            r.u8();
            const n = r.u32();
            if (n > MAX_INSTANCES || nodes.size + n > MAX_INSTANCES)
                bad();
            const refs = r.refs(n);
            classes.set(id, refs);
            for (const ref of refs)
                nodes.set(ref, { c: className, n: className, i: ref + 1 });
        }
        else if (name === "PROP") {
            const refs = classes.get(r.u32()), prop = r.string().toString("utf8");
            if (!refs || r.at >= data.length || only && !only.has(prop))
                continue;
            const list = values(r, r.u8(), refs.length);
            if (list)
                refs.forEach((ref, i) => assign(nodes.get(ref), prop, list[i]));
        }
        else {
            r.u8();
            const n = r.u32();
            if (n > MAX_INSTANCES)
                bad();
            const kids = r.refs(n), parents = r.refs(n);
            kids.forEach((k, i) => {
                const node = nodes.get(k), parent = nodes.get(parents[i]);
                // One parent each. Otherwise a small file could describe an endless tree.
                if (!node || node === parent || placed.has(k))
                    return;
                placed.add(k);
                if (parent)
                    (parent.k ??= []).push(node);
                else
                    roots.push(node);
            });
        }
    }
    return { roots };
}
/** Put a property where the simulator expects it. */
export function assign(node, prop, value) {
    if (Buffer.isBuffer(value)) {
        if (prop === "AttributesSerialize") {
            const a = attributes(value);
            if (Object.keys(a).length)
                node.a = a;
            return;
        }
        if (prop === "Tags") {
            const t = tagList(value);
            if (t.length)
                node.t = t;
            return;
        }
        value = value.toString("utf8");
    }
    if (value === null || value === undefined)
        return;
    if (prop === "Name")
        node.n = String(value);
    else if (prop === "Source")
        node.source = String(value);
    else if (prop === "size")
        (node.p ??= {}).Size = value;
    else if (prop === "shape")
        (node.p ??= {}).Shape = value;
    else if (prop === "Color3uint8")
        (node.p ??= {}).Color = value;
    else if (prop === "Health_XML")
        (node.p ??= {}).Health = value;
    else if (!/^(?:UniqueId|HistoryId|ScriptGuid|LinkedSource|PhysicsData|MeshData\d*|ChildData\d*|AeroMeshData|PhysicalConfigData|SmoothGrid|PhysicsGrid|MaterialColors|CapabilitiesSerialize|.*Param[AB]|.*SurfaceInput)$/.test(prop))
        (node.p ??= {})[prop] = value;
}
