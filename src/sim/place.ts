// Put the whole place together: a Rojo project, a saved place file, or both.
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { deserialize, serialize } from "node:v8";
import { IgnoreMatcher } from "../util/ignore.js";
import { SENSITIVE_PATTERNS } from "../util/redact.js";
import { isInside, readFileNoFollow } from "../util/fsSafe.js";
import { isBinary, readBinary } from "./binary.js";
import { readXml } from "./xml.js";

/** One instance on its way into the simulator. Short names, because a place has thousands. */
export interface Node {
  /** class */ c: string;
  /** name */ n: string;
  /** number that references point to */ i?: number;
  /** properties */ p?: Record<string, unknown>;
  /** attributes */ a?: Record<string, unknown>;
  /** tags */ t?: string[];
  /** children */ k?: Node[];
  /** script text as read, before it gets its path */ source?: string;
  /** the file it came from */ file?: string;
  /** script in its final form */ s?: { path: string; text: string };
  /** children can be missing here */ q?: true | string[];
}
export interface Place { roots: Node[] }
export interface World {
  tree: Node[];
  /** services that can hold more than the project shows */
  open: string[];
  partial: boolean;
  /** script path in the game → file in the project */
  files: Map<string, string>;
  scripts: number;
  instances: number;
  /** where it was read from, for the report */
  from: string[];
  notes: string[];
}
export class PlaceError extends Error {}

const SERVICES = ["Workspace", "Players", "Lighting", "ReplicatedFirst", "ReplicatedStorage", "ServerScriptService", "ServerStorage", "StarterGui", "StarterPack", "StarterPlayer", "Teams", "SoundService", "TextChatService"];
const denied = new IgnoreMatcher().addPatterns(SENSITIVE_PATTERNS);
const SKIP = new Set([".git", "node_modules", ".playermind", ".rocore", ".vscode", ".idea"]);
const MAX_FILE = 200_000_000, MAX_SCRIPT = 2_000_000, MAX_FILES = 30_000;

/** One hook looks at the game several times, and reading a city map takes a second. The last big file is kept, packed, because its nodes get changed afterwards. */
let last: { key: string; packed: Buffer } | undefined;
const BIG = 1_000_000;
export async function readPlaceFile(file: string): Promise<Place> {
  const st = await fs.lstat(file, { bigint: true }).catch(() => null);
  const key = st && st.size >= BIG ? [file, st.dev, st.ino, st.size, st.mtimeNs, st.ctimeNs].join("|") : "";
  if (key && last?.key === key) return deserialize(last.packed) as Place;
  const b = await readFileNoFollow(file, MAX_FILE);
  const place = isBinary(b) ? readBinary(b) : readXml(b.toString("utf8"));
  if (key) last = { key, packed: serialize(place) };
  return place;
}

interface Tree { $path?: string | { optional?: string }; $className?: string; $properties?: Record<string, unknown>; $attributes?: Record<string, unknown>; $ignoreUnknownInstances?: boolean; [child: string]: unknown }

/** Values as Rojo writes them: plain, or wrapped in their type. */
function plain(v: unknown): unknown {
  if (!v || typeof v !== "object" || Array.isArray(v)) return v;
  const [type, x] = Object.entries(v)[0] ?? [];
  if (type === "Type" && "Value" in v) return (v as { Value: unknown }).Value;
  return type === "Color3uint8" && Array.isArray(x) ? x.map((n) => Number(n) / 255) : x;
}
function props(node: Node, p: Record<string, unknown> | undefined, a?: Record<string, unknown>) {
  for (const [k, v] of Object.entries(p ?? {})) {
    if (k === "Tags" && Array.isArray(plain(v))) node.t = (plain(v) as unknown[]).map(String);
    else if (k === "Attributes" && plain(v) && typeof plain(v) === "object") a = { ...(plain(v) as object), ...a };
    else (node.p ??= {})[k] = plain(v);
  }
  for (const [k, v] of Object.entries(a ?? {})) {
    if (v && typeof v === "object" && !Array.isArray(v)) {
      const [type, x] = Object.entries(v)[0] ?? [];
      (node.a ??= {})[k] = /^(?:String|Bool|Float32|Float64)$/.test(type ?? "") ? x : [type, x];
    } else (node.a ??= {})[k] = v;
  }
}
const NONE = Symbol("nothing");

class Builder {
  files = 0;
  notes: string[] = [];
  used: string[] = [];
  constructor(readonly root: string, readonly real: string, readonly scope: string) {}
  note(text: string) { if (this.notes.length < 20 && !this.notes.includes(text)) this.notes.push(text); }
  rel(abs: string) { return path.relative(this.root, abs).split(path.sep).join("/"); }

