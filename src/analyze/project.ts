// Project-level analysis: combines per-file results, resolves requires
// through the Rojo tree, builds the economy model and guesses game type.

import { analyzeLuauFile, FileAnalysis, EconomyCandidate } from "./fileAnalysis.js";
import { parseRojoProject, instancePathFor, scriptTypeOf, DEFAULT_TEMPLATE_MAPPINGS, RojoMapping } from "../scan/rojo.js";
import { sha256 } from "../util/hash.js";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { EconomyModel, FileRecord, GameType, GameTypeGuess, Mechanic, ProjectIndex, RequireEdge, Confidence } from "../types.js";
import { ENGINE_VERSION } from "../version.js";

export interface SourceFile {
  path: string;
  kind: FileRecord["kind"];
  sha256: string;
  size: number;
  text?: string;
}

export type AnalysisCache = Map<string, FileAnalysis>;

export interface ProjectAnalysis {
  index: ProjectIndex;
  analyses: FileAnalysis[];
  mappings: RojoMapping[];
  mappingSource: "rojo" | "default-template-guess" | "none";
}

let analyzerFingerprint: string | null = null;
/** Hash of the analyser's own code, so an updated plugin never reuses stale per-file results. */
function analyzerVersion(): string {
  if (analyzerFingerprint) return analyzerFingerprint;
  try {
    const parts = ["./fileAnalysis.js", "../luau/lexer.js", "../luau/table.js"].map((rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url))));
    analyzerFingerprint = sha256(Buffer.concat(parts)).slice(0, 16);
  } catch {
    analyzerFingerprint = ENGINE_VERSION;
  }
  return analyzerFingerprint;
}

function cacheKey(f: SourceFile, instancePath: string | undefined, scriptType: string): string {
  return sha256([ENGINE_VERSION, analyzerVersion(), f.path, f.sha256, instancePath ?? "", scriptType].join("|"));
}

