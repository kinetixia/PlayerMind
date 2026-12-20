// Read a project snapshot from the working tree, a git revision, or another
// directory, without checking anything out or modifying the user's files.
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { isRojoDataFile } from "../scan/rojo.js";
import { scanProject, classify, MAX_SOURCE_FILES, MAX_TOTAL_BYTES } from "../scan/scanner.js";
import { IgnoreMatcher } from "../util/ignore.js";
import { SENSITIVE_PATTERNS, ALWAYS_SKIP_DIRS } from "../util/redact.js";
import { sha256 } from "../util/hash.js";
import { isInside, readFileNoFollow } from "../util/fsSafe.js";
const execFileP = promisify(execFile);
export class SourceError extends Error {
}
export function validateRef(ref) {
    if (!/^[A-Za-z0-9][A-Za-z0-9._/~^@{}-]{0,199}$/.test(ref)) {
        throw new SourceError(`invalid git revision: ${JSON.stringify(ref)}`);
    }
    if (ref.startsWith("-"))
        throw new SourceError("git revision must not start with '-'");
    return ref;
}
// A project's own .git/config can name programs for git to run (fsmonitor,
// hooks, filters, pagers). PlayerMind only uses plumbing commands that read
// objects, turns those hooks off explicitly, and never asks git to refresh
// the index or apply filters.
const GIT_SAFE = ["-c", "core.fsmonitor=false", "-c", "core.hooksPath=" + (process.platform === "win32" ? "NUL" : "/dev/null"), "-c", "core.pager=cat", "--no-pager"];
export function gitEnv(parent = process.env) {
    const env = { ...parent, GIT_ALLOW_PROTOCOL: "", GIT_NO_LAZY_FETCH: "1", GIT_NO_REPLACE_OBJECTS: "1", GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0", GIT_PAGER: "cat", GIT_ASKPASS: "", SSH_ASKPASS: "", GIT_EXTERNAL_DIFF: "" };
    delete env.GIT_DIR;
    delete env.GIT_WORK_TREE;
    delete env.GIT_INDEX_FILE;
    delete env.GIT_CONFIG_PARAMETERS;
    return env;
}
async function git(root, args, maxBuffer = 64 * 1024 * 1024) {
    try {
        const { stdout } = await execFileP("git", [...GIT_SAFE, "-C", root, ...args], { maxBuffer, windowsHide: true, timeout: 60_000, env: gitEnv() });
        return stdout;
    }
    catch (e) {
        const err = e;
        throw new SourceError(`git ${args[0]} failed: ${(err.stderr || err.message).trim().split("\n")[0]}`);
    }
}
export async function isGitRepo(root) {
    try {
        return (await git(root, ["rev-parse", "--is-inside-work-tree"])).trim() === "true";
    }
    catch {
        return false;
    }
}
/** Compare raw, indexed file bytes to HEAD. Worktree diffs may invoke clean filters. */
export async function readHead(root) {
    try {
        const rev = (await git(root, ["rev-parse", "--verify", "--quiet", "HEAD"])).trim();
        if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(rev))
            return;
        const entries = await git(root, ["ls-tree", "-r", "-z", rev, "--", "."]);
        const blobs = new Map();
        for (const entry of entries.split("\0")) {
            const match = /^100(?:644|755) blob ([a-f0-9]+)\t/.exec(entry);
            if (match)
                blobs.set(entry.slice(match[0].length), match[1]);
        }
        const algorithm = rev.length === 40 ? "sha1" : "sha256";
        return { rev: rev.slice(0, 12), blobs, algorithm };
    }
    catch {
        return undefined;
    }
}
/** Snapshot of a git revision (tracked files only), read through `git cat-file`. */
export async function sourcesFromGit(root, ref, exclude, maxFileBytes, readXml = false) {
    validateRef(ref);
    const commit = (await git(root, ["rev-parse", "--verify", "--quiet", "--end-of-options", `${ref}^{commit}`])).trim();
    if (!commit)
        throw new SourceError(`unknown revision: ${ref}`);
    const listing = await git(root, ["ls-tree", "-r", "-z", "-l", commit, "--", "."]);
    const sensitive = new IgnoreMatcher().addPatterns(SENSITIVE_PATTERNS);
    const user = new IgnoreMatcher().addPatterns(exclude);
    // the working tree's .playermindignore applies to old revisions too, so a folder the creator
    // keeps out of PlayerMind isn't read back through git history
    const own = await readFileNoFollow(path.join(root, ".playermindignore"), 1_000_000).catch(() => null);
    if (own)
        user.add(own.toString("utf8"));
    const dataFiles = [];
    const excluded = [];
    let total = 0;
    const wanted = [];
    for (const entry of listing.split("\0")) {
        if (!entry)
            continue;
        const tab = entry.indexOf("\t");
        const meta = entry.slice(0, tab).split(/\s+/);
        const p = entry.slice(tab + 1);
        if (meta[1] !== "blob" || meta[0] === "120000")
            continue;
        if (p.split("/").some((seg) => ALWAYS_SKIP_DIRS.has(seg)))
            continue;
        if (sensitive.ignores(p.toLowerCase(), false) || user.ignores(p, false))
            continue;
        const kind = classify(p, readXml);
        if (!kind) {
            if (/\.rbx[lm]x?$/i.test(p)) {
                excluded.push({ path: p, reason: "place/model outside scan scope" });
                continue;
            }
            if (isRojoDataFile(p) && dataFiles.length < 50_000)
                dataFiles.push(p);
            continue;
        }
        const size = Number(meta[3]);
        if (!Number.isSafeInteger(size) || size < 0 || size > maxFileBytes) {
            excluded.push({ path: p, reason: "larger than maxFileBytes or unknown size" });
            continue;
        }
        total += size;
        if (total > MAX_TOTAL_BYTES || wanted.length >= MAX_SOURCE_FILES)
            throw new SourceError("git snapshot exceeds scan limits. Narrow the scope with .playermindignore.");
        wanted.push({ path: p, oid: meta[2], size, kind });
    }
    const contents = new Map();
    const pending = new Map();
    let bytes = 0;
    async function flush() {
        for (const [oid, buf] of await catFileBatch(root, [...pending.keys()], bytes))
            contents.set(oid, buf);
        pending.clear();
        bytes = 0;
    }
    for (const w of wanted) {
        if (contents.has(w.oid) || pending.has(w.oid))
            continue;
        pending.set(w.oid, w.size);
        bytes += w.size;
        if (bytes >= 16 * 1024 * 1024)
            await flush();
    }
    await flush();
    const files = wanted.map((w) => {
        const buf = contents.get(w.oid);
        if (!buf || buf.length !== w.size)
            throw new SourceError("incomplete git snapshot");
        const f = { path: w.path, kind: w.kind, sha256: sha256(buf), size: buf.length };
        if (w.kind !== "doc")
            f.text = buf.toString("utf8");
        return f;
    });
    return { files, dataFiles, excluded, label: `${ref} (${commit.slice(0, 12)})` };
}
function catFileBatch(root, oids, expectedBytes) {
    return new Promise((resolve, reject) => {
        if (oids.length === 0)
            return resolve(new Map());
        const child = spawn("git", [...GIT_SAFE, "-C", root, "cat-file", "--batch"], { windowsHide: true, stdio: ["pipe", "pipe", "ignore"], timeout: 60_000, env: gitEnv() });
        const chunks = [];
        let received = 0;
        child.stdin.on("error", reject);
        child.stdout.on("data", (c) => {
            received += c.length;
            if (received > expectedBytes + 100 * oids.length) {
                child.kill();
                reject(new SourceError("git output exceeded expected size"));
                return;
            }
            chunks.push(c);
        });
        child.on("error", reject);
        child.on("close", (code) => {
            if (code !== 0)
                return reject(new SourceError(`git cat-file exited with ${code}`));
            const all = Buffer.concat(chunks);
            const out = new Map();
            let pos = 0;
            for (const oid of oids) {
                const nl = all.indexOf(10, pos);
                if (nl < 0)
                    break;
                const header = all.subarray(pos, nl).toString("utf8").split(" ");
                const size = Number(header[2]);
                if (header[0] !== oid || header[1] !== "blob" || !Number.isSafeInteger(size) || size < 0 || all[nl + 1 + size] !== 10) {
                    return reject(new SourceError("incomplete git blob"));
                }
                out.set(oid, all.subarray(nl + 1, nl + 1 + size));
                pos = nl + 1 + size + 1;
            }
            resolve(out);
        });
        child.stdin.end(oids.join("\n") + "\n");
    });
}
/** Directories a comparison may read: the project itself or one of its registered git worktrees. */
export async function assertAllowedDir(root, dir) {
    const real = await fs.realpath(dir).catch(() => null);
    if (!real)
        throw new SourceError(`not a directory: ${dir}`);
    const realRoot = await fs.realpath(root);
    if (isInside(realRoot, real))
        return;
    try {
        const list = await git(root, ["worktree", "list", "--porcelain"]);
        for (const line of list.split("\n")) {
            if (!line.startsWith("worktree "))
                continue;
            const wt = await fs.realpath(line.slice(9).trim()).catch(() => null);
            if (wt && (wt === real))
                return;
        }
    }
    catch {
        /* not a git repo */
    }
    throw new SourceError("dir: variants must be inside this project or one of its git worktrees (git worktree add ...)");
}
/** Snapshot of a directory on disk (working tree or another worktree). */
export async function sourcesFromDir(dir, exclude, maxFileBytes, readXml = false) {
    const st = await fs.stat(dir).catch(() => null);
    if (!st || !st.isDirectory())
        throw new SourceError(`not a directory: ${dir}`);
    const scan = await scanProject(path.resolve(dir), { exclude, maxFileBytes, readXml });
    return {
        files: scan.files.map((f) => {
            const s = { path: f.path, kind: f.kind, sha256: f.sha256, size: f.size };
            if (f.text !== undefined)
                s.text = f.text;
            return s;
        }),
        excluded: scan.excluded,
        dataFiles: scan.dataFiles,
        bytesRead: scan.bytesRead,
    };
}
