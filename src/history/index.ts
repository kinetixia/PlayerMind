import { matchFindings } from "../compare/findings.js";
// Scan history: a small snapshot of every analysis whose result changed, kept in
// .playermind/history/ so two scans can be compared later (new, fixed and returning
// findings, and how the project's files changed in between).
//
// What a snapshot holds: finding ids with rule, severity, certainty, title and location;
// a short hash per source file; counts. No source text, no evidence strings, no config
// values, so nothing in it can carry a secret that the findings file didn't already avoid.

import { promises as fs } from "node:fs";
import * as path from "node:path";
import type { Workspace } from "../workspace.js";
import type { Finding, ProjectIndex } from "../types.js";
import { readJson, writeJsonAtomic } from "../util/fsSafe.js";
import { randomBytes } from "node:crypto";
import { sha256 } from "../util/hash.js";
import { certaintyOf, type Certainty } from "../report/verdict.js";
import { ENGINE_VERSION } from "../version.js";

export const HISTORY_FORMAT = 1;
/** snapshots kept; the oldest are deleted past this */
export const HISTORY_LIMIT = 50;

export interface SnapshotFinding {
  id: string;
  rule: string;
  severity: Finding["severity"];
  certainty: Certainty;
  title: string;
  at: string; // file:line
}

export interface ScanSnapshot {
  format: typeof HISTORY_FORMAT;
  id: string;
  at: string;
  engineVersion: string;
  revision?: string;
  gameType: string;
  counts: { files: number; luau: number; mechanics: number; remotes: number; unknowns: number };
  /** project-relative path -> first 12 hex of the file's sha256 (source files only) */
  files: Record<string, string>;
  findings: SnapshotFinding[];
  /** hash of everything above that matters, to skip storing identical scans */
  fingerprint: string;
}

export interface ScanDiff {
  from: { id: string; at: string; revision?: string };
  to: { id: string; at: string; revision?: string };
  introduced: SnapshotFinding[];
  fixed: SnapshotFinding[];
  /** introduced findings that an earlier scan had and a later one no longer had: a fix that was undone */
  returned: SnapshotFinding[];
  persisting: number;
  files: { added: string[]; removed: string[]; changed: string[] };
  gameType?: { from: string; to: string };
  counts: { from: ScanSnapshot["counts"]; to: ScanSnapshot["counts"] };
  /** the analyser changed between the two scans, so some differences come from playermind, not the game */
  engineChanged?: { from: string; to: string };
}

const dir = (ws: Workspace) => ws.p("history");
const SNAP = /^scan-(\d{8}T\d{9}Z)-[0-9a-f]{6}\.json$/;

/** scan-20261218T084323123Z-ab12cd: sortable by name, unique even for two scans in the same millisecond */
function snapshotId(at: Date): string {
  return `scan-${at.toISOString().replace(/[-:.]/g, "")}-${randomBytes(3).toString("hex")}`;
}

function idTime(name: string): number {
  const m = SNAP.exec(name);
  if (!m) return 0;
  const t = m[1]!;
  return Date.parse(`${t.slice(0, 4)}-${t.slice(4, 6)}-${t.slice(6, 8)}T${t.slice(9, 11)}:${t.slice(11, 13)}:${t.slice(13, 15)}.${t.slice(15, 18)}Z`);
}

