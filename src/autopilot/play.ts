// The rehearsal around edits. Before the first edit of a session the game is played once, after
// every edit again. Only what an edit brought in is told, as fixed words and numbers.
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { LABELS, rehearsal, validActs } from "../rehearse.js";
import { acts, shifts } from "../sim/deeds.js";
import type { Known, Rehearsal } from "../sim/index.js";
import type { Problem } from "../sim/judge.js";
import type { ProjectIndex } from "../types.js";
import { readJson, writeJsonAtomic } from "../util/fsSafe.js";
import { sha256, shortId } from "../util/hash.js";
import type { Workspace } from "../workspace.js";
import { cutAt } from "../sim/index.js";
import { owe, owed, request, settled, type Job } from "../sim/background.js";

interface Watch {
  version: 1;
  session: string;
  /** what was already wrong before this session touched the game */
  base: string[];
  /** brought in by this session and still there */
  open: string[];
  asked: boolean;
  /** older problems that were gone after the last edit */
  healed: number;
  /** the part of `open` that is worth stopping for */
  serious?: string[];
  /** the game could not be played after the last edit, so the lists are from before it */
  unplayed?: boolean;
  /** the changed actions that Claude was told about */
  moved?: string;
  /** the last run ended before all its parts were done, and Claude was told */
  cut?: boolean;
}
const OWN = ".playermind", OTHER = ".rocore";
/** After an edit: long enough for a small game, short enough not to be in the way. */
const GLANCE = 2_000;
/** Sessions run side by side in one project, so each keeps its own file. */
const FILE = /^(?:watch(?:-[a-f0-9]{12})?|acts-[a-f0-9]{12})\.json$/;
const actsOf = (id: string) => `acts-${id}.json`;
/** What every action did before this session changed anything. */
const saveActs = async (ws: Workspace, id: string, r: Rehearsal) => { const a = acts(r.raw); if (a) await writeJsonAtomic(ws.p(actsOf(id)), a, false); };
const nameOf = (id: string) => `watch-${id}.json`;
const keys = (v: unknown): v is string[] => Array.isArray(v) && v.length <= 2000 && v.every((k) => typeof k === "string" && k.length <= 80);
const load = (ws: Workspace, session: string) => loadId(ws, idOf(session));
async function loadId(ws: Workspace, id: string): Promise<Watch | null> {
  const w = await readJson<Watch>(ws.p(nameOf(id)), 2_000_000).catch(() => null);
  return w && w.version === 1 && w.session === id && keys(w.base) && keys(w.open) && typeof w.asked === "boolean" && Number.isSafeInteger(w.healed) && (w.serious === undefined || keys(w.serious)) && (w.moved === undefined || typeof w.moved === "string") ? w : null;
}
const save = (ws: Workspace, w: Watch) => writeJsonAtomic(ws.p(nameOf(w.session)), w, false);
/** Forget sessions that ended long ago, and the shared file from before 0.20.1. */
async function prune(ws: Workspace) {
  for (const name of (await fs.readdir(ws.p())).filter((n) => FILE.test(n))) {
    const st = await fs.lstat(ws.p(name)).catch(() => null);
    if (st?.isFile() && Date.now() - st.mtimeMs > 7 * 86_400_000) await fs.unlink(ws.p(name)).catch(() => {});
  }
}
/** What the edits of other sessions broke within the last day. Those sessions were told about it. */
async function theirs(ws: Workspace, session: string): Promise<Set<string>> {
  const out = new Set<string>(), own = nameOf(idOf(session));
  for (const name of await fs.readdir(ws.p()).catch(() => [] as string[])) {
    const id = /^watch-([a-f0-9]{12})\.json$/.exec(name)?.[1];
    if (!id || name === own) continue;
    const st = await fs.lstat(ws.p(name)).catch(() => null);
    if (st && Date.now() - st.mtimeMs < 86_400_000) for (const k of (await loadId(ws, id))?.open ?? []) out.add(k);
  }
  return out;
}
const idOf = (session: string) => shortId("session", session);
const worth = (p: Pick<Problem, "certainty">) => p.certainty !== "possible";
const fresh = (session: string, base: string[]): Watch => ({ version: 1, session: idOf(session), base: base.slice(0, 2000), open: [], asked: false, healed: 0 });
const on = async (ws: Workspace) => (await ws.config()).rehearsal !== "off";