export async function analyzeProject(
  root: string,
  files: SourceFile[],
  opts: {
    cache?: AnalysisCache;
    excluded?: { path: string; reason: string }[];
    revision?: string;
    reused?: number;
    bytesRead?: number;
    /** loads text for files the scanner reused but the cache no longer holds */
    loadText?: (path: string) => Promise<string>;
  } = {},
): Promise<ProjectAnalysis> {
  const unknowns: string[] = [];
  // Rojo mappings
  const rojoFiles = files.filter((f) => f.kind === "rojo-project").sort((a, b) => (a.path === "default.project.json" ? -1 : b.path === "default.project.json" ? 1 : a.path.localeCompare(b.path)));
  let mappings: RojoMapping[] = [];
  let mappingSource: ProjectAnalysis["mappingSource"] = "none";
  for (const rf of rojoFiles) {
    if (rf.text === undefined) continue;
    const proj = parseRojoProject(rf.path, rf.text);
    if (proj.errors.length) unknowns.push(...proj.errors.map((e) => `${rf.path}: ${e}`));
    if (proj.mappings.length) {
      mappings = proj.mappings;
      mappingSource = "rojo";
      break;
    }
  }
  const luau = files.filter((f) => f.kind === "luau" || f.kind === "test");
  if (mappingSource === "none" && luau.some((f) => f.path.startsWith("src/"))) {
    mappings = DEFAULT_TEMPLATE_MAPPINGS;
    mappingSource = "default-template-guess";
    unknowns.push("No Rojo project file found; instance paths are guessed from the default Rojo template (src/server, src/client, src/shared).");
  } else if (mappingSource === "none") {
    unknowns.push("No Rojo project file found; Roblox instance paths are unknown, so require() targets cannot be verified.");
  }

  const records: FileRecord[] = [];
  const analyses: FileAnalysis[] = [];
  const cache = opts.cache;
  for (const f of files) {
    const rec: FileRecord = { path: f.path, size: f.size, sha256: f.sha256, kind: f.kind };
    if (f.kind === "luau" || f.kind === "test") {
      const ip = instancePathFor(f.path, mappings);
      const st = scriptTypeOf(f.path);
      if (ip) rec.instancePath = ip;
      rec.scriptType = st;
      if (f.kind === "luau") {
        const key = cacheKey(f, ip, st);
        let a = cache?.get(key);
        if (!a) {
          let text = f.text;
          if (text === undefined) {
            if (!opts.loadText) throw new Error(`internal: missing text for ${f.path}`);
            text = await opts.loadText(f.path);
          }
          a = analyzeLuauFile(f.path, text, st, ip);
          cache?.set(key, a);
        }
        analyses.push(a);
      }
    }
    records.push(rec);
  }

  // instance path -> file
  const byInstance = new Map<string, string>();
  for (const r of records) if (r.instancePath) byInstance.set(r.instancePath, r.path);
  const mappedRoots = mappings.map((m) => m.instancePath).filter(Boolean);

  const requires: RequireEdge[] = [];
  for (const a of analyses) {
    const selfPath = records.find((r) => r.path === a.path)?.instancePath;
    for (const r of a.requires) {
      const edge: RequireEdge = { from: a.path, expression: r.expression, line: r.line, status: "dynamic" };
      if (r.segments) {
        let segs: string[] | null = [];
        for (const s of r.segments) {
          if (s === "<script>") {
            if (!selfPath) {
              segs = null;
              break;
            }
            segs.push(...selfPath.split("."));
          } else if (s === "<parent>") segs.pop();
          else segs.push(s);
        }
        if (segs && segs.length) {
          const target = segs.join(".");
          const hit = byInstance.get(target);
          if (hit) {
            edge.status = "resolved";
            edge.resolvedTo = hit;
          } else if (mappingSource === "rojo" && mappedRoots.some((root) => target.startsWith(root + ".") && root.length > 0)) {
            // inside a Rojo-managed folder, but nothing maps there
            edge.status = "unresolved";
            edge.resolvedTo = target;
          } else {
            edge.status = "dynamic";
            edge.resolvedTo = target;
          }
        }
      }
      requires.push(edge);
    }
  }

  const mechanics = mergeMechanics(analyses.flatMap((a) => a.mechanics));
  const economy = buildEconomy(analyses, mechanics);
  const candidates = guessGameTypes(mechanics);
  const gameType = candidates[0] ?? { type: "unknown" as GameType, score: 0, confidence: "low" as Confidence, evidence: [] };

  if (!mechanics.some((m) => m.kind === "currency")) unknowns.push("No currency leaderstat detected; economy journeys may not apply or currency is stored elsewhere (e.g. attributes or a data module).");
  if (!economy) unknowns.push("No economy constants (prices, rewards) found in data modules; first-upgrade timing cannot be computed.");
  if (records.filter((r) => r.kind === "luau").length === 0) unknowns.push("No Luau source files found. Studio-only projects need the Roblox Studio MCP to inspect scripts.");

  const index: ProjectIndex = {
    engineVersion: ENGINE_VERSION,
    root: ".",
    indexedAt: new Date().toISOString(),
    files: records,
    mechanics,
    requires,
    gameType,
    gameTypeCandidates: candidates,
    economy,
    excluded: opts.excluded ?? [],
    unknowns,
    stats: { filesScanned: records.length, filesReused: opts.reused ?? 0, luauFiles: analyses.length, bytesRead: opts.bytesRead ?? 0 },
  };
  if (opts.revision) index.revision = opts.revision;
  return { index, analyses, mappings, mappingSource };
}

function mergeMechanics(all: Mechanic[]): Mechanic[] {
  // keep one entry per (kind, name) but union their sources; confirmed beats inferred
  const map = new Map<string, Mechanic>();
  const rank = { high: 3, medium: 2, low: 1 } as const;
  for (const m of all) {
    const key = `${m.kind}:${m.name.toLowerCase()}`;
    const prev = map.get(key);
    if (!prev) {
      map.set(key, { ...m, id: `${m.kind}:${m.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`, provenance: { ...m.provenance, sources: [...m.provenance.sources] } });
      continue;
    }
    prev.provenance.sources.push(...m.provenance.sources);
    if (rank[m.provenance.confidence] > rank[prev.provenance.confidence]) prev.provenance.confidence = m.provenance.confidence;
    if (m.provenance.status === "confirmed") prev.provenance.status = "confirmed";
    // multiple independent files mentioning the same inferred mechanic raises confidence one notch
    if (prev.provenance.status === "inferred" && prev.provenance.sources.length >= 3 && prev.provenance.confidence === "low") prev.provenance.confidence = "medium";
  }
  return [...map.values()].sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name));
}

type FiledCandidate = EconomyCandidate & { file: string };

function pick(cands: FiledCandidate[]): FiledCandidate | undefined {
  const rank = { high: 3, medium: 2, low: 1 } as const;
  return [...cands].sort((a, b) => rank[b.confidence] - rank[a.confidence] || (a.method.startsWith("config") ? -1 : 1) - (b.method.startsWith("config") ? -1 : 1) || a.path.localeCompare(b.path))[0];
}

