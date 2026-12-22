import { kinds, type Review } from "./economy/costs.js";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { readJson, writeJsonAtomic, writeTextAtomic, exists, isInside, PathSafetyError } from "./util/fsSafe.js";

export const WORKSPACE_DIR = ".playermind";

export interface TestCommand {
  name: string;
  /** argv, never a shell string. First element is the executable. */
  command: string[];
  cwd?: string;
  timeoutSec?: number;
  /** what the command exercises, for matching journeys */
  covers?: string[];
}

export interface PlayerMindConfig {
  version: 1;
  exclude: string[];
  maxFileBytes: number;
  tests: TestCommand[];
  /** how many calls deep a client value is followed through functions (default 6, at most 32) */
  maxCallDepth?: number;
  /** Read instance metadata from Roblox XML exports. */
  readXml?: boolean;
  economyReview?: Review;
  multiplierMode?: "auto" | "highest" | "stack";
  /** Where scripts are read from. auto uses the folder, or Studio when the folder has no Luau. */
  source?: "auto" | "folder" | "studio";
  /** Running the game's code in the simulated Roblox. auto runs it whenever findings are needed. */
  rehearsal?: "auto" | "off";
  /** The Autopilot's look at the running game. auto sends a picture to Claude, numbers keeps it local. */
  view?: { mode?: "auto" | "numbers" | "off"; profile?: string };
}

export const DEFAULT_CONFIG: PlayerMindConfig = {
  version: 1,
  exclude: [],
  maxFileBytes: 1_000_000,
  tests: [],
};

export class ConfigError extends Error {}

export function validateConfig(raw: unknown): PlayerMindConfig {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw new ConfigError("config must be a JSON object");
  const r = raw as Record<string, unknown>;
  const cfg: PlayerMindConfig = { ...DEFAULT_CONFIG, exclude: [], tests: [] };
  if (r.exclude !== undefined) {
    if (!Array.isArray(r.exclude) || !r.exclude.every((x) => typeof x === "string")) throw new ConfigError("exclude must be an array of strings");
    cfg.exclude = r.exclude as string[];
  }
  if (r.maxFileBytes !== undefined) {
    if (typeof r.maxFileBytes !== "number" || !Number.isInteger(r.maxFileBytes) || r.maxFileBytes < 1 || r.maxFileBytes > 20_000_000) throw new ConfigError("maxFileBytes must be a number between 1 and 20000000");
    cfg.maxFileBytes = r.maxFileBytes;
  }
  if (r.maxCallDepth !== undefined) {
    if (typeof r.maxCallDepth !== "number" || !Number.isInteger(r.maxCallDepth) || r.maxCallDepth < 1 || r.maxCallDepth > 32) throw new ConfigError("maxCallDepth must be a whole number between 1 and 32");
    cfg.maxCallDepth = r.maxCallDepth;
  }
  if (r.readXml !== undefined) {
    if (typeof r.readXml !== "boolean") throw new ConfigError("readXml must be a boolean");
    cfg.readXml = r.readXml;
  }
  if (r.economyReview !== undefined) {
    const review = r.economyReview as Review;
    const valid = (s: unknown) => typeof s === "string" && s.length > 0 && s.length <= 240 && !/[\x00-\x1f\x7f]/.test(s);
    const unit = (s: unknown) => s === undefined || (typeof s === "string" && /^[\w -]{1,48}$/.test(s) && !!s.trim());
    if (!review || typeof review !== "object" || Array.isArray(review) || !unit(review.currency) ||
        Object.keys(review).some(k=>k!=="currency" && k!=="costs") ||
        (review.costs !== undefined && (!Array.isArray(review.costs) || review.costs.length>500 ||
          review.costs.some(c=>!c || !valid(c.file) || !valid(c.path) || !kinds.includes(c.kind) || !unit(c.currency) ||
            (c.expectedAmount!==undefined && (!Number.isFinite(c.expectedAmount) || c.expectedAmount<0)) ||
            Object.keys(c).some(k=>!["file","path","kind","currency","expectedAmount"].includes(k))) ||
          new Set(review.costs.map(c=>JSON.stringify([c.file,c.path]))).size !== review.costs.length))) {
      throw new ConfigError("Invalid economyReview. Use unique file and path pairs with a supported kind and optional currency.");
    }
    cfg.economyReview = review;
  }
  if (r.source !== undefined) {
    if (r.source !== "auto" && r.source !== "folder" && r.source !== "studio") throw new ConfigError("source must be auto, folder or studio");
    cfg.source = r.source;
  }
  if (r.rehearsal !== undefined) {
    if (r.rehearsal !== "auto" && r.rehearsal !== "off") throw new ConfigError("rehearsal must be auto or off");
    cfg.rehearsal = r.rehearsal;
  }
  if (r.view !== undefined) {
    const v = r.view as Record<string, unknown>;
    if (!v || typeof v !== "object" || Array.isArray(v) || Object.keys(v).some((k) => k !== "mode" && k !== "profile") || (v.mode !== undefined && !["auto", "numbers", "off"].includes(v.mode as string))) {
      throw new ConfigError('view accepts mode "auto", "numbers" or "off" and a profile id');
    }
    if (v.profile !== undefined) assertSafeId(String(v.profile), "view profile");
    cfg.view = v as PlayerMindConfig["view"];
  }
  if (r.multiplierMode !== undefined) {
    if (r.multiplierMode !== "auto" && r.multiplierMode !== "highest" && r.multiplierMode !== "stack") {
      throw new ConfigError("multiplierMode must be auto, highest or stack");
    }
    cfg.multiplierMode = r.multiplierMode;
  }
  if (r.tests !== undefined) {
    if (!Array.isArray(r.tests)) throw new ConfigError("tests must be an array");
    const names = new Set<string>();
    cfg.tests = r.tests.map((t, i) => {
      if (!t || typeof t !== "object") throw new ConfigError(`tests[${i}] must be an object`);
      const o = t as Record<string, unknown>;
      if (typeof o.name !== "string" || !o.name) throw new ConfigError(`tests[${i}].name is required`);
      if (names.has(o.name) || !o.name.trim() || /[\u0000-\u001f\u007f]/.test(o.name)) throw new ConfigError("Test names must be distinct, printable and nonempty.");
      names.add(o.name);
      if (!Array.isArray(o.command) || o.command.length === 0 || !o.command.every((x) => typeof x === "string" && x.length > 0 && !x.includes("\0"))) {
        throw new ConfigError(`tests[${i}].command must be a non-empty argv array of strings (no shell strings)`);
      }
      const out: TestCommand = { name: o.name, command: o.command as string[] };
      if (o.cwd !== undefined) {
        if (typeof o.cwd !== "string") throw new ConfigError(`tests[${i}].cwd must be a string`);
        out.cwd = o.cwd;
      }
      if (o.timeoutSec !== undefined) {
        if (typeof o.timeoutSec !== "number" || !Number.isFinite(o.timeoutSec) || o.timeoutSec <= 0 || o.timeoutSec > 3600) throw new ConfigError(`tests[${i}].timeoutSec must be 1..3600`);
        out.timeoutSec = o.timeoutSec;
      }
      if (o.covers !== undefined) {
        if (!Array.isArray(o.covers) || !o.covers.every((x) => typeof x === "string")) throw new ConfigError(`tests[${i}].covers must be strings`);
        out.covers = o.covers as string[];
      }
      return out;
    });
  }
  return cfg;
}

