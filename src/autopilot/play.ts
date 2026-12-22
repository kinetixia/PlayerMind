// The rehearsal around edits. Before the first edit of a session the game is played once, after
// every edit again. Only what an edit brought in is told, as fixed words and numbers.
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { LABELS, rehearsal } from "../rehearse.js";
import type { Known, Rehearsal } from "../sim/index.js";
import type { Problem } from "../sim/judge.js";
import type { ProjectIndex } from "../types.js";
import { readJson, writeJsonAtomic } from "../util/fsSafe.js";
import { sha256, shortId } from "../util/hash.js";
import type { Workspace } from "../workspace.js";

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
}
/** Sessions run side by side in one project, so each keeps its own file. */
const FILE = /^watch(?:-[a-f0-9]{12})?\.json$/;
const nameOf = (id: string) => `watch-${id}.json`;
const keys = (v: unknown): v is string[] => Array.isArray(v) && v.length <= 2000 && v.every((k) => typeof k === "string" && k.length <= 80);
const load = (ws: Workspace, session: string) => loadId(ws, idOf(session));
async function loadId(ws: Workspace, id: string): Promise<Watch | null> {
  const w = await readJson<Watch>(ws.p(nameOf(id)), 2_000_000).catch(() => null);
  return w && w.version === 1 && w.session === id && keys(w.base) && keys(w.open) && typeof w.asked === "boolean" && Number.isSafeInteger(w.healed) && (w.serious === undefined || keys(w.serious)) ? w : null;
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
  const r = await rehearsal(ws, null, { seconds: 15, signal: AbortSignal.timeout(28_000) });
  if (r) await save(ws, fresh(session, r.problems.map((p) => p.key)));
}

const stops = (p: Problem) => (p.certainty === "sure" || p.kind === "error" && p.certainty === "likely") && (p.severity === "critical" || p.severity === "high");
/** A phase that was cut off can't show that its problems are gone. */
const whole = (r: Rehearsal) => !r.raw.timeout && !r.raw.broken;

export async function afterPlay(ws: Workspace, session: string, file: string): Promise<string | undefined> {
  if (!await on(ws)) return;
  const index = await readJson<ProjectIndex>(ws.p("index.json")).catch(() => null);
  if (index?.studio) return;
  let w = await load(ws, session), r: Rehearsal | null;
  try { r = await rehearsal(ws, index, { seconds: 15, signal: AbortSignal.timeout(28_000) }); }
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
    const known: Pick<Known, "key">[] = r.before ?? r.problems.filter((p) => !p.trace.some((t) => t.file === file));
    w = fresh(session, known.map((k) => k.key));
  }
  const base = new Set(w.base), before = new Set(w.open);
  // RoCore counts leaks around the same edit and says it better.
  const counted = (name: string, age: number) => fs.lstat(path.join(ws.root, ".rocore", "guard", name)).then((st) => st.isFile() && Date.now() - st.mtimeMs < age, () => false);
  // RoCore names the file after the session since 0.9.1.
  const partner = await counted(`work-${sha256(session).slice(0, 16)}.json`, Infinity) || await counted("work.json", 86_400_000);
  // Another session works in the same folder. Its half-done script is not this session's to repair.
  const others = await theirs(ws, session);
  const mine = r.problems.filter((p) => worth(p) && !base.has(p.key) && !(others.has(p.key) && !before.has(p.key) && !p.trace.some((t) => t.file === file)) && !(partner && p.kind === "leak"));
  const news = mine.filter((p) => !before.has(p.key)), now = new Set(r.problems.map((p) => p.key));
  // A script that stops early hides what comes after it.
  const kept = !whole(r) || mine.some((p) => p.kind === "error" || p.kind === "syntax");
  const fixed = !kept ? w.open.filter((k) => !now.has(k)).length : 0;
  const healed = whole(r) && !mine.length ? w.base.filter((k) => !now.has(k)).length : w.healed, gone = fixed + Math.max(0, healed - w.healed);
  const open = [...mine.map((p) => p.key), ...(kept ? w.open.filter((k) => !now.has(k)) : [])];
  const serious = [...mine.filter(stops).map((p) => p.key), ...(kept ? (w.serious ?? []).filter((k) => !now.has(k)) : [])];
  await save(ws, { ...w, open: open.slice(0, 2000), serious: serious.slice(0, 2000), healed, unplayed: false, asked: w.asked && !news.length });
  if (news.length) {
    const lines = news.slice(0, 5).map((p) => {
      const at = p.trace.find((t) => t.file === file);
      return `${p.certainty === "sure" ? "certain" : "likely"} ${p.severity} ${LABELS[p.kind]}${at ? `, line ${at.line} of the edited file` : ", in another file"}`;
    });
    return `The game was played after this edit, without Studio. New since the start of this session: ${lines.join("; ")}${news.length > 5 ? `; ${news.length - 5} more` : ""}. playermind_rehearse shows what happened and how to fix it.`;
  }
  if (gone) return `The game was played after this edit, without Studio. ${gone} earlier problem${gone === 1 ? " is" : "s are"} gone${open.length ? `, ${open.length} from these edits still there` : ""}.`;
  return undefined;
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
