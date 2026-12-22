// Turn three public descriptions of the Roblox API into the compact api.json that the simulated
// Roblox reads: which members a class has, their types, defaults and enums.
//   rbx_reflection_database (crates.io, MIT) · properties, defaults, enums
//   @rbxts/types            (npm, MIT)       · methods, events, callbacks
//   globalTypes.d.luau      (luau-lsp, MIT)  · members that are old but still work
// Usage: node sim/api.mjs database.msgpack path/to/@rbxts/types/include path/to/globalTypes.None.d.luau
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import * as path from "node:path";

function msgpack(b) {
  let p = 0;
  const str = (n) => b.toString("utf8", p, (p += n)), bin = (n) => [...b.subarray(p, (p += n))];
  const list = (n) => Array.from({ length: n }, read), map = (n) => Object.fromEntries(Array.from({ length: n }, () => [read(), read()]));
  const num = (m, n) => { const v = b[m](p); p += n; return v; };
  function read() {
    const c = b[p++];
    if (c < 0x80) return c;
    if (c < 0x90) return map(c & 15);
    if (c < 0xa0) return list(c & 15);
    if (c < 0xc0) return str(c & 31);
    if (c >= 0xe0) return c - 256;
    switch (c) {
      case 0xc0: return null;
      case 0xc2: return false;
      case 0xc3: return true;
      case 0xc4: return bin(num("readUInt8", 1));
      case 0xc5: return bin(num("readUInt16BE", 2));
      case 0xca: return num("readFloatBE", 4);
      case 0xcb: return num("readDoubleBE", 8);
      case 0xcc: return num("readUInt8", 1);
      case 0xcd: return num("readUInt16BE", 2);
      case 0xce: return num("readUInt32BE", 4);
      case 0xcf: return Number(num("readBigUInt64BE", 8));
      case 0xd0: return num("readInt8", 1);
      case 0xd1: return num("readInt16BE", 2);
      case 0xd2: return num("readInt32BE", 4);
      case 0xd3: return Number(num("readBigInt64BE", 8));
      case 0xd9: return str(num("readUInt8", 1));
      case 0xda: return str(num("readUInt16BE", 2));
      case 0xdc: return list(num("readUInt16BE", 2));
      case 0xdd: return list(num("readUInt32BE", 4));
      case 0xde: return map(num("readUInt16BE", 2));
      case 0xdf: return map(num("readUInt32BE", 4));
    }
    throw new Error("Unexpected byte " + c.toString(16));
  }
  return read();
}

const [database, types, definitions] = process.argv.slice(2);
const [version, classes, enums] = msgpack(readFileSync(database));
const round = (v) => typeof v === "number" ? Number(v.toPrecision(7)) : Array.isArray(v) ? v.map(round) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, round(x)])) : v;
const skip = /^(?:UniqueId|HistoryId|Capabilities|Sandboxed|SerializedOverrides|SourceAssetId|Attributes|Tags|.*(?:ParamA|ParamB|SurfaceInput)|PropertyStatusStudio|PhysicsData|MeshData.*|ChildData.*|Source|ScriptGuid|LinkedSource)$/;
const out = { version: version.slice(0, 3).join("."), classes: {}, enums: {} };

for (const [name, items] of Object.values(enums)) out.enums[name] = items;
const creatable = (c) => !c[1].includes("NotCreatable") && !c[1].includes("Service");
for (const [name, c] of Object.entries(classes)) {
  const props = {};
  for (const [prop, access, type, tags, kind] of Object.values(c[3])) {
    if (access === "None" && !kind.Alias) continue;
    const t = type.Enum ? "E" + type.Enum : type.Value;
    props[prop] = (access === "Read" ? "!" : "") + (kind.Alias ? "=" + kind.Alias[0] : t);
  }
  const defaults = {};
  const parent = classes[c[2]]?.[4] ?? {};
  for (const [prop, value] of Object.entries(c[4] ?? {})) {
    if (skip.test(prop) || JSON.stringify(parent[prop]) === JSON.stringify(value)) continue;
    defaults[prop] = round(Object.values(value)[0]);
  }
  out.classes[name] = { ...(c[2] ? { s: c[2] } : {}), ...(creatable(c) ? { c: 1 } : c[1].includes("Service") ? { v: 1 } : {}), p: props, ...(Object.keys(defaults).length ? { d: defaults } : {}) };
}

