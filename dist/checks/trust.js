// Approval for running the creator's own test commands.
//
// .playermind/config.json lives inside the project, so a cloned or downloaded
// project can ship its own "tests". PlayerMind therefore never runs them on
// the strength of the config alone: the exact argv list is hashed, shown to
// the creator, and only runs once that hash is recorded in a trust file kept
// OUTSIDE the project (the user's config directory). If the commands change,
// the hash changes and approval is needed again.
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { readJson, writeJsonAtomic, isInside } from "../util/fsSafe.js";
import { sha256, stableStringify } from "../util/hash.js";
export class TrustError extends Error {
}
export function trustFilePath(env = process.env) {
    if (env.PLAYERMIND_TRUST_FILE)
        return path.resolve(env.PLAYERMIND_TRUST_FILE);
    if (process.platform === "win32" && env.APPDATA)
        return path.join(env.APPDATA, "playermind", "trusted-tests.json");
    const base = env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config");
    return path.join(base, "playermind", "trusted-tests.json");
}
export async function testsHash(root, tests) {
    const realRoot = await fs.realpath(root);
    return sha256(stableStringify({ root: realRoot, tests: tests.map((t) => ({ name: t.name, command: t.command, cwd: t.cwd ?? null })) })).slice(0, 16);
}
async function store(root) {
    const file = trustFilePath();
    const key = await fs.realpath(root);
    if (isInside(key, file))
        throw new TrustError("the trust file must live outside the project");
    const raw = await readJson(file).catch(() => null);
    const data = {};
    if (raw && typeof raw === "object" && !Array.isArray(raw)) {
        for (const [k, v] of Object.entries(raw))
            if (typeof v === "string")
                data[k] = v;
    }
    return { file, data, key };
}
export async function isTrusted(root, tests) {
    if (tests.length === 0)
        return false;
    const { data, key } = await store(root);
    return Object.prototype.hasOwnProperty.call(data, key) && data[key] === (await testsHash(root, tests));
}
export async function trustTests(root, tests, hash) {
    if (tests.length === 0)
        throw new TrustError("there are no test commands in .playermind/config.json to approve");
    const current = await testsHash(root, tests);
    if (hash !== current)
        throw new TrustError(`approval hash does not match the current test commands (current: ${current}). The config may have changed: show the commands to the creator again.`);
    const { file, data, key } = await store(root);
    data[key] = current;
    await writeJsonAtomic(file, data);
}
export function describeCommands(tests) {
    return tests.map((t) => `- ${t.name}: ${JSON.stringify(t.command)}${t.cwd ? ` (in ${t.cwd})` : ""}`).join("\n");
}
