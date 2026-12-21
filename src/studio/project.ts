// The Studio side of one PlayerMind project. Keeps script text in this process only
// and remembers which source and window the current session uses.
import * as path from "node:path";
import { classify } from "../scan/scanner.js";
import { sha256 } from "../util/hash.js";
import { readTextInside } from "../util/fsSafe.js";
import { ALWAYS_SKIP_DIRS } from "../util/redact.js";
import { IgnoreMatcher } from "../util/ignore.js";
import { ENGINE_VERSION } from "../version.js";
import { launcher, StudioError } from "./client.js";
import { chooseStudio, localScript, matchProject, rojoIdentity, type Choice, type LocalProject, type Match } from "./detect.js";
import { Studio, type ScriptList, type StudioScript } from "./session.js";
import type { AnalysisCache, SourceFile } from "../analyze/project.js";
import type { PlayerMindConfig } from "../workspace.js";
import type { ProjectIndex, StudioLink } from "../types.js";

export type Source = "auto" | "folder" | "studio";
interface Session {
  source?: Source;
  /** window chosen in this session, by ID */
  studio?: string;
  code?: { choice: Choice; list: ScriptList; at: number };
  failure?: { error: StudioError; at: number };
  cache: AnalysisCache;
}
const sessions = new Map<string, Session>();
export function session(root: string): Session {
  const key = path.resolve(root);
  let s = sessions.get(key);
  if (!s) sessions.set(key, (s = { cache: new Map() }));
  return s;
}
export function resetSessions() { sessions.clear(); }

export const studioAvailable = () => process.env.PLAYERMIND_STUDIO !== "off" && launcher() !== null;

/** Open the connection, do one piece of work and close it. */
export async function withStudio<T>(work: (studio: Studio) => Promise<T>, signal?: AbortSignal): Promise<T> {
  if (process.env.PLAYERMIND_STUDIO === "off") throw new StudioError("Studio access is off. Unset PLAYERMIND_STUDIO to use it.");
  const studio = await Studio.open("playermind", ENGINE_VERSION, signal);
  try { return await work(studio); } finally { await studio.close(); }
}

/** Names, place IDs and checksums of the local scripts, for telling open places apart. */
export async function localProject(root: string, index: ProjectIndex | null): Promise<LocalProject> {
  const scripts: LocalProject["scripts"] = [];
  const projects: string[] = [];
  for (const f of index?.studio ? [] : index?.files ?? []) {
    if (f.kind === "rojo-project") projects.push(await readTextInside(root, f.path, 1_000_000).catch(() => ""));
    else if ((f.kind === "luau" || f.kind === "test") && f.instancePath) {
      const text = await readTextInside(root, f.path, 1_000_000).catch(() => null);
      if (text !== null) scripts.push(localScript(f.instancePath, f.path, text));
    }
  }
  return { folder: path.basename(path.resolve(root)), ...rojoIdentity(projects), scripts };
}

export async function choose(studio: Studio, root: string, index: ProjectIndex | null, wanted?: string): Promise<{ choice: Choice; local: LocalProject; lists: Map<string, ScriptList> }> {
  const s = session(root);
  const local = await localProject(root, index);
  const lists = new Map<string, ScriptList>();
  const open = await studio.instances((list) => wanted === undefined && list.some((x) => x.id === s.studio));
  // A remembered window can get a new ID or close, so check that it is still there.
  const kept = wanted ?? (s.studio && open.some((x) => x.id === s.studio) ? s.studio : undefined);
  const choice = await chooseStudio(open, local, async (id) => {
    const list = await studio.list(id);
    lists.set(id, list);
    return list;
  }, kept);
  if (kept !== undefined && wanted === undefined) choice.reason = "used earlier in this session";
  s.studio = choice.studio.id;
  return { choice, local, lists };
}