const ret = (t) => {
  t = t.trim().replace(/;$/, "");
  if (/^void$|^undefined$/.test(t)) return "";
  if (/\| undefined$|^undefined \|/.test(t)) return "?";
  if (/^number$/.test(t)) return "n";
  if (/^string$/.test(t)) return "s";
  if (/^boolean$/.test(t)) return "b";
  if (/\[\]$|^Array<|^ReadonlyArray<|^Map<|^ReadonlyMap</.test(t)) return "t";
  return t.replace(/<.*/, "").slice(0, 40) || "?";
};
for (const file of ["generated/None.d.ts", "roblox.d.ts"]) {
  const text = readFileSync(path.join(types, file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  for (const m of text.matchAll(/^interface (\w+)(?:<[^{]*?>)?(?: extends ([^{]+))? \{\n([\s\S]*?)^\}/gm)) {
    const c = out.classes[m[1] === "RBXObject" ? "Object" : m[1]];
    if (!c) continue;
    for (const line of m[3].split("\n")) {
      let x;
      if ((x = /^ {4}(\w+)(?:<.*?>)?\(this: .*\): (.+)$/.exec(line)) || (x = /^ {4}(\w+)<.*\(this: .*\): (.+)$/.exec(line))) (c.m ??= {})[x[1]] ??= ret(x[2]);
      else if ((x = /^ {4}readonly (\w+): RBXScriptSignal/.exec(line))) (c.e ??= []).includes(x[1]) || c.e.push(x[1]);
      else if ((x = /^ {4}(\w+): \(?\(.*=>/.exec(line)) || (x = /^ {4}(\w+)\??: .*(?:Callback|=>)/.exec(line))) { if (!c.p[x[1]]) (c.k ??= []).push(x[1]); }
      else if ((x = /^ {4}(?:readonly |get )?(\w+)(?:\(\))?: (.+);$/.exec(line)) && !x[1].startsWith("_nominal") && !c.p[x[1]]) c.p[x[1]] = "?";
      // A declaration over several lines. Its name is what matters: a real member must never be called unknown.
      else if ((x = /^ {4}(\w+)[<(]/.exec(line))) (c.m ??= {})[x[1]] ??= "?";
    }
  }
}
// The type packages leave deprecated members out. Old games use them and they work.
const has = (name, member) => { for (let c = out.classes[name]; c; c = out.classes[c.s]) if (c.p[member] !== undefined || c.m?.[member] !== undefined || c.e?.includes(member) || c.k?.includes(member)) return true; return false; };
const luauRet = (t) => /^(?:nil|\(\))$/.test(t) ? "" : /\?$/.test(t) ? "?" : { number: "n", string: "s", boolean: "b" }[t] ?? (t.startsWith("{") ? "t" : /^\w+$/.test(t) && out.classes[t] ? t : "?");
for (const m of readFileSync(definitions, "utf8").matchAll(/^declare class (\w+)[^\n]*\n([\s\S]*?)^end$/gm)) {
  const c = out.classes[m[1]];
  if (!c) continue;
  for (const line of m[2].split("\n")) {
    let x;
    // clone and Clone are one method. The simulator looks for the capital letter by itself.
    const low = /^\t+(?:function )?([a-z])(\w+)/.exec(line);
    if (low && has(m[1], low[1].toUpperCase() + low[2])) continue;
    if ((x = /^\t+function (\w+)\(self.*?\): (.+)$/.exec(line))) { if (!has(m[1], x[1])) (c.m ??= {})[x[1]] = luauRet(x[2]); }
    else if ((x = /^\t+(\w+): (.+)$/.exec(line)) && !has(m[1], x[1])) { if (x[2].startsWith("RBXScriptSignal")) (c.e ??= []).push(x[1]); else if (!x[2].includes("->")) c.p[x[1]] = "?"; }
  }
}
writeFileSync(fileURLToPath(new URL("api.json", import.meta.url)), JSON.stringify(out));
const n = (k) => Object.values(out.classes).reduce((a, c) => a + (Array.isArray(c[k]) ? c[k].length : Object.keys(c[k] ?? {}).length), 0);
console.log(`Roblox ${out.version} · ${Object.keys(out.classes).length} classes · ${n("p")} properties · ${n("m")} methods · ${n("e")} events · ${n("k")} callbacks · ${Object.keys(out.enums).length} enums`);
