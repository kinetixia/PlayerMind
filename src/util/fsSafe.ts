import { promises as fs, constants as fsConstants } from "node:fs";
import * as path from "node:path";
import { randomBytes } from "node:crypto";

export class PathSafetyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PathSafetyError";
  }
}

/** Convert any OS path fragment to a forward-slash relative path. */
export function toPosix(p: string): string {
  return p.replace(/\\/g, "/");
}

/**
 * Resolve a user/tool supplied relative path against root and refuse anything
 * that escapes it (.., absolute paths, drive letters, UNC, NUL bytes).
 */
export function resolveInside(root: string, rel: string): string {
  if (typeof rel !== "string" || rel.length === 0) throw new PathSafetyError("empty path");
  if (rel.includes("\0")) throw new PathSafetyError("path contains NUL byte");
  const normalized = toPosix(rel);
  if (normalized.startsWith("/") || /^[a-zA-Z]:/.test(normalized) || normalized.startsWith("//")) {
    throw new PathSafetyError(`absolute paths are not allowed: ${rel}`);
  }
  const segments = normalized.split("/");
  if (segments.some((s) => s === "..")) throw new PathSafetyError(`path traversal is not allowed: ${rel}`);
  const absRoot = path.resolve(root);
  const abs = path.resolve(absRoot, ...segments);
  if (!isInside(absRoot, abs)) throw new PathSafetyError(`path escapes project root: ${rel}`);
  return abs;
}

export function isInside(root: string, candidate: string): boolean {
  const r = path.resolve(root);
  const c = path.resolve(candidate);
  if (r === c) return true;
  const relative = path.relative(r, c);
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
}

/** Project-relative POSIX path for an absolute path inside root. */
export function relPosix(root: string, abs: string): string {
  return toPosix(path.relative(path.resolve(root), abs));
}

/** Read a text file, refusing symlinks that point outside root and oversized files. */
export async function readTextInside(root: string, rel: string, maxBytes = 2_000_000): Promise<string> {
  const abs = resolveInside(root, rel);
  const real = await fs.realpath(abs);
  if (!isInside(await fs.realpath(root), real)) throw new PathSafetyError(`symlink escapes project root: ${rel}`);
  const st = await fs.stat(real);
  if (!st.isFile()) throw new PathSafetyError(`not a file: ${rel}`);
  if (st.size > maxBytes) throw new PathSafetyError(`file too large (${st.size} bytes): ${rel}`);
  return fs.readFile(real, "utf8");
}

/** Atomic JSON write: temp file in the same dir, then rename. */
export async function writeJsonAtomic(file: string, data: unknown): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${randomBytes(6).toString("hex")}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(data, null, 2) + "\n", { encoding: "utf8", mode: 0o600 });
  await fs.rename(tmp, file);
}

export async function writeTextAtomic(file: string, text: string): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${randomBytes(6).toString("hex")}.tmp`;
  await fs.writeFile(tmp, text, { encoding: "utf8", mode: 0o600 });
  await fs.rename(tmp, file);
}

/**
 * Read a JSON file PlayerMind owns. Symlinks are refused (a hostile project
 * could point .playermind/index.json at a private file), and parse errors
 * never echo file content back to the caller.
 */
export async function readJson<T>(file: string, maxBytes = 50_000_000): Promise<T | null> {
  let text: string;
  try {
    const st = await fs.lstat(file);
    if (st.isSymbolicLink()) throw new PathSafetyError(`refusing to follow a symlink: ${path.basename(file)}`);
    if (!st.isFile()) throw new PathSafetyError(`not a file: ${path.basename(file)}`);
    if (st.size > maxBytes) throw new PathSafetyError(`file too large: ${path.basename(file)}`);
    text = await fs.readFile(file, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new SyntaxError(`${path.basename(file)} is not valid JSON`);
  }
}

export async function exists(p: string): Promise<boolean> {
  try {
    await fs.access(p, fsConstants.F_OK);
    return true;
  } catch {
    return false;
  }
}
