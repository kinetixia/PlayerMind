// Read-only operations on an open Studio. Script text stays in the memory of this
// process. Shared by playermind and rocore.
import { createHash } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { StudioClient, StudioError, ENABLE_HELP, launcher, type RemoteTool } from "./client.js";
import { listScripts, readScripts, unseal, wasCut, MAX_SCRIPT, SERVER_FACTS, CLIENT_FACTS } from "./luau.js";

export interface StudioInstance { id: string; name: string; placeId?: number; active?: boolean }
export type Datamodel = "Edit" | "Client" | "Server";
export interface PlayState { playing: boolean | null; datamodels: Datamodel[]; note: string }
export type Side = "server" | "client" | "module";
export interface Stamp { size: number; a: number; b: number }
export interface StudioScript extends Stamp {
  /** Safe, unique name for reports, such as studio/ServerScriptService/Shop.server.luau */
  path: string;
  instancePath: string;
  names: string[];
  className: string;
  side: Side;
  disabled: boolean;
  text?: string;
}
export interface ScriptList { scripts: StudioScript[]; revision: string; unreadable: number; oversized: number }
export interface Facts { players: number; instances?: number; width?: number; height?: number; touch?: boolean; keyboard?: boolean; mouse?: boolean; gamepad?: boolean; quality?: number }

const MAX_SCRIPTS = 12_500;
const MAX_TOTAL = 64_000_000;

const pick = (o: Record<string, unknown>, keys: string[]) => {
  const flat = new Map(Object.entries(o).map(([k, v]) => [k.toLowerCase().replace(/[^a-z]/g, ""), v]));
  for (const k of keys) { const v = flat.get(k); if (v !== undefined && v !== null && v !== "") return v; }
  return undefined;
};
/** Decode the first JSON value in a reply that can carry a text prefix. */
export function jsonIn(text: string): unknown {
  for (const start of [0, text.indexOf("{"), text.indexOf("[")]) {
    if (start < 0) continue;
    const part = text.slice(start).trim();
    for (const end of [part.length, part.lastIndexOf("}") + 1, part.lastIndexOf("]") + 1]) {
      try { const v = JSON.parse(part.slice(0, end)); if (v && typeof v === "object") return v; } catch { /* try the next span */ }
    }
  }
  return undefined;
}
/** Data from a script that returned JSON itself. Studio can wrap that text in its own object. */
export function resultIn(text: string): unknown {
  const v = jsonIn(text);
  if (v && !Array.isArray(v)) {
    const inner = pick(v as Record<string, unknown>, ["result", "output", "returnvalue", "value", "returned"]);
    if (typeof inner === "string") return jsonIn(inner) ?? v;
    if (inner && typeof inner === "object") return inner;
  }
  return v;
}
const clean = (s: string) => s.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, " ").trim().slice(0, 120);

