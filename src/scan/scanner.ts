import { promises as fs } from "node:fs";
import * as path from "node:path";
import { IgnoreMatcher } from "../util/ignore.js";
import { SENSITIVE_PATTERNS, ALWAYS_SKIP_DIRS } from "../util/redact.js";
import { relPosix, isInside, readFileNoFollow } from "../util/fsSafe.js";
import { sha256 } from "../util/hash.js";
import type { FileRecord } from "../types.js";
import { isRojoDataFile } from "./rojo.js";

export interface ScanOptions {
  exclude: string[];
  maxFileBytes: number;
  /** previous records keyed by path, for incremental reuse */
  previous?: Map<string, FileRecord & { mtimeMs?: number }>;
  /** cap on total source size (default 512 MB); lower only in tests */
  maxTotalBytes?: number;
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
  /** files Rojo can sync as instances that PlayerMind doesn't read (Config.json, Map.rbxm) */
  dataFiles: string[];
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
const MAX_IGNORE_FILE_BYTES = 1_000_000;
const MAX_SOURCE_FILES = 25_000;
const MAX_DEPTH = 64;
/** total bytes read per scan; past this the scan stops and says so */
const MAX_TOTAL_BYTES = 512 * 1024 * 1024;

/** Read a small text file (ignore files). Missing, oversized, linked or odd files read as "". */
async function readSmall(file: string): Promise<string> {
  try {
    return (await readFileNoFollow(file, MAX_IGNORE_FILE_BYTES)).toString("utf8");
  } catch {
    return "";
  }
}

export async function scanProject(root: string, opts: ScanOptions): Promise<ScanResult> {
  const absRoot = path.resolve(root);
  const realRoot = await fs.realpath(absRoot);
  const matcher = new IgnoreMatcher().addPatterns(SENSITIVE_PATTERNS);
  const userExcludes = new IgnoreMatcher().addPatterns(opts.exclude);
  const files: ScannedFile[] = [];
  const excluded: { path: string; reason: string }[] = [];
  const dataFiles: string[] = [];
  let bytesRead = 0;

  userExcludes.add(await readSmall(path.join(absRoot, ".playermindignore")));
  let limitHit = false;
  let bytesHit = false;
  let totalBytes = 0;
  const maxTotal = opts.maxTotalBytes ?? MAX_TOTAL_BYTES;

  const gitignores = new IgnoreMatcher();

  async function walk(dirAbs: string, depth: number): Promise<void> {
    const relDir = relPosix(absRoot, dirAbs);
    if (depth > MAX_DEPTH) {
      excluded.push({ path: relDir, reason: `nested deeper than ${MAX_DEPTH} folders (not scanned)` });
      return;
    }
    // A folder can be swapped for a link (or a Windows junction) after its parent was listed.
    // Re-check it right before listing: still a real folder, still inside the project.
    if (depth > 0) {
      const dst = await fs.lstat(dirAbs).catch(() => null);
      const real = dst && dst.isDirectory() && !dst.isSymbolicLink() ? await fs.realpath(dirAbs).catch(() => null) : null;
      if (!real || !isInside(realRoot, real)) {
        excluded.push({ path: relDir, reason: "changed into a link or moved while scanning (not followed)" });
        return;
      }
    }
    // pick up nested .gitignore before listing children
    const gi = await readSmall(path.join(dirAbs, ".gitignore"));
    if (gi) gitignores.add(gi, relDir === "" ? "" : relDir);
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
        await walk(abs, depth + 1);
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
      if (bytesHit) continue;
      const kind = classify(rel);
      if (!kind) {
        // names of files Rojo syncs as instances (JSON modules, models): listed, never read
        if (isRojoDataFile(rel) && dataFiles.length < 50_000) dataFiles.push(rel);
        continue;
      }
      if (files.length >= MAX_SOURCE_FILES) {
        if (!limitHit) excluded.push({ path: rel, reason: `more than ${MAX_SOURCE_FILES} source files; the rest were not scanned (narrow it with .playermindignore)` });
        limitHit = true;
        continue;
      }
      const st = await fs.lstat(abs);
      if (!st.isFile()) continue;
      if (st.size > opts.maxFileBytes) {
        excluded.push({ path: rel, reason: `larger than maxFileBytes (${st.size})` });
        continue;
      }
      // the cap counts every source file, read now or reused from the cache, so a warm run
      // stops at the same file as the cold run did
      totalBytes += st.size;
      if (totalBytes > maxTotal) {
        if (!bytesHit) excluded.push({ path: rel, reason: `more than ${Math.round(maxTotal / 1024 / 1024)} MB of source; the rest was not scanned (narrow it with .playermindignore)` });
        bytesHit = true;
        continue;
      }
      const prev = opts.previous?.get(rel);
      const needsText = kind !== "doc";
      if (prev && kind !== "rojo-project" && prev.size === st.size && prev.mtimeMs === st.mtimeMs && prev.kind === kind) {
        files.push({ ...prev, mtimeMs: st.mtimeMs, reused: true });
        continue;
      }
      let buf: Buffer;
      try {
        buf = await readFileNoFollow(abs, opts.maxFileBytes);
      } catch (e) {
        excluded.push({ path: rel, reason: `unreadable: ${(e as NodeJS.ErrnoException).code ?? "error"}` });
        continue;
      }
      bytesRead += buf.length;
      const rec: ScannedFile = {
        path: rel,
        size: buf.length,
        sha256: sha256(buf),
        kind,
        mtimeMs: st.mtimeMs,
        reused: false,
      };
      if (needsText) rec.text = buf.toString("utf8");
      files.push(rec);
    }
  }

  await walk(absRoot, 0);
  return { files, excluded, bytesRead, dataFiles };
}
