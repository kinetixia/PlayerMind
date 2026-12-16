import { promises as fs } from "node:fs";
import * as path from "node:path";
import { IgnoreMatcher } from "../util/ignore.js";
import { SENSITIVE_PATTERNS, ALWAYS_SKIP_DIRS } from "../util/redact.js";
import { relPosix } from "../util/fsSafe.js";
import { sha256 } from "../util/hash.js";
import type { FileRecord } from "../types.js";

export interface ScanOptions {
  exclude: string[];
  maxFileBytes: number;
  /** previous records keyed by path, for incremental reuse */
  previous?: Map<string, FileRecord & { mtimeMs?: number }>;
}

export interface ScannedFile extends FileRecord {
  mtimeMs: number;
  /** only present for text files we actually needed to read */
  text?: string;
  reused: boolean;
}

export interface ScanResult {
  files: ScannedFile[];
  excluded: { path: string; reason: string }[];
  bytesRead: number;
}

const TEXT_KINDS: Record<string, FileRecord["kind"]> = {
  ".luau": "luau",
  ".lua": "luau",
  ".md": "doc",
  ".txt": "doc",
};

const CONFIG_NAMES = new Set(["wally.toml", "selene.toml", "stylua.toml", "aftman.toml", "rokit.toml", "foreman.toml", ".luaurc", "default.project.json"]);
const BINARY_PLACE = /\.(rbxl|rbxm)$/i;
const XML_PLACE = /\.(rbxlx|rbxmx)$/i;

export function classify(rel: string): FileRecord["kind"] | null {
  const base = rel.split("/").pop()!;
  if (base.endsWith(".project.json")) return "rojo-project";
  if (CONFIG_NAMES.has(base)) return "config";
  const ext = path.extname(base).toLowerCase();
  const kind = TEXT_KINDS[ext];
  if (kind === "luau") {
    if (/\.(spec|test)\.(luau|lua)$/.test(base) || /(^|\/)(tests?|specs?|__tests__)\//.test(rel)) return "test";
    return "luau";
  }
  return kind ?? null;
}

/**
 * Walk the project without following symlinks, honouring .gitignore files,
 * PlayerMind exclusions and the built-in sensitive-file deny list.
 * Never executes anything.
 */
export async function scanProject(root: string, opts: ScanOptions): Promise<ScanResult> {
  const absRoot = path.resolve(root);
  const matcher = new IgnoreMatcher().addPatterns(SENSITIVE_PATTERNS);
  const userExcludes = new IgnoreMatcher().addPatterns(opts.exclude);
  const files: ScannedFile[] = [];
  const excluded: { path: string; reason: string }[] = [];
  let bytesRead = 0;

  for (const name of [".playermindignore"]) {
    try {
      userExcludes.add(await fs.readFile(path.join(absRoot, name), "utf8"));
    } catch {
      /* optional */
    }
  }

  const gitignores = new IgnoreMatcher();

  async function walk(dirAbs: string): Promise<void> {
    const relDir = relPosix(absRoot, dirAbs);
    // pick up nested .gitignore before listing children
    try {
      const gi = await fs.readFile(path.join(dirAbs, ".gitignore"), "utf8");
      gitignores.add(gi, relDir === "" ? "" : relDir);
    } catch {
      /* none */
    }
    let entries;
    try {
      entries = await fs.readdir(dirAbs, { withFileTypes: true });
    } catch (e) {
      excluded.push({ path: relDir || ".", reason: `unreadable: ${(e as NodeJS.ErrnoException).code ?? "error"}` });
      return;
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const ent of entries) {
      const abs = path.join(dirAbs, ent.name);
      const rel = relPosix(absRoot, abs);
      if (ent.isSymbolicLink()) {
        excluded.push({ path: rel, reason: "symlink (not followed)" });
        continue;
      }
      if (ent.isDirectory()) {
        if (ALWAYS_SKIP_DIRS.has(ent.name)) continue;
        if (gitignores.ignores(rel, true)) continue;
        if (userExcludes.ignores(rel, true)) {
          excluded.push({ path: rel + "/", reason: "excluded by PlayerMind config" });
          continue;
        }
        await walk(abs);
        continue;
      }
      if (!ent.isFile()) continue;
      if (matcher.ignores(rel, false)) {
        excluded.push({ path: rel, reason: "sensitive file pattern (never read)" });
        continue;
      }
      if (gitignores.ignores(rel, false)) continue;
      if (userExcludes.ignores(rel, false)) {
        excluded.push({ path: rel, reason: "excluded by PlayerMind config" });
        continue;
      }
      if (BINARY_PLACE.test(rel)) {
        excluded.push({ path: rel, reason: "binary place/model file (not parsed; use Studio MCP for live data)" });
        continue;
      }
      if (XML_PLACE.test(rel)) {
        excluded.push({ path: rel, reason: "XML place/model file (not parsed in this version)" });
        continue;
      }
      const kind = classify(rel);
      if (!kind) continue;
      const st = await fs.stat(abs);
      if (st.size > opts.maxFileBytes) {
        excluded.push({ path: rel, reason: `larger than maxFileBytes (${st.size})` });
        continue;
      }
      const prev = opts.previous?.get(rel);
      const needsText = kind !== "doc";
      if (prev && kind !== "rojo-project" && prev.size === st.size && prev.mtimeMs === st.mtimeMs && prev.kind === kind) {
        files.push({ ...prev, mtimeMs: st.mtimeMs, reused: true });
        continue;
      }
      const buf = await fs.readFile(abs);
      bytesRead += buf.length;
      const rec: ScannedFile = {
        path: rel,
        size: st.size,
        sha256: sha256(buf),
        kind,
        mtimeMs: st.mtimeMs,
        reused: false,
      };
      if (needsText) rec.text = buf.toString("utf8");
      files.push(rec);
    }
  }

  await walk(absRoot);
  return { files, excluded, bytesRead };
}
