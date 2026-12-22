import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { IgnoreMatcher } from "../util/ignore.js";
import { SENSITIVE_PATTERNS, ALWAYS_SKIP_DIRS } from "../util/redact.js";
import { relPosix, isInside, readFileNoFollow } from "../util/fsSafe.js";
import { sha256 } from "../util/hash.js";
import { isRojoDataFile } from "./rojo.js";
const TEXT_KINDS = {
    ".luau": "luau",
    ".lua": "luau",
    ".md": "doc",
    ".txt": "doc",
};
const CONFIG_NAMES = new Set(["wally.toml", "selene.toml", "stylua.toml", "aftman.toml", "rokit.toml", "foreman.toml", ".luaurc", "default.project.json"]);
const BINARY_PLACE = /\.(rbxl|rbxm)$/i;
const XML_PLACE = /\.(rbxlx|rbxmx)$/i;
export function classify(rel, readXml = false) {
    if (readXml && XML_PLACE.test(rel))
        return "roblox-xml";
    const base = rel.split("/").pop();
    if (base.endsWith(".project.json"))
        return "rojo-project";
    if (CONFIG_NAMES.has(base))
        return "config";
    const ext = path.extname(base).toLowerCase();
    const kind = TEXT_KINDS[ext];
    if (kind === "luau") {
        if (/\.(spec|test)\.(luau|lua)$/.test(base) || /(^|\/)(tests?|specs?|__tests__)\//.test(rel))
            return "test";
        return "luau";
    }
    return kind ?? null;
}
/**
 * Walk the project without following symlinks, honouring .gitignore files,
 * playermind exclusions and the built-in sensitive-file deny list.
 * Never executes anything.
 */
const MAX_IGNORE_FILE_BYTES = 1_000_000;
export const MAX_SOURCE_FILES = 25_000;
const MAX_DEPTH = 64;
/** total bytes read per scan; past this the scan stops and says so */
export const MAX_TOTAL_BYTES = 512 * 1024 * 1024;
/** Read a small text file (ignore files). Missing, oversized, linked or odd files read as "". */
async function readSmall(file) {
    try {
        return (await readFileNoFollow(file, MAX_IGNORE_FILE_BYTES)).toString("utf8");
    }
    catch {
        return "";
    }
}
export async function scanProject(root, opts) {
    const absRoot = path.resolve(root);
    const realRoot = await fs.realpath(absRoot);
    const matcher = new IgnoreMatcher().addPatterns(SENSITIVE_PATTERNS);
    const userExcludes = new IgnoreMatcher().addPatterns(opts.exclude);
    const files = [];
    const excluded = [];
    const dataFiles = [];
    let bytesRead = 0;
    userExcludes.add(await readSmall(path.join(absRoot, ".playermindignore")));
    let limitHit = false;
    let bytesHit = false;
    let totalBytes = 0;
    const maxTotal = opts.maxTotalBytes ?? MAX_TOTAL_BYTES;
    const gitignores = new IgnoreMatcher();
    async function walk(dirAbs, depth) {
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
        let entries;
        try {
            entries = await fs.readdir(dirAbs, { withFileTypes: true });
        }
        catch (e) {
            excluded.push({ path: relDir || ".", reason: `unreadable: ${e.code ?? "error"}` });
            return;
        }
        // A missing .gitignore is the common case. Avoid opening a nonexistent
        // file in every directory. Apply nested rules before considering children.
        if (entries.some((ent) => ent.name === ".gitignore" && ent.isFile())) {
            const gi = await readSmall(path.join(dirAbs, ".gitignore"));
            if (gi)
                gitignores.add(gi, relDir);
        }
        entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
        // Bound in-flight reads. Reserve the byte and file budget in traversal
        // order, so I/O scheduling cannot change the contents of a partial scan.
        const pending = [];
        async function flush() {
            if (!pending.length)
                return;
            const batch = pending.splice(0);
            const stats = await Promise.all(batch.map(({ abs }) => fs.lstat(abs).catch(() => null)));
            let reserved = files.length;
            const results = await Promise.all(batch.map(async ({ abs, rel, kind }, i) => {
                if (bytesHit || limitHit)
                    return null;
                if (reserved >= MAX_SOURCE_FILES) {
                    limitHit = true;
                    return `more than ${MAX_SOURCE_FILES} source files; the rest were not scanned (narrow it with .playermindignore)`;
                }
                const st = stats[i];
                if (!st?.isFile())
                    return "unreadable: file moved or replaced during scan";
                if (st.size > opts.maxFileBytes)
                    return `larger than maxFileBytes (${st.size})`;
                totalBytes += st.size;
                if (totalBytes > maxTotal) {
                    bytesHit = true;
                    return `more than ${Math.round(maxTotal / 1024 / 1024)} MB of source; the rest was not scanned (narrow it with .playermindignore)`;
                }
                reserved++;
                const prev = opts.previous?.get(rel);
                const { mtimeMs, ctimeMs } = st;
                if (prev && kind !== "rojo-project" && kind !== "roblox-xml" && prev.size === st.size &&
                    prev.mtimeMs === mtimeMs && prev.ctimeMs === ctimeMs && prev.kind === kind &&
                    (!opts.gitAlgorithm || prev.blobId?.length === (opts.gitAlgorithm === "sha1" ? 40 : 64))) {
                    return { ...prev, path: rel, mtimeMs, ctimeMs, reused: true };
                }
                try {
                    const buf = await readFileNoFollow(abs, st.size);
                    if (buf.length !== st.size)
                        return "unreadable: size changed during scan";
                    bytesRead += buf.length;
                    const rec = { path: rel, size: buf.length, sha256: sha256(buf), kind, mtimeMs, ctimeMs, reused: false };
                    if (opts.gitAlgorithm)
                        rec.blobId = createHash(opts.gitAlgorithm).update(`blob ${buf.length}\0`).update(buf).digest("hex");
                    if (kind !== "doc")
                        rec.text = buf.toString("utf8");
                    return rec;
                }
                catch (e) {
                    return `unreadable: ${e.code ?? "error"}`;
                }
            }));
            results.forEach((result, i) => {
                if (typeof result === "string")
                    excluded.push({ path: batch[i].rel, reason: result });
                else if (result)
                    files.push(result);
            });
        }
        for (const ent of entries) {
            const abs = path.join(dirAbs, ent.name);
            const rel = relPosix(absRoot, abs);
            if (ent.isSymbolicLink()) {
                excluded.push({ path: rel, reason: "symlink (not followed)" });
                continue;
            }
            if (ent.isDirectory()) {
                if (ALWAYS_SKIP_DIRS.has(ent.name) || matcher.ignores(rel.toLowerCase(), true))
                    continue;
                if (gitignores.ignores(rel, true))
                    continue;
                if (userExcludes.ignores(rel, true)) {
                    excluded.push({ path: rel + "/", reason: "excluded by playermind config" });
                    continue;
                }
                await flush();
                await walk(abs, depth + 1);
                continue;
            }
            if (!ent.isFile())
                continue;
            if (matcher.ignores(rel.toLowerCase(), false)) {
                excluded.push({ path: rel, reason: "sensitive file pattern (never read)" });
                continue;
            }
            if (gitignores.ignores(rel, false))
                continue;
            if (userExcludes.ignores(rel, false)) {
                excluded.push({ path: rel, reason: "excluded by playermind config" });
                continue;
            }
            if (BINARY_PLACE.test(rel)) {
                excluded.push({ path: rel, reason: "binary place/model file (not parsed; use Studio MCP for live data)" });
                continue;
            }
            if (XML_PLACE.test(rel) && !opts.readXml) {
                excluded.push({ path: rel, reason: "XML place/model file (enable readXml to inspect instances)" });
                continue;
            }
            if (bytesHit || limitHit)
                continue;
            const kind = classify(rel, opts.readXml);
            if (!kind) {
                // names of files Rojo syncs as instances (JSON modules, models): listed, never read
                if (isRojoDataFile(rel) && dataFiles.length < 50_000)
                    dataFiles.push(rel);
                continue;
            }
            pending.push({ abs, rel, kind });
            if (pending.length >= 12)
                await flush();
        }
        await flush();
    }
    await walk(absRoot, 0);
    // Detect deletions without asking Git to refresh the working tree or run a filter.
    let missingTracked = false;
    if (opts.tracked) {
        const seen = new Set(files.map((file) => file.path));
        for (const p of opts.tracked.keys()) {
            if (seen.has(p) || !classify(p, opts.readXml) || p.split("/").some((part) => ALWAYS_SKIP_DIRS.has(part)))
                continue;
            if (matcher.ignores(p.toLowerCase(), false) || gitignores.ignores(p, false) || userExcludes.ignores(p, false))
                continue;
            missingTracked = true;
            break;
        }
    }
    return { files, excluded, bytesRead, dataFiles, missingTracked };
}
