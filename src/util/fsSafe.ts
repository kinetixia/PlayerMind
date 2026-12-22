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
  return (await readFileNoFollow(real, maxBytes)).toString("utf8");
}

function fsError(message: string, code: string): NodeJS.ErrnoException {
  return Object.assign(new Error(message), { code });
}

export interface NoFollowOptions {
  /** tests only: behave as on Windows, where open() has no O_NOFOLLOW */
  noOpenFlag?: boolean;
  /** tests only: runs between the lstat and the open, to simulate a swap */
  afterCheck?: () => Promise<void>;
}

/**
 * Read a regular file without following a symlink, and never more than max bytes.
 *
 * Two guards, so the same protection holds on every platform:
 * 1. On POSIX, open() gets O_NOFOLLOW: a symlink as the last path component fails with ELOOP.
 * 2. Everywhere (Windows has no O_NOFOLLOW): the file is lstat'ed first and the opened handle is
 *    fstat'ed after. If the device or inode differ, the path was swapped (for a symlink, a junction
 *    or another file) between the check and the open, and the read is refused.
 * The read stops at max + 1 bytes, so a file that grows after the check can't make it read more.
 *
 * Limits, documented in SECURITY.md: folders above the file are not re-checked here (callers check
 * them), hard links can't be told apart from ordinary files, and on file systems without stable
 * inode numbers (FAT, some network drives report 0) guard 2 can't see a swap.
 */
export async function readFileNoFollow(file: string, max: number, opts: NoFollowOptions = {}): Promise<Buffer> {
  const before = await fs.lstat(file, { bigint: true });
  if (before.isSymbolicLink()) throw fsError("refusing to follow a symlink", "ELOOP");
  if (!before.isFile()) throw fsError("not a regular file", "ENOTFILE");
  if (before.size > BigInt(max)) throw fsError("larger than the size limit", "EFBIG");
  await opts.afterCheck?.();
  const noFollow = !opts.noOpenFlag && process.platform !== "win32" ? (fsConstants.O_NOFOLLOW ?? 0) : 0;
  const h = await fs.open(file, fsConstants.O_RDONLY | noFollow);
  try {
    const st = await h.stat({ bigint: true });
    if (!st.isFile()) throw fsError("not a regular file", "ENOTFILE");
    if (st.dev !== before.dev || st.ino !== before.ino) throw fsError("the file was replaced while it was being opened", "ECHANGED");
    const cap = Math.min(max + 1, Number(st.size) + 1);
    let buf = Buffer.alloc(cap);
    let len = 0;
    for (;;) {
      if (len === buf.length) {
        if (buf.length > max) break;
        const grown = Buffer.alloc(Math.min(max + 1, buf.length * 2));
        buf.copy(grown, 0, 0, len);
        buf = grown;
      }
      const { bytesRead } = await h.read(buf, len, buf.length - len, null);
      if (bytesRead === 0) break;
      len += bytesRead;
    }
    if (len > max) throw fsError("grew past the size limit while being read", "EFBIG");
    return buf.subarray(0, len);
  } finally {
    await h.close();
  }
}

/** Atomic JSON write: temp file in the same dir, then rename. */
export async function writeJsonAtomic(file: string, data: unknown, pretty = true): Promise<void> {
  await writeTextAtomic(file, JSON.stringify(data, null, pretty ? 2 : 0) + "\n");
}

/** Windows refuses a rename while a virus scanner or another process has the file open. That passes quickly. */
async function replace(from: string, to: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try { return await fs.rename(from, to); }
    catch (e) {
      if (attempt >= 6 || !["EPERM", "EACCES", "EBUSY"].includes((e as NodeJS.ErrnoException).code ?? "")) throw e;
      await new Promise((r) => setTimeout(r, 10 * 2 ** attempt));
    }
  }
}

export async function writeTextAtomic(file: string, text: string): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    await fs.writeFile(tmp, text, { encoding: "utf8", mode: 0o600, flag: "wx" });
    await replace(tmp, file);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") await fs.unlink(tmp).catch(() => {});
    throw e;
  }
}

/**
 * Read a JSON file playermind owns. Symlinks are refused (a hostile project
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
    text = (await readFileNoFollow(file, maxBytes)).toString("utf8");
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return null;
    if (code === "ELOOP" || code === "ECHANGED") throw new PathSafetyError(`refusing to follow a symlink: ${path.basename(file)}`);
    if (code === "EFBIG") throw new PathSafetyError(`file too large: ${path.basename(file)}`);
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
