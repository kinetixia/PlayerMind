// Files eligible for the stable runtime. Nothing under a game workspace is packaged.
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { readFileNoFollow, resolveInside } from "../util/fsSafe.js";
import { sha256, stableStringify } from "../util/hash.js";
const required = ["package.json", "LICENSE", "assets/icon.png", ".claude-plugin/plugin.json", ".claude-plugin/marketplace.json",
    "dist/cli.js", "dist/mcp/server.js", "dist/version.js", "skills/start/SKILL.md"];
export const manifestLimit = 100_000;
const maxFile = 1_000_000;
const maxTotal = 8_000_000;
const allowed = /^(?:dist\/(?:[\w-]+\/)*[\w-]+\.js|skills\/[\w-]+\/(?:SKILL\.md|references\/[\w-]+\.md))$/;
export function stableVersion(v) {
    return typeof v === "string" && /^(?:0|[1-9]\d{0,6})(?:\.(?:0|[1-9]\d{0,6})){2}$/.test(v);
}
export function newer(a, b) {
    if (!stableVersion(a) || !stableVersion(b))
        throw new Error("Expected a stable version.");
    const parts = b.split(".").map(Number);
    for (const [i, n] of a.split(".").map(Number).entries())
        if (n !== parts[i])
            return n > parts[i];
    return false;
}
export function parseManifest(bytes) {
    if (bytes.length > manifestLimit)
        throw new Error("Manifest is too large.");
    const m = JSON.parse(bytes.toString("utf8"));
    if (m?.format !== 1 || m.name !== "playermind" || !stableVersion(m.version) || !Array.isArray(m.files) || m.files.length > 256) {
        throw new Error("Unsupported release manifest.");
    }
    const names = new Set();
    let total = 0;
    for (const f of m.files) {
        const name = f?.path;
        if (typeof name !== "string" || name.length > 180 || (!allowed.test(name) && !required.includes(name)) ||
            /(?:^|\/)(?:con|nul|prn|aux|com\d|lpt\d)(?:[./]|$)/i.test(name) || names.has(name.toLowerCase()) ||
            !Number.isSafeInteger(f.bytes) || f.bytes < 1 || f.bytes > maxFile || typeof f.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(f.sha256)) {
            throw new Error("Invalid or duplicate release entry.");
        }
        names.add(name.toLowerCase());
        total += f.bytes;
    }
    if (total > maxTotal || required.some((name) => !m.files.some((f) => f.path === name)))
        throw new Error("Incomplete or oversized release.");
    return m;
}
export async function collectManifest(root, version) {
    const files = [];
    const paths = [];
    async function visit(name) {
        if (name.length > 180 || paths.length >= 256)
            throw new Error("Runtime exceeds packaging limits.");
        const file = resolveInside(root, name);
        const stat = await fs.lstat(file);
        if (stat.isDirectory()) {
            for (const child of (await fs.readdir(file)).sort())
                await visit(name + "/" + child);
            return;
        }
        if (!stat.isFile() || (!allowed.test(name) && !required.includes(name)))
            throw new Error("Unexpected file in plugin runtime.");
        paths.push(name);
    }
    for (const name of [".claude-plugin", "LICENSE", "assets", "dist", "package.json", "skills"])
        await visit(name);
    const names = new Set(paths);
    for (let i = 0; i < paths.length; i += 10) {
        files.push(...await Promise.all(paths.slice(i, i + 10).map(async (name) => {
            const bytes = await readFileNoFollow(resolveInside(root, name), maxFile);
            if (name.endsWith(".js")) {
                // TypeScript emits single-line static imports. Check their targets
                // before selecting a release, without executing the downloaded code.
                for (const m of bytes.toString("utf8").matchAll(/^(?:import|export) (?:[^\n]*? from )?["'](\.[^"']+)["']/gm)) {
                    const dep = path.posix.join(path.posix.dirname(name), m[1]);
                    if (!names.has(dep))
                        throw new Error("Missing runtime dependency.");
                }
            }
            return { path: name, bytes: bytes.length, sha256: sha256(bytes) };
        })));
    }
    return parseManifest(Buffer.from(JSON.stringify({ format: 1, name: "playermind", version, files })));
}
export const releaseId = (manifest) => sha256(stableStringify(manifest));
export async function verifyRelease(root, expected) {
    const actual = await collectManifest(root, expected.version);
    if (releaseId(actual) !== releaseId(expected))
        throw new Error("Runtime files differ from the manifest.");
    const json = async (file) => JSON.parse((await readFileNoFollow(path.join(root, file), maxFile)).toString("utf8"));
    const pkg = await json("package.json");
    const plugin = await json(".claude-plugin/plugin.json");
    const market = await json(".claude-plugin/marketplace.json");
    const versionSource = (await readFileNoFollow(path.join(root, "dist/version.js"), maxFile)).toString("utf8");
    const server = plugin.mcpServers?.playermind;
    if (pkg.name !== "roblox-playermind" || pkg.type !== "module" || plugin.name !== "playermind" || market.plugins?.[0]?.name !== "playermind" ||
        [pkg.version, plugin.version, market.plugins[0].version].some((v) => v !== expected.version) ||
        !versionSource.includes(`export const ENGINE_VERSION = "${expected.version}";`) ||
        Object.keys(plugin.mcpServers ?? {}).length !== 1 || Object.keys(server ?? {}).some((k) => k !== "command" && k !== "args") ||
        server?.command !== "node" || !Array.isArray(server.args) || server.args.length !== 1 ||
        server.args[0] !== "${CLAUDE_PLUGIN_ROOT}/dist/mcp/server.js" || plugin.hooks !== undefined ||
        market.plugins.length !== 1 || market.plugins[0].source !== "./") {
        throw new Error("Inconsistent runtime metadata.");
    }
}
