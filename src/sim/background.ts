// Playing takes seconds, and nobody should wait for that after every edit. So the hooks start a
// run in a process of its own, look at the result when it is there, and only wait for it before
// Claude finishes. Everything here is about who runs, for which code, and what is still owed.
import { promises as fs } from "node:fs";
import { spawn } from "node:child_process";
import * as path from "node:path";
import { isInside, readFileNoFollow, readJson, writeJsonAtomic, writeTextAtomic } from "../util/fsSafe.js";
import { alive, codeOf, rehearse } from "./index.js";
import { readWorld, type World } from "./place.js";

/** A run ends by itself long before this. An older mark belongs to a process that died. */
const DEAD = 90_000;
/** Nobody waits for a run in the background, so it may take longer than one that is waited for. */
const SECONDS = 25;
const NAME = /^(?:after|before-[a-f0-9]{12,16})$/;
export interface Job { kind: "before" | "after"; root: string; session: string; code: string; world: World }
/** Edits whose result nobody has seen yet, and what is to be said about earlier ones. */
export interface Owed { files: string[]; open: boolean; text?: string; told?: boolean }

async function home(root: string, own: string, create: boolean): Promise<string | null> {
  const dir = path.join(root, own, "background");
  if (create) await fs.mkdir(dir, { mode: 0o700 }).catch((e) => { if (e.code !== "EEXIST") throw e; });
  const st = await fs.lstat(dir).catch(() => null);
  if (!st) return null;
  if (!st.isDirectory() || st.isSymbolicLink() || !isInside(await fs.realpath(root), await fs.realpath(dir))) throw new Error("Use real folders for local state.");
  return dir;
}
/** The code that somebody plays right now under this name. */
async function playing(root: string, own: string, name: string): Promise<string | null> {
  const dir = await home(root, own, false);
  if (!dir || !NAME.test(name)) return null;
  const file = path.join(dir, name), st = await fs.lstat(file).catch(() => null);
  if (!st?.isFile() || Date.now() - st.mtimeMs > DEAD) return null;
  const [code, pid] = await readFileNoFollow(file, 100).then((b) => b.toString("utf8").split(" "), () => []);
  return code && alive(Number(pid)) ? code : null;
}
async function mark(root: string, own: string, name: string, code: string, pid: number) {
  const dir = await home(root, own, true);
  for (const f of await fs.readdir(dir!)) {
    const st = await fs.lstat(path.join(dir!, f)).catch(() => null);
    if (st?.isFile() && Date.now() - st.mtimeMs > 7 * 86_400_000) await fs.unlink(path.join(dir!, f)).catch(() => {});
  }
  await writeTextAtomic(path.join(dir!, name), `${code} ${pid}`);
}
async function done(root: string, own: string, name: string, code: string) {
  if (await playing(root, own, name) === code) await fs.unlink(path.join(root, own, "background", name)).catch(() => {});
}

export async function owed(root: string, own: string, session: string): Promise<Owed> {
  const dir = await home(root, own, false).catch(() => null);
  const o = dir && await readJson<Owed>(path.join(dir, `owed-${session}.json`), 100_000).catch(() => null);
  return o && Array.isArray(o.files) && o.files.length <= 50 && o.files.every((f) => typeof f === "string") && typeof o.open === "boolean" && (o.text === undefined || typeof o.text === "string" && o.text.length < 4000)
    ? o : { files: [], open: false };
}
export async function owe(root: string, own: string, session: string, o: Owed) {
  await writeJsonAtomic(path.join((await home(root, own, true))!, `owed-${session}.json`), { ...o, files: o.files.slice(-50) }, false);
}

/** Start this plugin's own entry file once more, apart from the hook. The game goes in through stdin. */
async function start(entry: string, own: string, job: Job) {
  const child = spawn(process.execPath, [entry, "--background"], { detached: true, windowsHide: true, stdio: ["pipe", "ignore", "ignore"], cwd: job.root });
  await new Promise<void>((resolve, reject) => { child.once("spawn", resolve); child.once("error", reject); });
  // It reads its work only after this, so it can't be done before anybody knows that it began.
  await mark(job.root, own, job.kind === "after" ? "after" : `before-${job.session}`, job.code, child.pid!);
  await new Promise<void>((resolve, reject) => {
    child.once("error", reject);
    child.stdin.once("error", reject);
    child.stdin.end(JSON.stringify({ ...job, world: { ...job.world, files: [...job.world.files] } }), () => resolve());
  });
  child.unref();
}

/**
 * Have the game played as it is now. True means that nobody has to wait: a result is there, or
 * there is nothing to play. `before` belongs to one session, `after` to the newest code.
 */
export async function request(entry: string, root: string, own: string, other: string, kind: Job["kind"], session: string): Promise<boolean> {
  const world = await readWorld(root).catch(() => null);
  if (!world?.scripts) return true;
  const code = codeOf(world), name = kind === "after" ? kind : `before-${session}`;
  if (await rehearse(root, own, other, { world, saved: true })) return true;
  // The partner plays the same code already, and its result serves both.
  if (kind === "after" && (await playing(root, own, name) === code || await playing(root, other, name).catch(() => null) === code)) return false;
  await start(entry, own, { kind, root, session, code, world });
  return false;
}
/** Wait until the runs this session needs have ended. False when time is up first. */
export async function settled(root: string, own: string, other: string, session: string, wait: number): Promise<boolean> {
  const until = Date.now() + wait;
  const code = await readWorld(root).then(codeOf, () => "");
  for (;;) {
    const busy = await playing(root, own, `before-${session}`) !== null || !!code && (await playing(root, own, "after") === code || await playing(root, other, "after").catch(() => null) === code);
    if (!busy) return true;
    if (Date.now() >= until) return false;
    await new Promise((r) => setTimeout(r, Math.min(100, Math.max(1, until - Date.now()))));
  }
}

/** The other side of `request`: play what came in, and stop early when newer code is waiting. */
export async function work(input: string, own: string, other: string, before: (job: Job, signal: AbortSignal) => Promise<void>) {
  const raw = JSON.parse(input) as Omit<Job, "world"> & { world: Omit<World, "files"> & { files: [string, string][] } };
  const job: Job = { ...raw, world: { ...raw.world, files: new Map(raw.world.files) } };
  const name = job.kind === "after" ? "after" : `before-${job.session}`, stop = new AbortController();
  const watch = setInterval(() => void playing(job.root, own, name).then((code) => { if (code !== job.code) stop.abort(new Error("Newer code is waiting.")); }, () => {}), 400);
  try {
    if (job.kind === "before") await before(job, stop.signal);
    else await rehearse(job.root, own, other, { world: job.world, seconds: SECONDS, signal: stop.signal });
  } finally {
    clearInterval(watch);
    await done(job.root, own, name, job.code);
  }
}