export class Workspace {
  readonly root: string;
  readonly dir: string;

  constructor(root: string) {
    this.root = path.resolve(root);
    this.dir = path.join(this.root, WORKSPACE_DIR);
  }

  p(...parts: string[]): string {
    return path.join(this.dir, ...parts);
  }

  async isInitialized(): Promise<boolean> {
    return exists(this.p("config.json"));
  }

  /**
   * Refuse a .playermind/ (or any folder in it) that is a symlink or resolves
   * outside the project, so a hostile checkout can't make PlayerMind write
   * into, or read from, somewhere else on the machine.
   */
  async assertSafe(): Promise<void> {
    const realRoot = await fs.realpath(this.root);
    for (const d of ["", "profiles", "runs", "comparisons", "reports", "imports", "cache", "history", "play"]) {
      const full = this.p(d);
      const st = await fs.lstat(full).catch(() => null);
      if (!st) continue;
      if (st.isSymbolicLink() || !st.isDirectory()) throw new PathSafetyError(`${path.relative(this.root, full) || WORKSPACE_DIR} must be a real folder inside the project, not a link or file`);
      if (!isInside(realRoot, await fs.realpath(full))) throw new PathSafetyError(`${WORKSPACE_DIR} resolves outside the project`);
    }
  }

  /** Creates .playermind/ without touching any existing user file. */
  async init(): Promise<{ created: string[] }> {
    await this.assertSafe();
    const created: string[] = [];
    for (const d of ["", "profiles", "runs", "comparisons", "reports", "imports"]) {
      const full = this.p(d);
      if (!(await exists(full))) {
        await fs.mkdir(full, { recursive: true });
        created.push(path.relative(this.root, full) || WORKSPACE_DIR);
      }
    }
    // Keep everything PlayerMind writes out of the user's git history by default.
    if (!(await exists(this.p(".gitignore")))) {
      await writeTextAtomic(this.p(".gitignore"), "# PlayerMind local data. Remove this file if you want to commit experiments.\n*\n");
      created.push(`${WORKSPACE_DIR}/.gitignore`);
    }
    if (!(await exists(this.p("config.json")))) {
      await writeJsonAtomic(this.p("config.json"), DEFAULT_CONFIG);
      created.push(`${WORKSPACE_DIR}/config.json`);
    }
    return { created };
  }

  async config(): Promise<PlayerMindConfig> {
    const raw = await readJson<unknown>(this.p("config.json"));
    return raw === null ? { ...DEFAULT_CONFIG } : validateConfig(raw);
  }

  async listJson(sub: string): Promise<string[]> {
    try {
      const names = await fs.readdir(this.p(sub));
      return names.filter((n) => n.endsWith(".json")).sort();
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw e;
    }
  }
}

/** Ids we generate or accept from tools must be plain file-name-safe tokens. */
export function assertSafeId(id: string, what = "id"): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(id) || id.includes("..")) throw new ConfigError(`invalid ${what}: ${JSON.stringify(id)}`);
  return id;
}
