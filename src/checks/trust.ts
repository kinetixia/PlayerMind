// Approval for running the creator's own test commands.
//
// .playermind/config.json lives inside the project, so a cloned or downloaded
// project can ship its own "tests". PlayerMind therefore never runs them on
// the strength of the config alone: the exact argv list is hashed, shown to
// the creator, and only runs once that hash is recorded in a trust file kept
// OUTSIDE the project (the user's config directory). If the commands change,
// the hash changes and approval is needed again.

import { setTimeout as wait } from "node:timers/promises";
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
  return sha256(stableStringify({ root: realRoot, tests: tests.map((t) => ({ name: t.name, command: t.command, cwd: t.cwd ?? null, covers: t.covers ?? [], timeoutSec: t.timeoutSec ?? 300 })) })).slice(0, 16);
}

type TrustStore = Record<string, string>;

async function store(root: string): Promise<{ file: string; data: TrustStore; key: string }> {
  const file = trustFilePath();
  const key = await fs.realpath(root);
  if (isInside(key, file)) throw new TrustError("the trust file must live outside the project");
  // Resolve the closest existing parent before reading or creating anything.
  let parent = path.dirname(file);
  while (true) {
    try {
      const resolved = await fs.realpath(parent);
      if (isInside(key, path.resolve(resolved, path.relative(parent, file)))) throw new TrustError("the trust file must live outside the project");
      break;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT" || parent === path.dirname(parent)) throw e;
      parent = path.dirname(parent);
    }
  }
  const raw = await readJson<unknown>(file, 4_000_000);
  if (raw !== null && (typeof raw !== "object" || Array.isArray(raw))) throw new TrustError("Invalid approvals file.");
  const data: TrustStore = Object.create(null);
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
  await changeApproval(root, current);
}

export async function revokeTests(root: string) {
  return changeApproval(root, null);
}

/** Consent for short solo playtests, bound to one published place and kept outside the project. */
const PLAYTEST = "#playtest";
export async function playtestAllowed(root: string, place: string): Promise<boolean> {
  const { data, key } = await store(root);
  return Object.hasOwn(data, key + PLAYTEST) && data[key + PLAYTEST] === place;
}
export async function allowPlaytest(root: string, place: string) { await changeApproval(root, place, PLAYTEST); }
export async function revokePlaytest(root: string) { return changeApproval(root, null, PLAYTEST); }

async function changeApproval(root: string, value: string | null, kind = "") {
  const { file } = await store(root);
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const lock = file + ".lock";
  for (let attempt = 0; ; attempt++) {
    try {
      await fs.writeFile(lock, String(process.pid), { flag: "wx", mode: 0o600 });
      break;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST" || attempt >= 60) throw new TrustError("Cannot lock local approvals file. Check other PlayerMind processes.");
      await wait(25);
    }
  }
  try {
    const { data, key: folder } = await store(root);
    const key = folder + kind;
    const existed = Object.hasOwn(data, key);
    if (value) data[key] = value;
    else delete data[key];
    if (value || existed) await writeJsonAtomic(file, data);
    return existed;
  } finally {
    await fs.unlink(lock);
  }
}

/**
 * What the creator is asked to approve: each command exactly as it will run, where it runs, and
 * under which limits. The approval hash covers name, argv and folder; including journey coverage and the time limit.
 */
export function describeCommands(tests: TestCommand[]): string {
  const lines = tests.map((t) => `- ${t.name}: ${JSON.stringify(t.command)} in ${t.cwd ? JSON.stringify(t.cwd) : "the project folder"}, stopped after ${t.timeoutSec ?? 300} s. Scenarios: ${JSON.stringify(t.covers ?? [])}`);
  lines.push("  Runs as your user, without a shell, with a minimal environment (PATH, HOME, TEMP and similar; no API keys or tokens). Output is cut to the last 40 lines and credentials in it are redacted. It is NOT a sandbox: the command can read and write anything your user can.");
  return lines.join("\n");
}