  async text(abs: string, max = MAX_SCRIPT) {
    if (++this.files > MAX_FILES) throw new PlaceError(`More than ${MAX_FILES} files.`);
    return (await readFileNoFollow(abs, max)).toString("utf8").replace(/^\uFEFF/, "");
  }
  async json(abs: string): Promise<unknown> {
    try { return JSON.parse((await this.text(abs)).replace(/^\s*\/\/.*$/gm, "")); } catch { this.note("Unreadable JSON: " + this.rel(abs)); return null; }
  }
  model(d: unknown, name: string): Node {
    const m = (d ?? {}) as Record<string, unknown>;
    const node: Node = { c: String(m.ClassName ?? m.className ?? "Folder"), n: String(m.Name ?? m.name ?? name) };
    props(node, (m.Properties ?? m.properties) as Record<string, unknown>, (m.Attributes ?? m.attributes) as Record<string, unknown>);
    const kids = m.Children ?? m.children;
    if (Array.isArray(kids)) node.k = kids.map((k) => this.model(k, "Folder"));
    return node;
  }
  /** One file or folder as Rojo turns it into an instance. */
  async at(abs: string, name?: string, depth = 0): Promise<Node | null | typeof NONE> {
    if (depth > 60) return null;
    const st = await fs.lstat(abs).catch(() => null);
    if (!st) return NONE;
    if (st.isSymbolicLink()) {
      // Wally links packages into place. Follow a link only while it stays inside the project.
      const to = await fs.realpath(abs).catch(() => "");
      if (!to || !isInside(this.real, to)) { this.note("Link not followed: " + this.rel(abs)); return null; }
      return this.at(path.join(this.root, path.relative(this.real, to)), name ?? path.basename(abs), depth + 1);
    }
    const base = path.basename(abs), rel = this.rel(abs);
    if (denied.ignores(rel.toLowerCase(), st.isDirectory())) return null;
    if (st.isDirectory()) {
      if (SKIP.has(base)) return null;
      const names = (await fs.readdir(abs)).sort();
      if (names.includes("default.project.json")) {
        const inner = await this.project(path.join(abs, "default.project.json"), name ?? base, depth + 1);
        if (inner) return inner;
      }
      let node: Node = { c: "Folder", n: name ?? base };
      const init = names.find((n) => /^init(?:\.(?:server|client))?\.luau?$/.test(n)) ?? names.find((n) => /^init\.(?:legacy|plugin|local)\.luau?$/.test(n));
      if (init) node = await this.script(path.join(abs, init), node.n);
      const kids: Node[] = [];
      for (const n of names) {
        if (n === init || /^init\.meta\.json$/.test(n) || SKIP.has(n)) continue;
        const child = await this.at(path.join(abs, n), undefined, depth + 1);
        if (child && child !== NONE) kids.push(child);
      }
      if (kids.length) node.k = kids;
      if (names.includes("init.meta.json")) this.meta(node, await this.json(path.join(abs, "init.meta.json")));
      return node;
    }
    if (!st.isFile()) return null;
    let node: Node | null = null, m: RegExpExecArray | null;
    try {
      if (/\.luau?$/i.test(base)) node = await this.script(abs, name);
      else if ((m = /^(.*)\.model\.json$/i.exec(base))) node = this.model(await this.json(abs), name ?? m[1]!), node.n = name ?? m[1]!;
      else if (/\.(?:meta|project)\.json$/i.test(base)) return base.endsWith(".project.json") && depth ? await this.project(abs, name ?? base.replace(/\.project\.json$/, ""), depth + 1) : null;
      else if ((m = /^(.*)\.json$/i.exec(base))) {
        const text = await this.text(abs);
        node = { c: "ModuleScript", n: name ?? m[1]!, source: `return game:GetService("HttpService"):JSONDecode(${JSON.stringify(text).replace(/\\u([\da-f]{4})/gi, "\\u{$1}")})`, file: rel };
      } else if ((m = /^(.*)\.txt$/i.exec(base))) node = { c: "StringValue", n: name ?? m[1]!, p: { Value: await this.text(abs) } };
      else if ((m = /^(.*)\.toml$/i.exec(base)) && !/^(?:wally|selene|stylua|aftman|rokit|foreman)$/i.test(m[1]!)) { this.note("Not read: " + rel); node = { c: "ModuleScript", n: name ?? m[1]! }; }
      else if ((m = /^(.*)\.rbx[ml]x?$/i.exec(base))) {
        const { roots } = await readPlaceFile(abs);
        this.number(roots);
        this.used.push(rel);
        node = roots.length === 1 ? { ...roots[0]!, n: name ?? m[1]! } : { c: "Folder", n: name ?? m[1]!, k: roots };
        this.origin(node, rel);
      }
    } catch (error) {
      if (error instanceof PlaceError) throw error;
      this.note(`Not read: ${rel} (${error instanceof Error ? error.message.slice(0, 120) : "unreadable"})`);
      return /\.rbx/i.test(base) ? { c: "Folder", n: name ?? base.replace(/\.rbx\w+$/i, ""), q: true } : null;
    }
    if (node && /\.(?:luau?|txt|json)$/i.test(base)) {
      const meta = abs.replace(/(?:\.(?:server|client|local|legacy|plugin|model))?\.\w+$/i, "") + ".meta.json";
      if (await fs.lstat(meta).then((s) => s.isFile(), () => false)) this.meta(node, await this.json(meta));
    }
    return node;
  }
  private next = 1_000_000;
  /** Keep references of several files apart. */
  number(nodes: Node[]) {
    const map = new Map<number, number>();
    const walk = (n: Node, f: (n: Node) => void) => { f(n); n.k?.forEach((k) => walk(k, f)); };
    for (const n of nodes) walk(n, (x) => { if (x.i !== undefined) map.set(x.i, this.next); if (x.i !== undefined) x.i = this.next++; });
    for (const n of nodes) walk(n, (x) => { for (const v of Object.values(x.p ?? {})) if (v && typeof v === "object" && "ref" in v) v.ref = map.get(v.ref as number); });
  }
  origin(n: Node, file: string) { n.file = file; n.k?.forEach((k) => this.origin(k, file)); }
  meta(node: Node, d: unknown) {
    const m = (d ?? {}) as { className?: string; properties?: Record<string, unknown>; attributes?: Record<string, unknown>; ignoreUnknownInstances?: boolean };
    if (typeof m.className === "string" && node.c === "Folder") node.c = m.className;
    props(node, m.properties, m.attributes);
    if (m.ignoreUnknownInstances) node.q = true;
  }
  async script(abs: string, name?: string): Promise<Node> {
    const base = path.basename(abs), m = /^(.*?)(?:\.(server|client|local|legacy|plugin))?\.luau?$/i.exec(base)!;
    const kind = m[2]?.toLowerCase();
    return { c: kind === "server" || kind === "legacy" ? "Script" : kind === "client" || kind === "local" ? "LocalScript" : kind === "plugin" ? "Folder" : "ModuleScript",
      n: name ?? m[1]!, source: await this.text(abs), file: this.rel(abs) };
  }
  async project(file: string, name: string, depth = 0): Promise<Node | null> {
    const d = await this.json(file) as { tree?: Tree } | null;
    if (!d?.tree || typeof d.tree !== "object") return null;
    return this.tree(d.tree, name, path.dirname(file), depth);
  }
  async tree(t: Tree, name: string, dir: string, depth: number): Promise<Node> {
    let node: Node = { c: "Folder", n: name };
    const where = typeof t.$path === "string" ? t.$path : t.$path?.optional;
    if (typeof where === "string") {
      const abs = path.resolve(dir, where);
      const got = isInside(this.root, abs) ? await this.at(abs, name, depth + 1) : null;
      if (got === NONE || got === null) {
        node.q = true;
        this.note(`Missing in this folder: ${where}`);
      } else node = got;
    } else node.q = t.$ignoreUnknownInstances === false ? undefined : true;
    if (typeof t.$className === "string") node.c = t.$className;
    else if (node.c === "Folder" && SERVICES.includes(name)) node.c = name;
    else if (node.c === "Folder" && /^Starter(?:Player|Character)Scripts$/.test(name)) node.c = name;
    if (t.$ignoreUnknownInstances === true) node.q = true;
    props(node, t.$properties, t.$attributes);
    for (const [k, v] of Object.entries(t)) {
      if (k.startsWith("$") || !v || typeof v !== "object") continue;
      const child = await this.tree(v as Tree, k, dir, depth + 1);
      node.k = [...(node.k ?? []).filter((x) => x.n !== k), child];
    }
    return node;
  }
}

