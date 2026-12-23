// The rehearsal: play the game's real code once and keep the result while the code stays the same.
// Both plugins write the same file format, so one of them can use what the other already played.
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { createHash } from "node:crypto";
import { readFileNoFollow, readJson, writeJsonAtomic } from "../util/fsSafe.js";
import { api, runtime, vm } from "./blob.js";
import { judge, type Problem } from "./judge.js";
import { readWorld, type World } from "./place.js";
import { runWorld, type Raw, type RunOptions } from "./run.js";

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
let engine: string | undefined;
/** Changes with every change of the simulator, so an old result is never read as a new one. */
export const simulator = () => engine ??= sha([vm, runtime, api].join("|")).slice(0, 16);

export interface Known { key: string; kind: Problem["kind"]; certainty: Problem["certainty"]; severity: Problem["severity"] }
interface Saved { version: 1; simulator: string; code: string; at: string; raw: Raw; /** real seconds it was allowed */ seconds?: number; /** when it began */ from?: number; known: Known[] }
export interface Rehearsal {
  world: World;
  raw: Raw;
  problems: Problem[];
  /** the code and place it ran on */
  code: string;
  at: string;
  /** taken from an earlier run of the same code */
  reused: boolean;
  /** problems of the last run on other code, to compare with */
  before?: Known[];
}
const brief = ({ key, kind, certainty, severity }: Problem): Known => ({ key, kind, certainty, severity });
export interface RehearseOptions extends Pick<RunOptions, "seconds" | "signal"> {
  /** scripts and tree when they don't come from the folder */
  world?: World;
  place?: string;
  fresh?: boolean;
  /** only look for a finished run */
  saved?: boolean;
}

const LIMIT = 60_000_000;
const NAME = "rehearsal.json";
/** A saved run is a file in the project, so anybody could have written it. */
function valid(v: unknown): v is Saved {
  const s = v as Saved | null;
  const text = (x: unknown, most = 4000) => typeof x === "string" && x.length <= most;
  return !!s && typeof s === "object" && s.version === 1 && text(s.simulator) && text(s.code) && text(s.at) && Number.isFinite(Date.parse(s.at)) &&
    !!s.raw && typeof s.raw === "object" && Array.isArray(s.raw.errors) && Array.isArray(s.raw.phases) && Array.isArray(s.raw.snapshots) && !!s.raw.lines && typeof s.raw.lines === "object" &&
    (s.seconds === undefined || Number.isFinite(s.seconds)) && (s.from === undefined || Number.isFinite(s.from)) && Array.isArray(s.known) && s.known.length <= 2000 && s.known.every((k) => k && text(k.key, 5000) && text(k.kind, 40) && text(k.certainty, 20) && text(k.severity, 20));
}
async function load(file: string): Promise<Saved | null> {
  const v = await readJson<unknown>(file, LIMIT).catch(() => null);
  return valid(v) ? v : null;
}

export const codeOf = (world: World) => sha(JSON.stringify([world.tree, world.open]));

/** Play the game of a folder. `own` and `other` are the data folders of this plugin and its partner. */
export async function rehearse(root: string, own: string, other: string, o: RehearseOptions = {}): Promise<Rehearsal | null> {
  const world = o.world ?? await readWorld(root, o.place);
  if (!world.scripts) return null;
  const code = codeOf(world), began = Date.now();
  const file = path.join(root, own, NAME);
  const mine = await load(file);
  const same = (s: Saved | null) => s && s.simulator === simulator() && s.code === code ? s : null;
  const before = mine && mine.code !== code && mine.simulator === simulator() ? { before: mine.known } : {};
  const finished = async (): Promise<Rehearsal | null> => {
    const own = same(await load(file)), known = own ?? same(await load(path.join(root, other, NAME)));
    if (!known) return null;
    // Whoever has more time than a run that was cut short gets a whole one.
    if (cutAt(known.raw) && !o.saved && (o.seconds ?? 20) > (known.seconds ?? 0)) return null;
    try {
      const problems = judge(known.raw, world);
      if (!own) await writeJsonAtomic(file, { ...known, known: problems.map(brief) }, false);
      return { world, raw: known.raw, problems, code, at: known.at, reused: true, ...before };
    } catch { return null; /* damaged: play again */ }
  };
  const old = o.fresh ? null : await finished();
  if (old || o.saved) return old;
  // Both plugins wake up after the same edit. One of them plays and the other one reads the result.
  const lock = path.join(os.tmpdir(), "roblox-rehearsal-" + sha([path.resolve(root), code, simulator()].join("|")).slice(0, 24));
  const turn = await claim(lock, o.signal);
  try {
    const theirs = turn.waited && !o.fresh ? await finished() : null;
    if (theirs) return theirs;
    const raw = await runWorld(world, { seconds: o.seconds ?? 20, ...(o.signal ? { signal: o.signal } : {}) });
    const problems = judge(raw, world), at = new Date().toISOString();
    // A slow run of older code must not replace the result of newer code.
    const newer = await load(file).then((s) => !!s && s.code !== code && (s.from ?? 0) > began && s.from! <= Date.now());
    if (!newer) await writeJsonAtomic(file, { version: 1, simulator: simulator(), code, at, raw, seconds: o.seconds ?? 20, from: began, known: problems.map(brief) } satisfies Saved, false);
    return { world, raw, problems, code, at, reused: false, ...before };
  } finally { if (turn.mine) await fs.unlink(lock).catch(() => {}); }
}