/** Studio puts the place ID into the display name. Separate the two. */
export function splitName(raw: string): { name: string; placeId?: number } {
  const m = /\s*[([{#-]*\s*place\s*_?id\W{0,3}(\d{3,18})\s*[)\]}]*/i.exec(raw) ?? /\s*[([#]\s*(\d{6,18})\s*[)\]]?\s*$/.exec(raw);
  const id = Number(m?.[1]);
  if (!m || !Number.isSafeInteger(id) || id <= 0) return { name: clean(raw) };
  return { name: clean(raw.slice(0, m.index) + raw.slice(m.index + m[0].length)) || "Untitled place", placeId: id };
}

/** Roblox documents the fields, not their exact keys, so accept close spellings. */
export function parseInstances(text: string): StudioInstance[] {
  const out = new Map<string, StudioInstance>();
  const visit = (v: unknown, depth: number, key?: string) => {
    if (depth > 6 || !v || typeof v !== "object" || out.size >= 50) return;
    if (Array.isArray(v)) { for (const x of v) visit(x, depth + 1); return; }
    const o = v as Record<string, unknown>;
    // A window on the start page has no place to work with.
    if (Object.entries(o).some(([k, x]) => k.toLowerCase() === "name" && x === null)) return;
    let id = pick(o, ["studioid", "studioinstanceid", "instanceid", "id", "guid", "uuid"]);
    const name = pick(o, ["name", "placename", "title", "studioname", "filename", "place"]);
    if (id === undefined && key && typeof name === "string") id = key;
    if ((typeof id === "string" || typeof id === "number") && String(id).length <= 200) {
      const shown = splitName(typeof name === "string" ? name : "Untitled place");
      const given = Number(pick(o, ["placeid"]));
      const place = Number.isSafeInteger(given) && given > 0 ? given : shown.placeId;
      const active = pick(o, ["active", "isactive", "focused", "isfocused"]);
      out.set(String(id), { id: String(id), name: shown.name,
        ...(place ? { placeId: place } : {}), ...(typeof active === "boolean" ? { active } : {}) });
      return;
    }
    for (const [k, x] of Object.entries(o)) visit(x, depth + 1, k);
  };
  const data = jsonIn(text);
  visit(data, 0);
  if (data === undefined) for (const line of text.split("\n")) {
    const id = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.exec(line)?.[0];
    if (!id) continue;
    const place = /place\s*_?id\W{1,4}(\d{3,18})/i.exec(line)?.[1];
    const name = /name\W{1,4}([^,;|()"]+)/i.exec(line)?.[1] ?? line.replace(id, " ").replace(/place\s*_?id\W{1,4}\d+/i, " ").replace(/[^\p{L}\p{N} ._'-]+/gu, " ").replace(/^[\s\d.-]+|\b(studio|id)\b/gi, " ");
    out.set(id, { id, name: clean(name) || "Untitled place", ...(place && Number(place) > 0 ? { placeId: Number(place) } : {}) });
  }
  return [...out.values()];
}

export function parseState(text: string): PlayState {
  const known: Datamodel[] = ["Edit", "Client", "Server"];
  const o = jsonIn(text) as Record<string, unknown> | undefined;
  const listed = o && !Array.isArray(o) ? pick(o, ["datamodels", "availabledatamodels", "datamodeltypes", "availabledatamodeltypes"]) : undefined;
  const source = listed === undefined ? /data\s*_?models?([^\n]*)/i.exec(text)?.[1] ?? "" : JSON.stringify(listed);
  const datamodels = known.filter((d) => new RegExp(`(?<![a-z])${d}(?![a-z])`, "i").test(source));
  const mode = o && !Array.isArray(o) ? pick(o, ["playstate", "state", "mode", "studiomode", "isplaying", "playing", "isrunning"]) : undefined;
  const word = mode === undefined ? /(?:play\s*_?state|mode|state)\W{1,4}([a-z_ ]+)/i.exec(text)?.[1] ?? "" : String(mode);
  const live = datamodels.includes("Client") || datamodels.includes("Server");
  const playing = live ? true : /^(true|play|playing|run|running|start_play|run_server|paused)/i.test(word.trim()) ? true
    : datamodels.length || /^(false|edit|stop|stopped|none|idle)/i.test(word.trim()) ? false : null;
  return { playing, datamodels, note: clean(text).slice(0, 120) };
}

export function stampOf(text: string | Buffer): Stamp {
  const bytes = typeof text === "string" ? Buffer.from(text, "utf8") : text;
  let a = 0, b = 0;
  for (let i = 0; i < bytes.length; i++) {
    const v = bytes[i]!;
    a = (Math.imul(a, 31) + v) >>> 0;
    b = (b * 131 + v) % 4294967291;
  }
  return { size: bytes.length, a, b };
}
export const sameStamp = (x: Stamp, y: Stamp) => x.size === y.size && x.a === y.a && x.b === y.b;

/** One fingerprint of the code in an open place. playermind and rocore compute it the same way. */
export function revisionOf(scripts: Pick<StudioScript, "names" | "className" | "side" | "disabled" | "size" | "a" | "b">[]): string {
  const rows = scripts.map((s) => JSON.stringify([s.names, s.className, s.side, s.disabled, s.size, s.a, s.b])).sort();
  return createHash("sha256").update("roblox-code-1\n" + rows.join("\n")).digest("hex");
}

function sideOf(className: string, context: string): Side {
  if (className === "ModuleScript") return "module";
  return className === "LocalScript" || context === "Client" ? "client" : "server";
}

/** The property a tool uses for a value, checked against its own schema. */
function field(t: RemoteTool, names: string[]): string | undefined {
  const keys = Object.keys(t.properties);
  return names.map((n) => keys.find((k) => k.toLowerCase().replace(/[^a-z]/g, "") === n)).find((k) => k !== undefined);
}

export class Studio {
  private constructor(private client: StudioClient, private signal?: AbortSignal, private settle = 1000) {}
  private size = 48_000;

  static async open(name: string, version: string, signal?: AbortSignal): Promise<Studio> {
    const l = launcher();
    if (!l) throw new StudioError(process.platform === "win32" || process.platform === "darwin"
      ? "Roblox Studio's MCP launcher was not found. Install or update Roblox Studio, then open it once." : "Roblox Studio runs on Windows and macOS only. Run this on the computer with Studio.");
    return new Studio(await StudioClient.open(l, name, version, signal), signal, l.settle);
  }
  close() { return this.client.close(); }

  /** Open places. Windows register one by one after a connection opens, so look until two answers agree. */
  async instances(enough: (list: StudioInstance[]) => boolean = () => false): Promise<StudioInstance[]> {
    let text = "", before = "";
    let list: StudioInstance[] = [];
    for (let look = 0; look < 5; look++) {
      if (look) await wait(this.settle, undefined, { signal: this.signal });
      text = await this.client.call("list_roblox_studios", {}, { signal: this.signal });
      list = parseInstances(text);
      const now = list.map((s) => s.id).sort().join("\n");
      if (list.length && (now === before || enough(list))) return list;
      before = now;
    }
    if (list.length) return list;
    if (/"name"\s*:\s*null/i.test(text)) throw new StudioError("Roblox Studio is open without a place. Open your game in it.");
    if (/[0-9a-f]{8}-[0-9a-f]{4}/i.test(text)) throw new StudioError("Studio returned a list in an unknown format. Update the plugin.");
    throw new StudioError("No open place found. " + ENABLE_HELP);
  }

  private args(tool: string, id: string, values: [string[], unknown][]): Record<string, unknown> {
    const t = this.client.tools.get(tool);
    if (!t) throw new StudioError(`This Studio version has no ${tool} tool. Update Roblox Studio.`);
    const out: Record<string, unknown> = {};
    for (const [names, value] of [[["studioid", "studioinstanceid", "instanceid"], id] as [string[], unknown], ...values]) {
      const key = field(t, names);
      // An older Studio without studio_id would run on whichever window it chose.
      if (!key) throw new StudioError(`The ${tool} tool in this Studio version does not accept ${names[0] === "studioid" ? "studio_id" : names[0]}. Update Roblox Studio.`);
      const options = t.properties[key]!.enum;
      out[key] = Array.isArray(options) && typeof value === "string" ? options.find((o) => typeof o === "string" && o.toLowerCase() === value.toLowerCase()) ?? value : value;
    }
    const missing = t.required.filter((k) => !Object.hasOwn(out, k));
    if (missing.length) throw new StudioError(`The ${tool} tool needs ${missing.slice(0, 3).join(", ")}, which this plugin does not know. Update the plugin.`);
    return out;
  }

  async state(id: string): Promise<PlayState> {
    return parseState(await this.client.call("get_studio_state", this.args("get_studio_state", id, []), { signal: this.signal }));
  }

  /** Run Luau that ships with this plugin. */
  async run(id: string, side: Datamodel, code: string, timeout = 45_000): Promise<string> {
    return this.client.call("execute_luau", this.args("execute_luau", id, [[["code", "source", "script", "luau", "command"], code], [["datamodeltype", "datamodel", "context", "target"], side]]), { timeout, signal: this.signal });
  }
  /** Run Luau that returns JSON. */
  async data(id: string, side: Datamodel, code: string): Promise<unknown> {
    return resultIn(await this.run(id, side, code));
  }
  /** The game viewport as Studio encodes it, PNG or JPEG. */
  async screenshot(id: string): Promise<Buffer> {
    return this.client.image("screen_capture", this.args("screen_capture", id, []), { timeout: 45_000, signal: this.signal });
  }
  private async sealed(id: string, side: Datamodel, code: string): Promise<Buffer | "cut"> {
    const text = await this.run(id, side, code);
    const data = unseal(text);
    if (data) return data;
    if (wasCut(text)) return "cut";
    throw new StudioError("Studio did not return the expected data. " + clean(text).slice(0, 200));
  }

  async facts(id: string, side: "Client" | "Server"): Promise<Facts> {
    const data = await this.sealed(id, side, side === "Client" ? CLIENT_FACTS : SERVER_FACTS);
    const o = data === "cut" ? null : jsonIn(data.toString("utf8")) as Record<string, unknown> | null;
    const count = (v: unknown, max: number) => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= max;
    if (!o || !count(o.players, 1000)) throw new StudioError("Studio returned unusable session facts.");
    const out: Facts = { players: o.players as number };
    if (count(o.instances, 1e9)) out.instances = o.instances as number;
    if (count(o.width, 32768) && count(o.height, 32768)) { out.width = o.width as number; out.height = o.height as number; }
    for (const k of ["touch", "keyboard", "mouse", "gamepad"] as const) if (typeof o[k] === "boolean") out[k] = o[k];
    if (count(o.quality, 100)) out.quality = o.quality as number;
    return out;
  }

  /** Every script in the place with its size and checksums, without its text. */
  async list(id: string): Promise<ScriptList> {
    const rows: unknown[] = [];
    let from = 1, total = 0, page = 250;
    while (from) {
      const data = await this.sealed(id, "Edit", listScripts(from, page, 2_000_000));
      if (data === "cut") {
        if (page <= 4) throw new StudioError("Studio cuts replies too short to list the scripts.");
        page = Math.floor(page / 3);
        continue;
      }
      const r = jsonIn(data.toString("utf8")) as { total?: unknown; rows?: unknown; next?: unknown } | undefined;
      if (!r || !Number.isSafeInteger(r.total) || !Number.isSafeInteger(r.next)) throw new StudioError("Studio returned an unusable script list.");
      if (total && r.total !== total) throw new StudioError("Scripts changed while they were being listed. Try again.");
      total = r.total as number;
      if (total > MAX_SCRIPTS) throw new StudioError(`The place has ${total} scripts. The limit is ${MAX_SCRIPTS}.`);
      // JSONEncode writes an empty Luau table as [] or {}.
      const batch = Array.isArray(r.rows) ? r.rows : [];
      rows.push(...batch);
      const next = r.next as number;
      if (next && next !== from + batch.length) throw new StudioError("Studio returned an unusable script list.");
      from = next;
    }
    if (rows.length !== total) throw new StudioError("Studio returned an incomplete script list.");
    const used = new Set<string>();
    const scripts: StudioScript[] = [];
    let unreadable = 0, oversized = 0;
    for (const row of rows) {
      if (!Array.isArray(row) || row.length !== 7 || !Array.isArray(row[0]) || !row[0].length || row[0].length > 256 || !row[0].every((n) => typeof n === "string") ||
        typeof row[1] !== "string" || typeof row[2] !== "string" || !row.slice(4).every((n) => Number.isSafeInteger(n))) throw new StudioError("Studio returned an unusable script list.");
      const [names, className, context, off, size, a, b] = row as [string[], string, string, number, number, number, number];
      if (size < 0) unreadable++;
      else if (size > MAX_SCRIPT) oversized++;
      const side = sideOf(className, context);
      // Names in Studio can hold any character. Paths in reports stay plain and unique.
      const stem = ["studio", ...names.map((n) => n.replace(/[^\w.-]+/g, "_").replace(/^\.+/, "_").slice(0, 80) || "_")].join("/").slice(-330).replace(/^[^/]*\//, "studio/");
      const suffix = side === "module" ? ".luau" : `.${side}.luau`;
      let path = stem + suffix;
      for (let i = 2; used.has(path.toLowerCase()); i++) path = `${stem}-${i}${suffix}`;
      used.add(path.toLowerCase());
      scripts.push({ path, instancePath: names.join("."), names, className, side, disabled: off === 1, size, a, b });
    }
    return { scripts, revision: revisionOf(scripts), unreadable, oversized };
  }

  /** Read script text into memory. Text that is already known and unchanged is reused. */
  async read(id: string, known?: StudioScript[]): Promise<ScriptList & { reused: number }> {
    for (let attempt = 0; ; attempt++) {
      const listed = await this.list(id);
      const wanted = listed.scripts.map((s, i) => ({ s, i: i + 1 })).filter(({ s }) => s.size >= 0 && s.size <= MAX_SCRIPT);
      if (wanted.reduce((n, { s }) => n + s.size, 0) > MAX_TOTAL) throw new StudioError("The scripts in this place exceed 64 MB.");
      const old = new Map((known ?? []).filter((s) => s.text !== undefined).map((s) => [`${s.size}:${s.a}:${s.b}`, s.text!]));
      let reused = 0;
      const todo: { s: StudioScript; i: number; parts: Buffer[] }[] = [];
      for (const { s, i } of wanted) {
        const hit = s.size ? old.get(`${s.size}:${s.a}:${s.b}`) : "";
        if (hit !== undefined) { s.text = hit; if (s.size) reused++; }
        else todo.push({ s, i, parts: [] });
      }
      let at = 0, offset = 0, grow = true;
      while (at < todo.length) {
        const ranges: [number, number, number][] = [];
        const targets: { item: typeof todo[number]; bytes: number }[] = [];
        let room = this.size, next = at, start = offset;
        while (next < todo.length && room > 0 && ranges.length < 400) {
          const item = todo[next]!;
          const bytes = Math.min(room, item.s.size - start);
          ranges.push([item.i, start + 1, start + bytes]);
          targets.push({ item, bytes });
          room -= bytes;
          if (start + bytes === item.s.size) { next++; start = 0; } else start += bytes;
        }
        const data = await this.sealed(id, "Edit", readScripts(ranges));
        if (data === "cut") {
          if (this.size <= 3_000) throw new StudioError("Studio cuts replies too short to read the scripts.");
          this.size = Math.floor(this.size / 2);
          grow = false;
          continue;
        }
        if (data.length !== targets.reduce((n, t) => n + t.bytes, 0)) break;
        let p = 0;
        for (const { item, bytes } of targets) { item.parts.push(data.subarray(p, p + bytes)); p += bytes; }
        at = next;
        offset = start;
        if (grow && this.size < 400_000) this.size *= 2;
      }
      let changed = at < todo.length;
      for (const { s, parts } of changed ? [] : todo) {
        const bytes = Buffer.concat(parts);
        if (!sameStamp(stampOf(bytes), s)) { changed = true; break; }
        s.text = bytes.toString("utf8");
      }
      if (!changed) return { ...listed, reused };
      if (attempt >= 1) throw new StudioError("Scripts changed while they were being read. Finish the edit and try again.");
    }
  }
}

/** Name the simulated or real input setup that a client reports. */
export function deviceOf(f: Facts): "phone" | "tablet" | "gamepad" | "desktop" {
  if (f.touch && !f.mouse) return Math.min(f.width ?? 0, f.height ?? 0) < 600 ? "phone" : "tablet";
  return f.gamepad && !f.keyboard ? "gamepad" : "desktop";
}