export function snapshotOf(index: ProjectIndex, findings: Finding[], now = new Date()): ScanSnapshot {
  const files: Record<string, string> = {};
  for (const f of index.files) if (f.kind === "luau" || f.kind === "roblox-xml" || f.kind === "rojo-project" || f.kind === "test") files[f.path] = f.sha256.slice(0, 12);
  const list: SnapshotFinding[] = findings
    .map((f) => {
      const s = f.provenance.sources[0];
      return { id: f.id, rule: f.rule, severity: f.severity, certainty: certaintyOf(f), title: f.title.slice(0, 200), at: s ? `${s.file}:${s.lineStart}` : "" };
    })
    .sort((a, b) => a.id.localeCompare(b.id));
  const counts = {
    files: index.files.length,
    luau: index.stats.luauFiles,
    mechanics: index.mechanics.length,
    remotes: index.mechanics.filter((m) => m.kind === "remote").length,
    unknowns: index.unknowns.length,
  };
  const fingerprint = sha256(JSON.stringify([ENGINE_VERSION, index.gameType.type, index.inputHash, counts, files, list.map((f) => [f.id, f.severity, f.certainty])])).slice(0, 16);
  const snap: ScanSnapshot = { format: HISTORY_FORMAT, id: snapshotId(now), at: now.toISOString(), engineVersion: ENGINE_VERSION, gameType: index.gameType.type, counts, files, findings: list, fingerprint };
  if (index.revision) snap.revision = index.revision;
  return snap;
}

async function names(ws: Workspace): Promise<string[]> {
  try {
    return (await fs.readdir(dir(ws))).filter((n) => SNAP.test(n)).sort();
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw e;
  }
}

function valid(x: unknown): x is ScanSnapshot {
  const s = x as ScanSnapshot;
  return !!s && s.format === HISTORY_FORMAT && typeof s.id === "string" && typeof s.at === "string" && !!s.counts && typeof s.counts === "object"
    && Array.isArray(s.findings) && s.findings.every((f) => typeof f?.id === "string" && typeof f.severity === "string" && typeof f.title === "string")
    && !!s.files && typeof s.files === "object" && !Array.isArray(s.files);
}

/** All readable snapshots, oldest first. Files in another format or damaged ones are skipped, not fatal. */
export async function listSnapshots(ws: Workspace): Promise<ScanSnapshot[]> {
  const out: ScanSnapshot[] = [];
  for (const n of await names(ws)) {
    const s = await readJson<unknown>(path.join(dir(ws), n), 20_000_000).catch(() => null);
    if (valid(s)) out.push(s);
  }
  return out;
}

/** Store a snapshot unless it is identical to the last one. Returns the stored snapshot, or null when nothing changed. */
export async function recordScan(ws: Workspace, index: ProjectIndex, findings: Finding[], now = new Date()): Promise<ScanSnapshot | null> {
  const snap = snapshotOf(index, findings, now);
  const all = await names(ws);
  const last = all.length ? await readJson<unknown>(path.join(dir(ws), all[all.length - 1]!), 20_000_000).catch(() => null) : null;
  if (valid(last) && last.fingerprint === snap.fingerprint) return null;
  // the id comes from the clock: keep names in scan order even if the clock went back
  const lastAt = all.length ? idTime(all[all.length - 1]!) : 0;
  if (now.getTime() <= lastAt) {
    const at = new Date(lastAt + 1);
    snap.id = snapshotId(at);
    snap.at = at.toISOString();
  }
  const name = `${snap.id}.json`;
  await writeJsonAtomic(path.join(dir(ws), name), snap);
  const keep = [...all, name].sort();
  for (const old of keep.slice(0, Math.max(0, keep.length - HISTORY_LIMIT))) await fs.rm(path.join(dir(ws), old), { force: true });
  return snap;
}

export function diffSnapshots(a: ScanSnapshot, b: ScanSnapshot, earlier: ScanSnapshot[] = []): ScanDiff {
  const { introduced, gone: fixed, persisting } = matchFindings(a.findings, b.findings);
  const returned: SnapshotFinding[] = [];
  let pending = introduced;
  for (let i = earlier.length - 1; i >= 0 && pending.length; i--) {
    const result = matchFindings(earlier[i]!.findings, pending);
    returned.push(...result.persisting);
    pending = result.introduced;
  }
  const added = Object.keys(b.files).filter((p) => !(p in a.files)).sort();
  const removed = Object.keys(a.files).filter((p) => !(p in b.files)).sort();
  const changed = Object.keys(b.files).filter((p) => p in a.files && a.files[p] !== b.files[p]).sort();
  const d: ScanDiff = {
    from: { id: a.id, at: a.at, ...(a.revision ? { revision: a.revision } : {}) },
    to: { id: b.id, at: b.at, ...(b.revision ? { revision: b.revision } : {}) },
    introduced,
    fixed,
    returned,
    persisting: persisting.length,
    files: { added, removed, changed },
    counts: { from: a.counts, to: b.counts },
  };
  if (a.gameType !== b.gameType) d.gameType = { from: a.gameType, to: b.gameType };
  if (a.engineVersion !== b.engineVersion) d.engineChanged = { from: a.engineVersion, to: b.engineVersion };
  return d;
}

