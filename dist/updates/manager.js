import { promises as fs } from "node:fs";
import { get } from "node:https";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isInside, readFileNoFollow, readJson, resolveInside, writeJsonAtomic } from "../util/fsSafe.js";
import { sha256 } from "../util/hash.js";
import { ENGINE_VERSION } from "../version.js";
import { manifestLimit, newer, parseManifest, releaseId, stableVersion, verifyRelease } from "./manifest.js";
const origin = "https://raw.githubusercontent.com/kinetixia/PlayerMind/main/";
const manifestName = "updates/runtime.json";
const DAY = 86_400_000;
const download = (file, limit, signal) => new Promise((resolve, reject) => {
    // Requests only use a fixed publisher origin and literal paths from the runtime allowlist.
    const req = get(origin + file, { signal, rejectUnauthorized: true, headers: { "Accept-Encoding": "identity" } }, (res) => {
        if (res.statusCode !== 200 || Number(res.headers["content-length"]) > limit) {
            res.destroy();
            reject(new Error("Update server returned an unexpected response."));
            return;
        }
        const chunks = [];
        let size = 0;
        res.on("data", (chunk) => {
            size += chunk.length;
            if (size > limit)
                res.destroy(new Error("Release file exceeds size limit."));
            else
                chunks.push(chunk);
        });
        res.on("error", reject);
        res.on("end", () => res.complete ? resolve(Buffer.concat(chunks)) : reject(new Error("Incomplete download.")));
    });
    req.on("error", reject);
});
function validSlot(s) {
    return s === undefined || (stableVersion(s?.version) && typeof s.id === "string" && /^[a-f0-9]{64}$/.test(s.id));
}
async function folder(dir, create) {
    if (create)
        await fs.mkdir(dir, { mode: 0o700 }).catch((e) => { if (e.code !== "EEXIST")
            throw e; });
    const stat = await fs.lstat(dir).catch((e) => { if (e.code !== "ENOENT")
        throw e; return null; });
    if (!stat)
        return false;
    if (!stat.isDirectory() || stat.isSymbolicLink() || (process.platform !== "win32" && (stat.mode & 0o022)))
        throw new Error("Unsafe update directory.");
    return true;
}
export class Updates {
    root;
    directory;
    load;
    now;
    offline;
    constructor(root, directory, load = download, now = Date.now, offline = process.env.PLAYERMIND_OFFLINE === "1") {
        this.root = root;
        this.directory = directory;
        this.load = load;
        this.now = now;
        this.offline = offline;
    }
    async prepare(create) {
        return await folder(path.dirname(this.directory), create) && await folder(this.directory, create);
    }
    async read() {
        if (!await this.prepare(false))
            return { enabled: false };
        const state = await readJson(path.join(this.directory, "state.json"), 4096);
        if (state === null)
            return { enabled: false };
        if (typeof state.enabled !== "boolean" || (state.failed !== undefined && typeof state.failed !== "boolean") || !validSlot(state.current) || !validSlot(state.previous) ||
            (state.checked !== undefined && (!Number.isSafeInteger(state.checked) || !Number.isFinite(new Date(state.checked).getTime()))) ||
            (state.latest !== undefined && !stableVersion(state.latest)))
            throw new Error("Invalid update state.");
        return state;
    }
    slot(s) { return path.join(this.directory, s.id); }
    async verify(s) {
        const dir = this.slot(s);
        if (!await folder(dir, false))
            throw new Error("Missing runtime folder.");
        const allowed = new Set([".claude-plugin", "LICENSE", "dist", "manifest.json", "package.json", "skills"]);
        if ((await fs.readdir(dir)).some((name) => !allowed.has(name)))
            throw new Error("Unexpected content in managed release.");
        const manifest = parseManifest(await readFileNoFollow(path.join(dir, "manifest.json"), manifestLimit));
        if (releaseId(manifest) !== s.id || manifest.version !== s.version)
            throw new Error("Unexpected release identifier.");
        await verifyRelease(dir, manifest);
        return dir;
    }
    async selected(state) {
        const warnings = [];
        for (const slot of [state.current, state.previous]) {
            if (!slot || !newer(slot.version, ENGINE_VERSION))
                continue;
            try {
                return { version: slot.version, root: await this.verify(slot), warnings };
            }
            catch {
                warnings.push(`Failed integrity check for ${slot.version}. Using a fallback.`);
            }
        }
        return { version: ENGINE_VERSION, root: this.root, warnings };
    }
    async status() {
        const state = await this.read();
        const active = await this.selected(state);
        return { ...active, bundled: ENGINE_VERSION, enabled: state.enabled, offline: this.offline,
            checked: state.checked === undefined ? null : new Date(state.checked).toISOString(), latest: state.latest ?? null,
            failed: !!state.failed, canRollback: !!state.current && newer(state.current.version, ENGINE_VERSION),
            available: !!state.latest && newer(state.latest, active.version) };
    }
    async install(m, current, signal) {
        const slot = { id: releaseId(m), version: m.version };
        const dest = this.slot(slot);
        const repairing = await folder(dest, false);
        if (repairing && await this.verify(slot).then(() => true, () => false))
            return slot;
        const tmp = await fs.mkdtemp(path.join(this.directory, ".staging-"));
        try {
            // Avoid network requests for unchanged local files. Reuse only identical bytes.
            for (let i = 0; i < m.files.length; i += 6) {
                const batch = await Promise.allSettled(m.files.slice(i, i + 6).map(async (entry) => {
                    signal.throwIfAborted();
                    let bytes = await readFileNoFollow(resolveInside(current, entry.path), entry.bytes).catch(() => null);
                    if (!bytes || sha256(bytes) !== entry.sha256)
                        bytes = await this.load(entry.path, entry.bytes, signal);
                    if (bytes.length !== entry.bytes || sha256(bytes) !== entry.sha256)
                        throw new Error("Release file failed checksum validation.");
                    const target = resolveInside(tmp, entry.path);
                    await fs.mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
                    await fs.writeFile(target, bytes, { flag: "wx", mode: 0o600 });
                }));
                for (const item of batch)
                    if (item.status === "rejected")
                        throw item.reason;
            }
            await writeJsonAtomic(path.join(tmp, "manifest.json"), m, false);
            await verifyRelease(tmp, m);
            // A damaged cache entry must not prevent a verified reinstallation.
            // Keep it for inspection, and only move it once the replacement is ready.
            if (repairing) {
                const backup = path.join(await fs.mkdtemp(path.join(this.directory, ".damaged-")), slot.id);
                await fs.rename(dest, backup);
                try {
                    await fs.rename(tmp, dest);
                }
                catch (error) {
                    await fs.rename(backup, dest);
                    throw error;
                }
            }
            else {
                await fs.rename(tmp, dest);
            }
            return slot;
        }
        catch (e) {
            await fs.rm(tmp, { recursive: true, force: true });
            throw e;
        }
    }
    due(state) {
        const elapsed = this.now() - (state.checked ?? 0);
        return state.enabled && !this.offline && (state.checked === undefined || elapsed < 0 || elapsed >= DAY);
    }
    async run(action) {
        if (action === "status")
            return this.status();
        if (action === "path")
            return this.run("auto").catch(() => this.status());
        if (action === "auto" && !this.due(await this.read()))
            return this.status();
        if (this.offline && (action === "check" || action === "apply"))
            throw new Error("Updates are offline (PLAYERMIND_OFFLINE=1).");
        await this.prepare(true);
        const lock = path.join(this.directory, "writer.lock");
        const stateFile = path.join(this.directory, "state.json");
        const stale = await fs.lstat(lock).catch(() => null);
        if (stale?.isFile() && Date.now() - stale.mtimeMs > 600_000)
            await fs.unlink(lock);
        await fs.writeFile(lock, String(process.pid), { flag: "wx", mode: 0o600 }).catch(() => { throw new Error("Another update is in progress or the update folder is read-only."); });
        try {
            const state = await this.read();
            if (action === "auto" && !this.due(state))
                return this.status();
            if (action === "enable" || action === "disable") {
                state.enabled = action === "enable";
                if (state.enabled)
                    delete state.checked;
            }
            else if (action === "rollback") {
                if (!state.current || !newer(state.current.version, ENGINE_VERSION))
                    throw new Error("No earlier managed version to restore.");
                const previous = state.previous;
                state.current = previous && newer(previous.version, ENGINE_VERSION) && await this.verify(previous).catch(() => null)
                    ? previous : undefined;
                delete state.previous;
                state.enabled = false;
            }
            else {
                const active = await this.selected(state);
                state.checked = this.now();
                try {
                    const m = parseManifest(await this.load(manifestName, manifestLimit, AbortSignal.timeout(3500)));
                    state.latest = m.version;
                    if (action !== "check" && newer(m.version, active.version)) {
                        const installed = await this.install(m, active.root, AbortSignal.timeout(20_000));
                        state.previous = active.root === this.root ? undefined : state.current?.version === active.version ? state.current : state.previous;
                        state.current = installed;
                    }
                    state.failed = false;
                }
                catch {
                    state.failed = true;
                    await writeJsonAtomic(stateFile, state);
                    throw new Error("Release check or installation failed. The existing installation was preserved.");
                }
            }
            await writeJsonAtomic(stateFile, state);
        }
        finally {
            await fs.unlink(lock);
        }
        return this.status();
    }
}
export const bundledRoot = fileURLToPath(new URL("../../", import.meta.url));
export async function updater(project) {
    const root = await fs.realpath(bundledRoot);
    const home = await fs.realpath(os.homedir());
    const base = path.join(home, ".playermind-updates");
    // The original launcher owns the state, including rollback to its bundled engine.
    if (isInside(base, root))
        throw new Error("Run update commands from the original PlayerMind installation.");
    const directory = path.join(base, sha256(root));
    const game = await fs.realpath(project).catch(() => path.resolve(project));
    if ((game !== home && isInside(game, base)) || isInside(base, game))
        throw new Error("Update storage must be outside the game.");
    return new Updates(root, directory);
}
/** Claude Code keeps marketplace plugins in its own cache and replaces them itself. */
export const fromMarketplace = (root) => /[\\/]plugins[\\/]cache[\\/]/.test(root);
export const marketplaceHelp = "Claude Code updates this copy, because it was installed from a marketplace. To make that automatic, run /plugin once, open Marketplaces, choose playermind and select Enable auto-update. New versions then arrive by themselves and work after a restart or /reload-plugins.";
export async function updateCommand(project, command) {
    if (!["status", "path", "enable", "disable", "check", "apply", "rollback"].includes(command)) {
        throw new Error("Use updates status, path, enable, disable, check, apply or rollback.");
    }
    const market = fromMarketplace(bundledRoot);
    if (market && (command === "enable" || command === "apply"))
        throw new Error(marketplaceHelp);
    const state = await (await updater(project)).run(command);
    const lines = [
        `PlayerMind ${state.version} (bundled ${state.bundled}). Automatic updates ${state.enabled ? "on, daily at launch" : "off"}.${state.offline ? " Network disabled." : ""}`,
        `Last check: ${state.checked ?? "never"}. Latest known: ${state.latest ?? "unknown"}.${state.failed ? " Last attempt failed." : ""}`,
        ...(market ? [marketplaceHelp]
            : state.available ? ["A newer version is available. Run playermind updates apply."]
                : state.enabled || state.offline ? [] : ["This is a standalone copy. Run playermind updates enable once, and later versions are fetched and checked by themselves."]),
        ...(state.canRollback ? ["Use playermind updates rollback to restore the previous version and pause automatic updates."] : []),
        ...state.warnings,
    ];
    return { text: command === "path" ? state.root : lines.join("\n"), data: state };
}
/** A newer managed copy of an entry file, or null. Reads local files only and never checks for updates. */
export async function newest(project, entry) {
    const manager = await updater(project);
    const status = await manager.status();
    return status.version === ENGINE_VERSION ? null : import(pathToFileURL(path.join(status.root, "dist", entry + ".js")).href);
}
// The initial checkout remains the recovery path, even if the selected update
// cannot load. Never retry a command that has already started executing.
export async function launch(project, entry, background) {
    let manager;
    try {
        manager = await updater(project);
    }
    catch {
        return {};
    }
    const warn = () => process.stderr.write("[playermind] Update unavailable. Check 'updates status' or run the bundled version.\n");
    try {
        const status = background ? await manager.status() : await manager.run("auto").catch(() => { warn(); return manager.status(); });
        const check = background && status.enabled && !status.offline ? manager.run("auto").catch(warn) : undefined;
        if (status.warnings.length)
            warn();
        if (status.version === ENGINE_VERSION)
            return { check, manager };
        const file = pathToFileURL(path.join(status.root, "dist", entry + ".js"));
        const runtime = await import(file.href).catch(() => { warn(); return null; });
        return { runtime, check, manager };
    }
    catch {
        warn();
        return { manager };
    }
}