export async function beforePlay(ws: Workspace, session: string): Promise<void> {
  if (!await on(ws) || await load(ws, session)) return;
  await prune(ws).catch(() => {});
  const index = await readJson<ProjectIndex>(ws.p("index.json")).catch(() => null);
  // Scripts that live only in Studio are not what this edit changes.
  if (index?.studio) return;
  const r = await rehearsal(ws, null, { seconds: 20, signal: AbortSignal.timeout(28_000) });
  if (!r) return;
  await saveActs(ws, idOf(session), r);
  await save(ws, fresh(session, r.problems.map((p) => p.key)));
}
/** The state before the first edit, played apart from the hook. */
export async function baseline(ws: Workspace, job: Job, signal: AbortSignal) {
  const r = await rehearsal(ws, null, { world: job.world, seconds: 25, signal });
  if (!r) return;
  await saveActs(ws, job.session, r);
  await save(ws, { ...fresh("", r.problems.map((p) => p.key)), session: job.session });
}

/** Before an edit, without waiting: remember what the game is like now, or look at the last edit's result. */
export async function beforePlaySoon(ws: Workspace, session: string, entry: string): Promise<void> {
  if (!await on(ws)) return;
  const id = idOf(session), o = await owed(ws.root, OWN, id);
  if (o.open) {
    // This is the last moment at which the game still is what the edit before this one made of it.
    if (await settled(ws.root, OWN, OTHER, id, 0) && await finished(ws)) await owe(ws.root, OWN, id, { ...o, ...await tell(ws, session, o), files: [], open: false });
    return;
  }
  if (await load(ws, session)) return;
  await prune(ws).catch(() => {});
  if ((await readJson<ProjectIndex>(ws.p("index.json")).catch(() => null))?.studio) return;
  if (await request(entry, ws.root, OWN, OTHER, "before", id)) await beforePlay(ws, session);
}
const finished = (ws: Workspace) => rehearsal(ws, null, { saved: true }).then(Boolean, () => false);
const tell = async (ws: Workspace, session: string, o: { files: string[]; text?: string }, limit?: number) => {
  const text = [o.text, await afterPlay(ws, session, o.files, limit)].filter(Boolean).join("\n").slice(-3500);
  return text ? { text } : {};
};
/** After an edit: start a run, wait a moment, and say what is known by then. */
export async function afterPlaySoon(ws: Workspace, session: string, edited: string[], entry: string): Promise<{ text?: string | undefined; waiting: boolean } | undefined> {
  if (!await on(ws) || (await readJson<ProjectIndex>(ws.p("index.json")).catch(() => null))?.studio) return;
  const id = idOf(session), o = await owed(ws.root, OWN, id), files = [...new Set([...o.files, ...edited])];
  await request(entry, ws.root, OWN, OTHER, "after", id);
  if (await settled(ws.root, OWN, OTHER, id, GLANCE)) {
    const now = await tell(ws, session, { ...o, files });
    await owe(ws.root, OWN, id, { files: [], open: false, ...(o.told ? { told: true } : {}) });
    return { text: now.text, waiting: false };
  }
  await owe(ws.root, OWN, id, { files, open: true, told: true });
  return { waiting: true, text: [o.text, ...(o.told ? [] : ["The game is being played in the background with this edit. What it broke is told after a later edit, or before you finish."])].filter(Boolean).join("\n") || undefined };
}
/** Claude wants to finish, so now the last result counts. Returns what it hasn't been told and should know. */
export async function catchUp(ws: Workspace, session: string): Promise<string | undefined> {
  const id = idOf(session), o = await owed(ws.root, OWN, id), began = Date.now();
  if (!await on(ws) || !o.open && !o.text) return;
  if (o.open && !await settled(ws.root, OWN, OTHER, id, 28_000)) return "The game is still being played with the last edit, so nothing is known about its effect. Call playermind_rehearse before you report that it works.";
  const { text } = o.open ? await tell(ws, session, o, Math.max(5_000, 38_000 - (Date.now() - began))) : o;
  await owe(ws.root, OWN, id, { files: [], open: false, ...(o.told ? { told: true } : {}) });
  return text && /New since|cut short|could not be played|something else than|be reached any more/.test(text) ? text : undefined;
}