/** Lay the synced folders over the saved place: Rojo's part wins, the rest stays. */
function overlay(base: Node, over: Node, loose: boolean): Node {
  // Without Rojo a file name doesn't say what kind of script it is. The place does.
  if (loose && over.source !== undefined && base.source !== undefined) return { ...base, source: over.source, ...(over.file ? { file: over.file } : {}), k: base.k ?? [] };
  if (over.q !== true) return { ...over, p: { ...base.p, ...over.p } };
  const kids = [...(base.k ?? [])];
  for (const k of over.k ?? []) {
    const i = kids.findIndex((x) => x.n === k.n);
    if (i < 0) kids.push(k); else kids[i] = overlay(kids[i]!, k, loose);
  }
  return { ...base, p: { ...base.p, ...over.p }, k: kids, q: undefined };
}

function lay(saved: Node[], tree: Node[], loose = false): Node[] {
  const merged = [...saved];
  for (const k of tree) {
    const i = merged.findIndex((x) => x.n === k.n);
    if (i < 0) merged.push(k); else merged[i] = overlay(merged[i]!, k, loose);
  }
  return merged;
}

export interface Loose { path: string; side: "client" | "server" | "module"; text: string; file?: string }
/** Scripts without the place around them, for example read from an open Studio. */
export function looseWorld(scripts: Loose[]): World {
  const top = new Map<string, Node>();
  for (const s of scripts) {
    const names = s.path.split(".");
    let list = top, node: Node | undefined;
    names.forEach((n, i) => {
      const lastOne = i === names.length - 1;
      let next = node ? node.k?.find((k) => k.n === n) : list.get(n);
      if (!next) { next = { c: i === 0 ? n : n === "StarterPlayerScripts" || n === "StarterCharacterScripts" ? n : "Folder", n, q: true }; if (node) (node.k ??= []).push(next); else top.set(n, next); }
      if (lastOne) { next.c = s.side === "server" ? "Script" : s.side === "client" ? "LocalScript" : "ModuleScript"; next.source = s.text; next.file = s.file ?? s.path; }
      node = next;
    });
  }
  return finish([...top.values()], ["scripts from the open place"], [], true);
}

