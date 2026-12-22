// Read .rbxlx and .rbxmx files completely: classes, names, properties, attributes and scripts.
import { assign } from "./binary.js";
const named = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const text = (s) => s.includes("&") ? s.replace(/&(?:(amp|lt|gt|quot|apos)|#(\d{1,7})|#x([\da-fA-F]{1,6}));/g, (_, n, d, h) => {
    if (n)
        return named[n];
    const c = d ? Number(d) : parseInt(h, 16);
    return c > 0 && c <= 0x10ffff ? String.fromCodePoint(c) : "";
}) : s;
const token = /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<(\/?)([\w:.-]+)([^<>]*?)(\/?)>/g;
export function readXml(source) {
    const roots = [], stack = [];
    const ids = new Map();
    const idOf = (r) => { if (!ids.has(r))
        ids.set(r, ids.size + 1); return ids.get(r); };
    let inProps = false, prop = null;
    let last = 0, count = 0, found = false;
    for (const m of source.matchAll(token)) {
        const before = prop ? source.slice(last, m.index) : "";
        last = m.index + m[0].length;
        if (prop) {
            if (prop.sub)
                prop.parts[prop.sub] = (prop.parts[prop.sub] ?? "") + text(before);
            else
                prop.text += text(before);
        }
        if (m[1] !== undefined) {
            if (prop) {
                if (prop.sub)
                    prop.parts[prop.sub] = (prop.parts[prop.sub] ?? "") + m[1];
                else
                    prop.text += m[1];
            }
            continue;
        }
        const tag = m[3];
        if (!tag)
            continue;
        const close = m[2] === "/", empty = m[5] === "/", attrs = m[4] ?? "";
        if (prop) {
            if (close && tag === prop.type && !prop.sub) {
                store(stack.at(-1), prop, idOf);
                prop = null;
            }
            else if (close)
                prop.sub = prop.sub.split("/").slice(0, -1).join("/");
            else if (!empty)
                prop.sub = prop.sub ? prop.sub + "/" + tag : tag;
            if (prop && prop.sub.length > 200)
                throw new Error("This Roblox XML file is damaged.");
            continue;
        }
        if (tag === "roblox")
            found = true;
        else if (tag === "Item") {
            if (close) {
                stack.pop();
                inProps = false;
                continue;
            }
            if (++count > 400_000 || stack.length > 500)
                throw new Error("This Roblox XML file is too large.");
            const c = /\bclass\s*=\s*"(\w{1,80})"/.exec(attrs)?.[1] ?? "Folder", ref = /\breferent\s*=\s*"([^"]{1,200})"/.exec(attrs)?.[1];
            const node = { c, n: c, ...(ref ? { i: idOf(ref) } : {}) };
            const parent = stack.at(-1);
            if (parent)
                (parent.k ??= []).push(node);
            else
                roots.push(node);
            if (!empty)
                stack.push(node);
        }
        else if (tag === "Properties")
            inProps = !close && !empty;
        else if (inProps && !close && stack.length) {
            const name = /\bname\s*=\s*"([^"]{1,100})"/.exec(attrs)?.[1];
            if (name && !empty)
                prop = { type: tag, name, text: "", parts: {}, sub: "" };
        }
    }
    if (!found)
        throw new Error("This is not a Roblox XML file.");
    return { roots };
}
function store(node, p, idOf) {
    const t = p.text.trim(), n = (k) => Number(p.parts[k] ?? 0) || 0;
    let v;
    switch (p.type) {
        case "string":
        case "ProtectedString":
            v = p.text;
            break;
        case "BinaryString":
            v = Buffer.from(t, "base64");
            break;
        case "bool":
            v = t === "true";
            break;
        case "int":
        case "int64":
        case "float":
        case "double":
        case "token":
        case "BrickColor":
            v = /INF$/i.test(t) ? (t.startsWith("-") ? -1e308 : 1e308) : Number(t) || 0;
            break;
        case "Vector3":
            v = [n("X"), n("Y"), n("Z")];
            break;
        case "Vector2":
            v = [n("X"), n("Y")];
            break;
        case "Color3":
            v = p.parts.R !== undefined ? [n("R"), n("G"), n("B")] : [Number(t) >> 16 & 255, Number(t) >> 8 & 255, Number(t) & 255].map((x) => x / 255);
            break;
        case "Color3uint8":
            v = [Number(t) >> 16 & 255, Number(t) >> 8 & 255, Number(t) & 255].map((x) => x / 255);
            break;
        case "UDim":
            v = [n("S"), n("O")];
            break;
        case "UDim2":
            v = [[n("XS"), n("XO")], [n("YS"), n("YO")]];
            break;
        case "CoordinateFrame":
            v = ["X", "Y", "Z", "R00", "R01", "R02", "R10", "R11", "R12", "R20", "R21", "R22"].map(n);
            break;
        case "NumberRange":
            v = t.split(/\s+/).map(Number);
            break;
        case "NumberSequence": {
            const a = t.split(/\s+/).map(Number);
            v = Array.from({ length: Math.floor(a.length / 3) }, (_, i) => a.slice(i * 3, i * 3 + 3));
            break;
        }
        case "ColorSequence": {
            const a = t.split(/\s+/).map(Number);
            v = Array.from({ length: Math.floor(a.length / 5) }, (_, i) => [a[i * 5], a.slice(i * 5 + 1, i * 5 + 4)]);
            break;
        }
        case "Rect2D":
            v = [[Number(p.parts["min/X"] ?? 0), Number(p.parts["min/Y"] ?? 0)], [Number(p.parts["max/X"] ?? 0), Number(p.parts["max/Y"] ?? 0)]];
            break;
        case "Content":
            v = p.parts.url ?? p.parts.uri ?? "";
            break;
        case "Font":
            v = [p.parts["Family/url"] ?? "", n("Weight"), p.parts.Style === "Italic" ? 1 : 0];
            break;
        case "Ref":
            if (t && t !== "null")
                (node.p ??= {})[p.name] = { ref: idOf(t) };
            return;
        default: return;
    }
    assign(node, p.name, v);
}