const stops = (p: Problem) => (p.certainty === "sure" || p.kind === "error" && p.certainty === "likely") && (p.severity === "critical" || p.severity === "high");
/** A phase that was cut off can't show that its problems are gone. */
const whole = (r: Rehearsal) => !cutAt(r.raw) && !r.raw.broken;

const PARTS: Record<string, string> = { start: "the start", join: "joining", play: "the first tries", measure: "the measurement", wait: "waiting", again: "playing on", second: "the second player", respawn: "dying", return: "coming back", outage: "the data store failure", early: "a purchase while loading", deeds: "trying every action from known states", away: "coming back after weeks", crowd: "several players at once", cycles: "players who come and go", attack: "the changed remote messages", comeback: "coming back once more", close: "the shutdown" };
export async function afterPlay(ws: Workspace, session: string, edited: string | string[], limit = 28_000): Promise<string | undefined> {
  const files = typeof edited === "string" ? [edited] : edited, by = (t: { file: string }) => files.includes(t.file);
  if (!await on(ws)) return;
  const index = await readJson<ProjectIndex>(ws.p("index.json")).catch(() => null);
  if (index?.studio) return;
  let w = await load(ws, session), r: Rehearsal | null;
  try { r = await rehearsal(ws, index, { seconds: 20, signal: AbortSignal.timeout(limit) }); }
  catch {
    // Nothing was seen, which is not the same as nothing being wrong.
    if (!w || w.unplayed) return;
    await save(ws, { ...w, unplayed: true });
    return `The game could not be played after this edit, so nothing is known about its effect.${w.open.length ? ` ${w.open.length} problem${w.open.length === 1 ? "" : "s"} from earlier edits still count${w.open.length === 1 ? "s" : ""} as open.` : ""} playermind_rehearse shows why.`;
  }
  if (!r) return;
  if (!w) {
    // Nobody played before this edit. The last run is the next best thing to compare with,
    // and without one, trouble in other files is taken as older than the edit.
    const known: Pick<Known, "key">[] = r.before ?? r.problems.filter((p) => !p.trace.some(by));
    w = fresh(session, known.map((k) => k.key));
  }
  const base = new Set(w.base), before = new Set(w.open);
  // rocore counts leaks around the same edit and says it better.
  const counted = (name: string, age: number) => fs.lstat(path.join(ws.root, ".rocore", "guard", name)).then((st) => st.isFile() && Date.now() - st.mtimeMs < age, () => false);
  // rocore names the file after the session since 0.9.1.
  const partner = await counted(`work-${sha256(session).slice(0, 16)}.json`, Infinity) || await counted("work.json", 86_400_000);
  // Another session works in the same folder. Its half-done script is not this session's to repair.
  const others = await theirs(ws, session);
  const mine = r.problems.filter((p) => worth(p) && !base.has(p.key) && !(others.has(p.key) && !before.has(p.key) && !p.trace.some(by)) && !(partner && p.kind === "leak"));
  const news = mine.filter((p) => !before.has(p.key)), now = new Set(r.problems.map((p) => p.key));
  // A script that stops early hides what comes after it.
  const kept = !whole(r) || mine.some((p) => p.kind === "error" || p.kind === "syntax");
  const fixed = !kept ? w.open.filter((k) => !now.has(k)).length : 0;
  const healed = whole(r) && !mine.length ? w.base.filter((k) => !now.has(k)).length : w.healed, gone = fixed + Math.max(0, healed - w.healed);
  const open = [...mine.map((p) => p.key), ...(kept ? w.open.filter((k) => !now.has(k)) : [])];
  const serious = [...mine.filter(stops).map((p) => p.key), ...(kept ? (w.serious ?? []).filter((k) => !now.has(k)) : [])];
  // What comes after the cut was not checked at all, and silence would sound like a pass.
  const part = cutAt(r.raw);
  const cut = part ? `The run was cut short during ${PARTS[part] ?? "one part"}, because the game is heavy, so not everything was checked. playermind_rehearse gives it more time.` : undefined;
  // Prices, effects and limits that are different now. Only whoever made the edit knows which of them were meant.
  const start = validActs(await readJson<unknown>(ws.p(actsOf(w.session)), 1_000_000).catch(() => null)), after = acts(r.raw);
  const list = start && after && whole(r) ? shifts(start, after) : [], moved = list.length ? sha256(JSON.stringify(list)).slice(0, 16) : "";
  const n = (what: string) => list.filter((s) => s.what === what).length;
  const told = list.length && moved !== w.moved ? ` ${[n("changed") ? `${n("changed")} action${n("changed") === 1 ? " does" : "s do"} something else than at the start of this session` : "", n("new") ? `${n("new")} ${n("new") === 1 ? "is" : "are"} new` : "", n("gone") ? `${n("gone")} can't be reached any more` : ""].filter(Boolean).join(", ")}. playermind_rehearse with show changes lists before and after. Check that each one was meant.` : "";
  const note = told + (cut && !w.cut ? ` ${cut}` : "");
  await save(ws, { ...w, cut: !!cut, moved, open: open.slice(0, 2000), serious: serious.slice(0, 2000), healed, unplayed: false, asked: w.asked && !news.length });
  if (news.length) {
    const lines = news.slice(0, 5).map((p) => {
      const at = p.trace.find(by);
      return `${p.certainty === "sure" ? "certain" : "likely"} ${p.severity} ${LABELS[p.kind]}${at ? `, line ${at.line} of ${files.length > 1 ? "an" : "the"} edited file` : ", in another file"}`;
    });
    return `The game was played after this edit, without Studio. New since the start of this session: ${lines.join("; ")}${news.length > 5 ? `; ${news.length - 5} more` : ""}. playermind_rehearse shows what happened and how to fix it.${note}`;
  }
  if (gone) return `The game was played after this edit, without Studio. ${gone} earlier problem${gone === 1 ? " is" : "s are"} gone${open.length ? `, ${open.length} from these edits still there` : ""}.${note}`;
  return note ? `The game was played after this edit, without Studio.${note}` : undefined;
}