function finish(tree: Node[], from: string[], notes: string[], partial: boolean): World {
  const files = new Map<string, string>(), open: string[] = [];
  let scripts = 0, instances = 0;
  const visit = (n: Node, prefix: string) => {
    instances++;
    const full = prefix ? prefix + "." + n.n : n.n;
    if (n.source !== undefined && /^(?:Script|LocalScript|ModuleScript)$/.test(n.c)) {
      scripts++;
      let id = full.slice(0, 240);
      for (let i = 2; files.has(id); i++) id = full.slice(0, 236) + "#" + i;
      files.set(id, n.file ?? full);
      n.s = { path: id, text: n.source };
    }
    delete n.source; delete n.file;
    n.k?.forEach((k) => visit(k, full));
  };
  tree.forEach((n) => visit(n, ""));
  for (const s of SERVICES) if (partial && (!tree.some((n) => n.n === s) || tree.find((n) => n.n === s)!.q === true)) open.push(s);
  return { tree, open, partial: open.length > 0, files, scripts, instances, from, notes };
}

/** Pick the project or place file and read everything that belongs to the game. */
export async function readWorld(root: string, choice?: string): Promise<World> {
  const base = path.resolve(root), real = await fs.realpath(base);
  const b = new Builder(base, real, "");
  const names = (await fs.readdir(base)).sort();
  let project = names.includes("default.project.json") ? "default.project.json" : undefined;
  let place: string | undefined;
  if (choice) {
    const abs = path.resolve(base, choice);
    if (!isInside(base, abs)) throw new PlaceError("Choose a file inside the project.");
    if (/\.project\.json$/i.test(choice)) {
      project = b.rel(abs);
      // The saved map lies next to the project it belongs to.
      const beside = (await fs.readdir(path.dirname(abs)).catch(() => [] as string[])).filter((n) => /\.rbxlx?$/i.test(n) && !/autosave/i.test(n));
      if (beside.length === 1) place = b.rel(path.join(path.dirname(abs), beside[0]!));
      else if (beside.length > 1) b.note(`Several place files next to ${project}, so none was read.`);
    }
    else if (/\.rbxlx?$/i.test(choice)) { place = b.rel(abs); project = undefined; }
    else throw new PlaceError("Choose a .project.json, .rbxl or .rbxlx file.");
  } else {
    const others = names.filter((n) => n.endsWith(".project.json"));
    // A test or build project is not the game.
    project ??= others.find((n) => !/test|build|dev|package|lib/i.test(n)) ?? others[0];
    const places = names.filter((n) => /\.rbxlx?$/i.test(n) && !/autosave|\.lock$/i.test(n));
    if (places.length === 1) place = places[0];
    else if (places.length > 1) {
      if (!project) {
        const dated = await Promise.all(places.map(async (n) => ({ n, at: (await fs.stat(path.join(base, n))).mtimeMs })));
        place = dated.sort((x, y) => y.at - x.at)[0]!.n;
        b.note(`Several place files. Used the newest one, ${place}.`);
      } else b.note("Several place files next to the Rojo project. Name one to include its map.");
    }
  }
  // The place often lies in a folder of its own.
  if (!place && !choice) for (const dir of names.filter((n) => /^(?:places?|game|build|studio|map|roblox)$/i.test(n))) {
    const inside = (await fs.readdir(path.join(base, dir)).catch(() => [] as string[])).filter((n) => /\.rbxlx?$/i.test(n) && !/autosave/i.test(n));
    if (inside.length === 1) { place = dir + "/" + inside[0]; break; }
  }
  let saved: Node[] | undefined;
  const from: string[] = [];
  if (place) {
    try {
      saved = (await readPlaceFile(path.join(base, place))).roots;
      saved.forEach((n) => { b.origin(n, place!); if (SERVICES.includes(n.c)) n.n = n.c; });
      from.push(place);
    } catch (error) {
      if (!project) throw new PlaceError(error instanceof Error ? error.message : "The place file could not be read.");
      b.note(`Not read: ${place} (${error instanceof Error ? error.message.slice(0, 120) : ""})`);
    }
  }
  if (project) {
    const node = await b.project(path.join(base, project), "Game");
    if (!node) throw new PlaceError(`${project} has no usable tree.`);
    from.push(project, ...b.used);
    if (node.c !== "DataModel" && !(node.k ?? []).some((k) => SERVICES.includes(k.n))) {
      // A library or a model: put it where a game would.
      return finish([{ c: "ReplicatedStorage", n: "ReplicatedStorage", q: true, k: [node] }], from, b.notes, true);
    }
    const tree = node.k ?? [];
    if (!saved) return finish(tree, from, b.notes, true);
    return finish(lay(saved, tree), from, b.notes, false);
  }
  // No project file: the layout `rojo init` makes, or folders named after services.
  const tree: Node[] = [];
  const guess: [string, string[]][] = [["src/server", ["ServerScriptService", "Server"]], ["src/client", ["StarterPlayer", "StarterPlayerScripts", "Client"]], ["src/shared", ["ReplicatedStorage", "Shared"]]];
  for (const s of [...SERVICES, "StarterPlayerScripts", "StarterCharacterScripts"]) for (const dir of [s, "src/" + s]) guess.push([dir, s.startsWith("Starter") && s.endsWith("Scripts") ? ["StarterPlayer", s] : [s]]);
  for (const [dir, where] of guess) {
    const got = await b.at(path.join(base, dir), where.at(-1));
    if (!got || got === NONE) continue;
    let list = tree;
    where.forEach((n, i) => {
      let node = list.find((x) => x.n === n);
      if (i === where.length - 1 && where.length !== 1 && !/Scripts$/.test(n)) { list.push(got); return; }
      if (!node) { node = { c: n, n, q: true, k: [] }; list.push(node); }
      if (i === where.length - 1) node.k = [...(node.k ?? []), ...(got.k ?? [])];
      list = node.k ??= [];
    });
  }
  if (!tree.length && !saved && !choice) {
    // The game can lie one folder down. Only a single candidate leaves no doubt.
    const below = (await fs.readdir(base, { withFileTypes: true })).filter((e) => e.isDirectory() && !/^(?:\.|node_modules$|Packages$|tests?$|dist$)/.test(e.name)).slice(0, 60);
    const inside = await Promise.all(below.map(async (d) => (await fs.readdir(path.join(base, d.name)).catch(() => [] as string[])).map((n) => d.name + "/" + n)));
    const projects = inside.flat().filter((n) => /\/default\.project\.json$/.test(n)), places = inside.flat().filter((n) => /\.rbxlx?$/i.test(n) && !/autosave/i.test(n));
    const one = projects.length === 1 ? projects[0] : !projects.length && places.length === 1 ? places[0] : undefined;
    if (one) return readWorld(root, one);
  }
  if (!tree.length && !saved) throw new PlaceError("Found no Rojo project and no .rbxl or .rbxlx file. Save the place into this folder with File > Save to File, or open it in Roblox Studio.");
  if (saved && (choice || !tree.length)) return finish(saved, from, b.notes, false);
  b.note("No Rojo project file. Folder names were used to place the scripts.");
  // Whatever puts these files into the game can put more next to them.
  const loosen = (n: Node) => { if (!n.source) n.q = true; n.k?.forEach(loosen); };
  tree.forEach(loosen);
  // Scripts in the folder are the ones being edited. The place around them gives the map.
  if (saved) return finish(lay(saved, tree, true), [...from, "folder names"], b.notes, false);
  return finish(tree, ["folder names"], b.notes, true);
}
