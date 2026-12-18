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
import type { TestCommand } from "../workspace.js";
import { readJson, writeJsonAtomic, isInside } from "../util/fsSafe.js";
import { sha256, stableStringify } from "../util/hash.js";

export class TrustError extends Error {}

export function trustFilePath(env: NodeJS.ProcessEnv = process.env): string {
  if (env.PLAYERMIND_TRUST_FILE) return path.resolve(env.PLAYERMIND_TRUST_FILE);
  if (process.platform === "win32" && env.APPDATA) return path.join(env.APPDATA, "playermind", "trusted-tests.json");
  const base = env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config");
  return path.join(base, "playermind", "trusted-tests.json");
}

export async function testsHash(root: string, tests: TestCommand[]): Promise<string> {
  const realRoot = await fs.realpath(root);
  return sha256(stableStringify({ root: realRoot, tests: tests.map((t) => ({ name: t.name, command: t.command, cwd: t.cwd ?? null })) })).slice(0, 16);
}

type TrustStore = Record<string, string>;

async function store(root: string): Promise<{ file: string; data: TrustStore; key: string }> {
  const file = trustFilePath();
  const key = await fs.realpath(root);
  if (isInside(key, file)) throw new TrustError("the trust file must live outside the project");
  const raw = await readJson<unknown>(file).catch(() => null);
  const data: TrustStore = {};
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) if (typeof v === "string") data[k] = v;
  }
  return { file, data, key };
}

export async function isTrusted(root: string, tests: TestCommand[]): Promise<boolean> {
  if (tests.length === 0) return false;
  const { data, key } = await store(root);
  return Object.prototype.hasOwnProperty.call(data, key) && data[key] === (await testsHash(root, tests));
}

export async function trustTests(root: string, tests: TestCommand[], hash: string): Promise<void> {
  if (tests.length === 0) throw new TrustError("there are no test commands in .playermind/config.json to approve");
  const current = await testsHash(root, tests);
  if (hash !== current) throw new TrustError(`approval hash does not match the current test commands (current: ${current}). The config may have changed: show the commands to the creator again.`);
  const { file, data, key } = await store(root);
  data[key] = current;
  await writeJsonAtomic(file, data);
}

/**
 * What the creator is asked to approve: each command exactly as it will run, where it runs, and
 * under which limits. The approval hash covers name, argv and folder; the timeout is shown but a
 * change to it alone doesn't need a new approval (it limits a run, it grants nothing).
 */
export function describeCommands(tests: TestCommand[]): string {
  const lines = tests.map((t) => `- ${t.name}: ${JSON.stringify(t.command)} in ${t.cwd ? JSON.stringify(t.cwd) : "the project folder"}, stopped after ${t.timeoutSec ?? 300} s`);
  lines.push("  Runs as your user, without a shell, with a minimal environment (PATH, HOME, TEMP and similar; no API keys or tokens). Output is cut to the last 40 lines and credentials in it are redacted. It is NOT a sandbox: the command can read and write anything your user can.");
  return lines.join("\n");
}
