import { redact, stripControl } from "../util/redact.js";
const controls = new Set(["TextButton", "ImageButton", "ProximityPrompt", "ClickDetector"]);
const parts = new Set(["Part", "MeshPart", "SpawnLocation", "UnionOperation", "WedgePart", "TrussPart", "Seat", "VehicleSeat"]);
const remotes = new Set(["RemoteEvent", "UnreliableRemoteEvent", "RemoteFunction"]);
const entities = new Map(Object.entries({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" }));
function nameOf(raw) {
    const decoded = raw.replace(/&(amp|lt|gt|quot|apos|#\d{1,7}|#x[\da-fA-F]{1,6});/g, (_, key) => {
        if (entities.has(key))
            return entities.get(key);
        const value = key.startsWith("#x") ? parseInt(key.slice(2), 16) : Number(key.slice(1));
        return value <= 0x10ffff ? String.fromCodePoint(value) : "";
    });
    return stripControl(redact(decoded)).replace(/\s+/g, " ").trim().slice(0, 100);
}
export function readInstances(file, text) {
    const tags = [];
    const items = [];
    let active;
    let root = false;
    let offset = 0;
    let line = 1;
    let property = "";
    let count = 0;
    const fail = () => { throw new Error("malformed, unsupported or oversized Roblox XML"); };
    const advance = (end) => {
        while (offset < end)
            if (text.charCodeAt(offset++) === 10)
                line++;
    };
    while (offset < text.length) {
        const start = text.indexOf("<", offset);
        const chunk = text.slice(offset, start < 0 ? text.length : start);
        if (!tags.length && chunk.trim())
            fail();
        if (start < 0)
            break;
        advance(start);
        if (++count > 300_000)
            fail();
        const skip = text.startsWith("<!--", start) ? "-->" : text.startsWith("<![CDATA[", start) ? "]]>" : text.startsWith("<?xml ", start) ? "?>" : "";
        if (skip) {
            const end = text.indexOf(skip, start + 2);
            if (end < 0)
                fail();
            advance(end + skip.length);
            continue;
        }
        const end = text.indexOf(">", start);
        if (end < 0 || end - start > 4096)
            fail();
        const tag = text.slice(start + 1, end).trim();
        const closing = tag.startsWith("/");
        const empty = tag.endsWith("/");
        const name = /^\/?([\w:.-]+)(?:\s|\/?$)/.exec(tag)?.[1];
        if (!name || tag.includes("<"))
            return fail();
        if (closing) {
            if (tags.pop() !== name || tag !== "/" + name)
                fail();
            if (active && tags.at(-1) === "Properties") {
                if (property === "Name" && name === "string" && chunk.length <= 512)
                    active.name = nameOf(chunk) || active.className;
                if (name === "bool" && ["Enabled", "Visible", "Interactable"].includes(property) && chunk.trim() === "false")
                    active.disabled = true;
                property = "";
            }
            if (name === "Item")
                active = active?.parent;
        }
        else {
            if (!tags.length) {
                if (root || name !== "roblox")
                    fail();
                root = true;
            }
            if (tags.length > 128)
                fail();
            if (name === "Item") {
                if (tags.at(-1) !== "Item" && tags.at(-1) !== "roblox")
                    fail();
                const className = /\sclass\s*=\s*["'](\w{1,64})["']/.exec(tag)?.[1];
                if (!className || items.length >= 25_000)
                    return fail();
                const item = { className, name: className, line, disabled: false, parent: active };
                items.push(item);
                if (!empty)
                    active = item;
            }
            else if (tags.at(-1) === "Properties") {
                property = /\sname\s*=\s*["'](\w+)["']/.exec(tag)?.[1] ?? "";
            }
            if (!empty)
                tags.push(name);
        }
        advance(end + 1);
    }
    if (!root || tags.length)
        fail();
    const summary = { file, instances: items.length, parts: 0, scripts: 0, hiddenControls: 0, entries: 0 };
    const mechanics = [];
    for (const item of items) {
        const { className, name, line } = item;
        if (parts.has(className))
            summary.parts++;
        if (/^(LocalScript|ModuleScript|Script)$/.test(className))
            summary.scripts++;
        item.disabled ||= !!item.parent?.disabled;
        const add = (kind, inferred = false) => {
            if (mechanics.length >= 2000)
                fail();
            const names = [name];
            for (let p = item.parent; p && names.length < 8; p = p.parent)
                names.unshift(p.name);
            mechanics.push({
                id: "", name, kind, detail: className,
                provenance: {
                    method: "roblox-xml:" + className, confidence: inferred ? "low" : "high", status: inferred ? "inferred" : "confirmed",
                    sources: [{ file, lineStart: line, lineEnd: line, instancePath: names.join(".") }],
                    limits: "Exported instance. Runtime visibility, behaviour and event connections require Studio.",
                },
            });
        };
        if (controls.has(className)) {
            if (item.disabled)
                summary.hiddenControls++;
            else {
                summary.entries++;
                add("ui-entry");
            }
        }
        if (!item.disabled && /^(TextLabel|TextButton|Frame|ScreenGui)$/.test(className) && /tutorial|onboarding|firsthint/i.test(name))
            add("tutorial", true);
        if (remotes.has(className))
            add("remote");
        if (className === "SpawnLocation" && !item.disabled)
            add("lifecycle");
        if (parts.has(className) && /checkpoint/i.test(name))
            add("checkpoint", true);
        if (parts.has(className) && /^(?:killbrick|lava|killpart)\d*$/i.test(name))
            add("hazard", true);
    }
    return { summary, mechanics };
}