/** Wait until nobody else plays the same code. `mine` says that the mark has to be removed again. */
async function claim(lock: string, signal?: AbortSignal): Promise<{ mine: boolean; waited: boolean }> {
  for (let waited = 0; waited < 25_000 && !signal?.aborted; waited += 100) {
    // An exclusive create follows no links and overwrites nothing.
    try { await fs.writeFile(lock, String(process.pid), { flag: "wx", mode: 0o600 }); return { mine: true, waited: waited > 0 }; }
    catch (e) { if ((e as NodeJS.ErrnoException).code !== "EEXIST") break; }
    const [st, pid] = await Promise.all([fs.lstat(lock).catch(() => null), readFileNoFollow(lock, 20).then(Number, () => 0)]);
    if (st && (Date.now() - st.mtimeMs > 60_000 || pid > 0 && !alive(pid))) await fs.unlink(lock).catch(() => {});
    else await new Promise((r) => setTimeout(r, 100));
  }
  return { mine: false, waited: true };
}
export function alive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; }
}

/** The first part that wasn't finished. Trying things out has an end of its own, so it doesn't count. */
export const cutAt = (raw: Raw): string | undefined => raw.phases.find((p) => p.cut && ["second", "respawn", "return", "outage", "cycles", "early", "attack"].includes(p.name))?.name ?? raw.timeout;

/** How much of the code ran, in percent. */
export function coverage(raw: Raw): { percent: number; hit: number; total: number; dark: string[] } {
  let hit = 0, total = 0;
  const dark: string[] = [];
  for (const [name, l] of Object.entries(raw.lines)) { hit += l.hit; total += l.total; if (!l.hit) dark.push(name); }
  return { percent: total ? Math.round(hit / total * 100) : 0, hit, total, dark: [...new Set([...dark, ...raw.never])] };
}

const LONG: Record<string, string> = { second: "the second player", respawn: "dying", return: "leaving and coming back", outage: "the data store failure", cycles: "players who come and go", early: "a purchase while loading", deeds: "trying every action from known states", crowd: "several players at once", attack: "the changed remote messages" };
const said: Record<string, string> = { join: "joined", play: "tried everything in reach", wait: "waited", again: "kept playing", second: "met a second player", respawn: "died and came back", return: "left and returned", outage: "lived through a data store failure", early: "bought something while still loading", deeds: "tried every action rich, poor and with exactly enough", crowd: "stood in a server with six players", attack: "sent changed remote messages", close: "saw the server close" };
export const tried = (raw: Raw) => raw.actions.filter((a) => !a.round).length;
/** What the simulated player did, in one sentence. */
export function story(raw: Raw): string {
  const did = raw.phases.filter((p) => !p.stopped && !p.cut && said[p.name]).map((p) => p.name === "play" ? tried(raw) ? `tried ${tried(raw)} thing${tried(raw) === 1 ? "" : "s"}` : "found nothing to press or touch" : said[p.name]!);
  const minutes = Math.round(raw.time / 60 * 10) / 10;
  return `A simulated player ${did.length > 1 ? did.slice(0, -1).join(", ") + " and " + did.at(-1) : did[0] ?? "never got into the game"}. ${minutes} minutes of play in ${(raw.wall / 1000).toFixed(1)} s.${raw.timeout ? ` Stopped during "${raw.timeout}", because the time was up.` : ""}`;
}
/** What the run can't know. */
export function limits(raw: Raw, world: World): string[] {
  const out: string[] = [];
  const missing = [...new Set(Object.keys(raw.missing).map((k) => k.replace(/^Players\.[^.]+\./, "")))];
  if (missing.length) out.push(`Not in the project, so the game got a stand-in: ${missing.slice(0, 6).join(", ")}${missing.length > 6 ? ` and ${missing.length - 6} more` : ""}.${world.partial ? " Save the place as a .rbxl next to the project to include the map." : ""}`);
  const approx = Object.keys(raw.approx);
  if (approx.length) out.push(`Only roughly simulated: ${approx.slice(0, 6).join(", ")}${approx.length > 6 ? ` and ${approx.length - 6} more` : ""}.`);
  if (raw.broken) out.push(`The simulator itself failed in the part "${raw.broken.phase}".`);
  const own = raw.errors.filter((e) => !e.frames.length && !e.from).length;
  if (own) out.push(`The simulator had ${own} error${own === 1 ? "" : "s"} of its own.`);
  if (raw.missed.length) out.push(`Never pressed, because it never got onto the screen: ${raw.missed.slice(0, 6).map((n) => n.replace(/^Players\.[^.]+\.PlayerGui\./, "")).join(", ")}${raw.missed.length > 6 ? ` and ${raw.missed.length - 6} more` : ""}.`);
  const rest = raw.untried ?? [];
  if (rest.length) out.push(`Not tried, because the same line makes many of them: ${rest.slice(0, 6).map((n) => n.replace(/^Players\.[^.]+\.PlayerGui\./, "")).join(", ")}${rest.length > 6 ? ` and ${rest.length - 6} more` : ""}.`);
  const cut = raw.phases.filter((p) => p.cut && LONG[p.name]).map((p) => LONG[p.name]!);
  if (cut.length) out.push(`The game is heavy, so these parts were cut short and not fully checked: ${cut.join(", ")}.`);
  else if (raw.moreToTry) out.push("There was more to try than one run allows.");
  return [...out, ...world.notes.slice(0, 5)];
}
