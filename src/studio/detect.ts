// Decide which open Studio window holds the current project. Shared by playermind and rocore.
import { StudioError } from "./client.js";
import { sameStamp, splitName, stampOf, type ScriptList, type Stamp, type StudioInstance } from "./session.js";

/** What the local folder says about its place. Texts are reduced to checksums. */
export interface LocalProject {
  folder: string;
  names: string[];
  placeIds: number[];
  scripts: { instancePath: string; file: string; stamp: Stamp }[];
}
export interface Match { compared: number; same: number; different: string[]; onlyLocal: number; onlyStudio: number }
export interface Choice { studio: StudioInstance; reason: string; open: number }

export const localScript = (instancePath: string, file: string, text: string) => ({ instancePath, file, stamp: stampOf(text.replace(/\r\n?/g, "\n")) });

/** Place ids and names from Rojo project files. */
export function rojoIdentity(texts: string[]): { names: string[]; placeIds: number[] } {
  const names = new Set<string>(), placeIds = new Set<number>();
  for (const text of texts) {
    try {
      const o = JSON.parse(text) as Record<string, unknown>;
      if (typeof o.name === "string") names.add(o.name);
      for (const id of [o.placeId, ...(Array.isArray(o.servePlaceIds) ? o.servePlaceIds : [])]) if (Number.isSafeInteger(id) && (id as number) > 0) placeIds.add(id as number);
    } catch { /* the scan reports invalid project files */ }
  }
  return { names: [...names], placeIds: [...placeIds] };
}

export function matchProject(local: LocalProject, studio: ScriptList): Match {
  const remote = new Map<string, Stamp[]>();
  for (const s of studio.scripts) if (s.size >= 0) remote.set(s.instancePath, [...(remote.get(s.instancePath) ?? []), s]);
  const m: Match = { compared: 0, same: 0, different: [], onlyLocal: 0, onlyStudio: 0 };
  const seen = new Set<string>();
  for (const s of local.scripts) {
    const found = remote.get(s.instancePath);
    if (!found) { m.onlyLocal++; continue; }
    seen.add(s.instancePath);
    m.compared++;
    if (found.some((f) => sameStamp(f, s.stamp))) m.same++;
    else m.different.push(s.file);
  }
  m.onlyStudio = studio.scripts.filter((s) => !seen.has(s.instancePath)).length;
  return m;
}

const plain = (s: string) => s.toLowerCase().replace(/\.(rbxlx?|project|json)$/g, "").replace(/[^\p{L}\p{N}]+/gu, "");
const describe = (s: StudioInstance) => `${s.name}${s.placeId ? ` (place ${s.placeId})` : ""} · ${s.id}`;

/** Pick a window only when the evidence points to a single one. */
export async function chooseStudio(list: StudioInstance[], local: LocalProject, load: (id: string) => Promise<ScriptList>, wanted?: string): Promise<Choice> {
  const open = list.length;
  if (wanted !== undefined) {
    const asked = splitName(wanted);
    const key = wanted.trim().toLowerCase();
    const found = list.filter((s) => s.id.toLowerCase() === key || String(s.placeId ?? "") === key || (asked.placeId !== undefined && s.placeId === asked.placeId));
    const named = found.length ? found : list.filter((s) => s.name.toLowerCase() === asked.name.toLowerCase() || (plain(key) !== "" && plain(s.name) === plain(asked.name)));
    if (named.length === 1) return { studio: named[0]!, reason: "you selected it", open };
    throw new StudioError(`${named.length ? "Several open places match" : "No open place matches"} that selection. Open now:\n${list.map((s) => "- " + describe(s)).join("\n")}`);
  }
  if (open === 1) return { studio: list[0]!, reason: "only open place", open };
  const single = (test: (s: StudioInstance) => boolean, reason: string): Choice | null => {
    const hits = list.filter(test);
    return hits.length === 1 ? { studio: hits[0]!, reason, open } : null;
  };
  const byPlace = single((s) => s.placeId !== undefined && local.placeIds.includes(s.placeId), "same place ID as the Rojo project");
  if (byPlace) return byPlace;
  if (local.scripts.length) {
    const scores = [];
    for (const studio of list.slice(0, 6)) {
      const code = await load(studio.id).catch((e) => { if (e instanceof StudioError) return null; throw e; });
      const m = code && matchProject(local, code);
      scores.push({ studio, same: m?.same ?? 0, compared: m?.compared ?? 0 });
    }
    scores.sort((x, y) => y.same - x.same || y.compared - x.compared);
    const [first, second] = scores;
    if (first && first.same > 0 && first.same > (second?.same ?? 0)) return { studio: first.studio, reason: `${first.same} of ${local.scripts.length} local scripts are identical there`, open };
  }
  const names = new Set([...local.names, local.folder].map(plain).filter((n) => n.length > 1));
  const byName = single((s) => names.has(plain(s.name)), "same name as the project");
  if (byName) return byName;
  const focused = single((s) => s.active === true, "Studio reports it as the active window");
  if (focused) return focused;
  throw new StudioError(`${open} places are open and none clearly matches this project. Pass studio with a name or ID:\n${list.map((s) => "- " + describe(s)).join("\n")}`);
}