/** Compare the analysed code with the code in the open place. */
export function linkOf(choice: Choice, index: ProjectIndex | null, local: LocalProject, list: ScriptList): { link: StudioLink; match: Match | null } {
  const fromStudio = index?.studio;
  const match = fromStudio ? null : matchProject(local, list);
  const { name, placeId } = choice.studio;
  // A place that holds none of the folder's scripts is another game or was never synced.
  const unrelated = !!match && !match.compared && local.scripts.length > 0;
  return { match, link: {
    name, ...(placeId ? { placeId } : {}), codeRevision: list.revision, checkedAt: new Date().toISOString(),
    different: fromStudio ? (fromStudio.codeRevision === list.revision ? [] : ["scripts edited in Studio since the analysis"]) : unrelated ? ["none of the folder's scripts exist in this place"] : match!.different.slice(0, 200),
    compared: fromStudio ? list.scripts.length : match!.compared,
  } };
}

export interface StudioSources {
  files: SourceFile[];
  excluded: { path: string; reason: string }[];
  bytes: number;
  reused: number;
  cache: AnalysisCache;
  info: NonNullable<ProjectIndex["studio"]>;
}

/** Scripts of the open place as analyser input, or null when this project reads its folder. */
export async function studioSources(root: string, config: PlayerMindConfig, hasLocalScripts: boolean, previous: () => Promise<ProjectIndex | null>): Promise<StudioSources | null> {
  const s = session(root);
  const source = s.source ?? config.source ?? "auto";
  if (source === "folder" || (source === "auto" && (hasLocalScripts || !studioAvailable()))) {
    if (source === "auto" && !hasLocalScripts && (await previous())?.studio) throw new StudioError("The saved analysis came from Roblox Studio, which is not available here. The earlier results were kept.");
    return null;
  }
  // One tool call can analyse several times. Reuse a read from the last few seconds.
  if (!s.code || Date.now() - s.code.at > 5000) {
    if (s.failure && Date.now() - s.failure.at < 15_000) throw s.failure.error;
    try {
      const { choice, list } = await withStudio(async (studio) => {
        const { choice } = await choose(studio, root, null);
        return { choice, list: await studio.read(choice.studio.id, s.code?.list.scripts) };
      });
      s.code = { choice, list, at: Date.now() };
      delete s.failure;
    } catch (e) {
      if (!(e instanceof StudioError)) throw e;
      // An empty folder can still be initialised while Studio is closed.
      if (source === "auto" && !(await previous())?.studio) return null;
      s.failure = { error: e, at: Date.now() };
      throw e;
    }
  }
  return toSources(s.code.choice, s.code.list, config, s.cache);
}

function toSources(choice: Choice, list: ScriptList, config: PlayerMindConfig, cache: AnalysisCache): StudioSources {
  const files: SourceFile[] = [];
  const excluded: StudioSources["excluded"] = [];
  const denied = new IgnoreMatcher().addPatterns(config.exclude);
  let bytes = 0;
  for (const s of list.scripts) {
    if (s.names.some((n) => ALWAYS_SKIP_DIRS.has(n))) excluded.push({ path: s.path, reason: "package folder (skipped)" });
    else if (denied.ignores(s.path, false)) excluded.push({ path: s.path, reason: "excluded by PlayerMind config" });
    else if (s.size < 0) excluded.push({ path: s.path, reason: "unreadable in Studio" });
    else if (s.text === undefined || s.size > config.maxFileBytes) excluded.push({ path: s.path, reason: `larger than ${config.maxFileBytes} bytes` });
    else {
      bytes += s.size;
      files.push({ path: s.path, kind: classify(s.path) ?? "luau", sha256: sha256(s.text), size: s.size, text: s.text, instance: { path: s.instancePath, type: s.side as StudioScript["side"] } });
    }
  }
  return { files, excluded, bytes, reused: 0, cache,
    info: { name: choice.studio.name, ...(choice.studio.placeId ? { placeId: choice.studio.placeId } : {}), codeRevision: list.revision } };
}