export function buildEconomy(analyses: FileAnalysis[], mechanics: Mechanic[]): EconomyModel | null {
  const all: FiledCandidate[] = analyses.flatMap((a) => a.economy.map((e) => ({ ...e, file: a.path })));
  if (all.length === 0) return null;
  const costs = all.filter((e) => e.role === "cost" && e.value > 0);
  const rewards = all.filter((e) => e.role === "reward" && e.value > 0);
  const passives = all.filter((e) => e.role === "passive" && e.value > 0);
  const starts = all.filter((e) => e.role === "start" && e.value >= 0);
  if (costs.length === 0 && rewards.length === 0) return null;
  const notes: string[] = [];
  const passive = pick(passives);
  let reward = pick(rewards);
  if (passive && reward && reward.method === "luau:value-increment") {
    notes.push(`Code increments ${reward.name} by ${reward.value} (${reward.file}:${reward.line}); with a configured passive income this is treated as part of that income, not a per-action reward.`);
    reward = pick(rewards.filter((r) => r.method !== "luau:value-increment"));
  }
  const start = pick(starts);
  const currency = mechanics.find((m) => m.kind === "currency")?.name;
  const seen = new Set<string>();
  const items = costs
    .filter((c) => {
      const k = `${c.file}:${c.path}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .map((c) => ({ path: c.path, name: c.name, cost: c.value, ...(currency ? { currency } : {}), source: { file: c.file, lineStart: c.line, lineEnd: c.line } }))
    .sort((a, b) => a.cost - b.cost || a.path.localeCompare(b.path));
  if (rewards.length > 1) notes.push(`Multiple reward values found (${rewards.map((r) => `${r.path}=${r.value}`).slice(0, 5).join(", ")}); using ${reward?.path}.`);
  if (!reward && !passive) notes.push("No per-action reward or passive income value found; time-to-afford cannot be computed.");
  const confidence: Confidence = reward && reward.confidence === "high" && items.length > 0 ? "high" : reward || passive ? "medium" : "low";
  const model: EconomyModel = {
    startingAmount: start?.value ?? 0,
    items,
    confidence,
    notes,
  };
  if (!start) notes.push("Starting balance not found; assuming 0.");
  if (currency) model.currency = currency;
  if (start) model.startingAmountSource = { file: start.file, lineStart: start.line, lineEnd: start.line };
  if (reward) {
    model.rewardPerAction = reward.value;
    model.rewardSource = { file: reward.file, lineStart: reward.line, lineEnd: reward.line };
  }
  if (passive) {
    model.passiveIncomePerSecond = passive.value;
    model.passiveSource = { file: passive.file, lineStart: passive.line, lineEnd: passive.line };
  }
  return model;
}

const WEIGHTS: Record<Exclude<GameType, "unknown">, Partial<Record<Mechanic["kind"], number>>> = {
  simulator: { pet: 3, egg: 3, upgrade: 1, zone: 2, currency: 1, inventory: 1 },
  tycoon: { "tycoon-dropper": 4, "tycoon-button": 3, currency: 1, upgrade: 1 },
  obby: { checkpoint: 4, hazard: 3 },
  "round-based": { round: 4, team: 2 },
};

export function guessGameTypes(mechanics: Mechanic[]): GameTypeGuess[] {
  const out: GameTypeGuess[] = [];
  for (const [type, weights] of Object.entries(WEIGHTS) as [Exclude<GameType, "unknown">, Partial<Record<Mechanic["kind"], number>>][]) {
    let score = 0;
    const evidence: string[] = [];
    for (const m of mechanics) {
      const w = weights[m.kind];
      if (!w) continue;
      const factor = m.provenance.status === "confirmed" ? 1 : m.provenance.confidence === "low" ? 0.5 : 0.75;
      score += w * factor;
      evidence.push(m.id);
    }
    if (type === "obby" && mechanics.some((m) => m.kind === "leaderstat" && /^stage$/i.test(m.name))) {
      score += 3;
      evidence.push(mechanics.find((m) => m.kind === "leaderstat" && /^stage$/i.test(m.name))!.id);
    }
    if (score > 0) out.push({ type, score: Math.round(score * 100) / 100, confidence: "low", evidence });
  }
  out.sort((a, b) => b.score - a.score);
  const top = out[0];
  const second = out[1]?.score ?? 0;
  if (top) {
    top.confidence = top.score >= 6 && top.score - second >= 3 ? "high" : top.score >= 4 && top.score - second >= 1.5 ? "medium" : "low";
    if (top.score < 3) return [{ type: "unknown", score: 0, confidence: "low", evidence: [] }, ...out];
  }
  return out;
}