/** What these edits broke, once. An error that wasn't there before the edits came with them, also next to stand-ins. */
export async function openProblems(ws: Workspace, session: string): Promise<string | undefined> {
  if (!await on(ws)) return;
  const w = await load(ws, session);
  if (!w || w.asked || !w.open.length) return;
  const index = await readJson<ProjectIndex>(ws.p("index.json")).catch(() => null);
  if (w.unplayed) {
    if (!w.serious?.length) return;
    await save(ws, { ...w, asked: true });
    return `These edits brought in ${w.serious.length} serious problem${w.serious.length === 1 ? "" : "s"}, and the game could not be played after the last edit, so nobody knows whether ${w.serious.length === 1 ? "it is" : "they are"} fixed. Call playermind_rehearse, fix what stops the run and look again.`;
  }
  const r = await rehearsal(ws, index, { saved: true });
  const serious = r?.problems.filter((p) => w.open.includes(p.key) && stops(p)) ?? [];
  if (!serious.length) return;
  await save(ws, { ...w, asked: true });
  return `These edits brought in ${serious.length} serious problem${serious.length === 1 ? "" : "s"} that appeared when the game's code ran (${[...new Set(serious.map((p) => LABELS[p.kind]))].join(", ")}). Call playermind_rehearse, read the code it points to and fix what belongs to this task. If a point is intended or wrong, tell the creator why.`;
}