/** Diff between two stored scans, by id or position (-1 = latest, -2 = the one before). */
export async function diffStored(ws: Workspace, from?: string, to?: string): Promise<ScanDiff | null> {
  const all = await listSnapshots(ws);
  if (all.length < 2 && !(from && to)) return null;
  const pick = (ref: string | undefined, dflt: number): number => {
    if (ref === undefined) return all.length + dflt;
    if (/^-?\d+$/.test(ref)) {
      const n = Number(ref);
      return n < 0 ? all.length + n : n - 1;
    }
    return all.findIndex((s) => s.id === ref);
  };
  const i = pick(from, -2);
  const j = pick(to, -1);
  if (i < 0 || j < 0 || i >= all.length || j >= all.length) throw new HistoryError(`unknown scan: ${i < 0 || i >= all.length ? from : to}. Use playermind_history without arguments to list scans.`);
  if (i >= j) throw new HistoryError("Choose a starting scan earlier than the ending scan.");
  return diffSnapshots(all[i]!, all[j]!, all.slice(0, Math.min(i, j)));
}

export class HistoryError extends Error {}

/** Delete every stored snapshot. Only touches files playermind named. */
export async function clearHistory(ws: Workspace): Promise<number> {
  const all = await names(ws);
  for (const n of all) await fs.rm(path.join(dir(ws), n), { force: true });
  return all.length;
}

export function diffMarkdown(d: ScanDiff): string {
  const L: string[] = [];
  const label = (x: ScanDiff["from"]) => `${x.at.slice(0, 16).replace("T", " ")} UTC${x.revision ? ` (${x.revision})` : ""}`;
  L.push(`# Changes between scans`);
  L.push(`From ${label(d.from)} to ${label(d.to)}.`);
  if (d.engineChanged) L.push(`playermind itself changed in between (${d.engineChanged.from} -> ${d.engineChanged.to}), so some differences come from new or tuned rules, not from the game.`);
  L.push("");
  L.push(`Findings: ${d.introduced.length} new (${d.returned.length} of them came back after being fixed), ${d.fixed.length} gone, ${d.persisting} unchanged.`);
  L.push(`Files: ${d.files.added.length} added, ${d.files.removed.length} removed, ${d.files.changed.length} changed. Mechanics ${d.counts.from.mechanics} -> ${d.counts.to.mechanics}, remotes ${d.counts.from.remotes} -> ${d.counts.to.remotes}.`);
  if (d.gameType) L.push(`Game type read as ${d.gameType.from} before, ${d.gameType.to} now.`);
  const line = (f: SnapshotFinding) => `- [${f.severity.toUpperCase()}] [${f.certainty}] ${f.title} (${f.at}) \`${f.rule}\``;
  if (d.returned.length) L.push("", "## Came back (fixed earlier, present again)", ...d.returned.map(line));
  const fresh = d.introduced.filter((f) => !d.returned.includes(f));
  if (fresh.length) L.push("", "## New", ...fresh.slice(0, 30).map(line), ...(fresh.length > 30 ? [`- ... ${fresh.length - 30} more`] : []));
  if (d.fixed.length) L.push("", "## Gone", ...d.fixed.slice(0, 30).map(line), ...(d.fixed.length > 30 ? [`- ... ${d.fixed.length - 30} more`] : []));
  L.push("", "A finding that is gone was not necessarily fixed: the code may have moved (findings are tied to rule and location) or a rule may have changed. Rerun /playermind:verify to check.");
  return L.join("\n");
}
