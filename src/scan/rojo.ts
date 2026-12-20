import { toPosix } from "../util/fsSafe.js";

export interface RojoMapping {
  /** posix dir or file path relative to project root */
  fsPath: string;
  /** e.g. ServerScriptService.Server */
  instancePath: string;
}

export interface RojoProject {
  file: string;
  name: string;
  mappings: RojoMapping[];
  errors: string[];
}

interface TreeNode {
  $path?: string | { optional?: string };
  $className?: string;
  [child: string]: unknown;
}

/** Parse a *.project.json. Only reads JSON; never runs Rojo. */
export function parseRojoProject(file: string, text: string): RojoProject {
  const errors: string[] = [];
  let json: { name?: unknown; tree?: unknown };
  try {
    json = JSON.parse(text);
  } catch {
    return { file, name: "?", mappings: [], errors: ["invalid JSON"] };
  }
  if (!json || typeof json !== "object" || Array.isArray(json)) return { file, name: "?", mappings: [], errors: ["expected a project object"] };
  const baseDir = file.includes("/") ? file.slice(0, file.lastIndexOf("/")) : "";
  const mappings: RojoMapping[] = [];
  const walk = (node: unknown, instancePath: string[]) => {
    if (!node || typeof node !== "object") return;
    if (instancePath.length > 128) {
      if (!errors.includes("tree exceeds 128 levels")) errors.push("tree exceeds 128 levels");
      return;
    }
    const n = node as TreeNode;
    const rawPath = typeof n.$path === "string" ? n.$path : n.$path && typeof n.$path === "object" ? n.$path.optional : undefined;
    if (typeof rawPath === "string") {
      const joined = normalizeJoin(baseDir, toPosix(rawPath));
      if (joined === null) errors.push(`$path escapes project: ${rawPath}`);
      else mappings.push({ fsPath: joined, instancePath: instancePath.join(".") });
    }
    for (const [key, child] of Object.entries(n)) {
      if (key.startsWith("$")) continue;
      walk(child, [...instancePath, key]);
    }
  };
  const tree = json.tree as TreeNode | undefined;
  if (!tree) errors.push("missing tree");
  else {
    // The root node is the DataModel (or a model); its children are services.
    const isGame = tree.$className === "DataModel";
    walk(tree, isGame ? [] : [typeof json.name === "string" ? json.name : "Root"]);
  }
  mappings.sort((a, b) => b.fsPath.length - a.fsPath.length);
  return { file, name: typeof json.name === "string" ? json.name : "?", mappings, errors };
}

function normalizeJoin(base: string, rel: string): string | null {
  const parts = (base ? base.split("/") : []).concat(rel.split("/"));
  const out: string[] = [];
  for (const p of parts) {
    if (p === "" || p === ".") continue;
    if (p === "..") {
      if (out.length === 0) return null;
      out.pop();
    } else out.push(p);
  }
  return out.join("/");
}

const SCRIPT_EXT = /\.(server|client)?\.?(luau|lua)$/;
/** Files Rojo turns into instances besides scripts: JSON/TOML modules, models, localization tables, StringValues. */
export const ROJO_DATA_EXT = /\.(model\.json|json|toml|csv|txt|rbxmx|rbxm)$/i;
export function isRojoDataFile(file: string): boolean {
  return ROJO_DATA_EXT.test(file) && !/\.(project|meta)\.json$/i.test(file) && !/(^|\/)(wally|selene|stylua|aftman|rokit|foreman)\.toml$/i.test(file) && !/(^|\/)(package|package-lock|tsconfig)\.json$/i.test(file);
}

export function scriptTypeOf(file: string): "server" | "client" | "module" {
  if (/\.server\.(luau|lua)$/.test(file)) return "server";
  if (/\.client\.(luau|lua)$/.test(file)) return "client";
  return "module";
}

/** Map a project file to its Roblox instance path using the longest matching Rojo mapping. */
export function instancePathFor(file: string, mappings: RojoMapping[]): string | undefined {
  for (const m of mappings) {
    if (file === m.fsPath) return m.instancePath;
    if (!m.fsPath || file.startsWith(m.fsPath + "/")) {
      const rest = file.slice(m.fsPath ? m.fsPath.length + 1 : 0).split("/");
      const last = rest.pop()!;
      const stem = last.replace(SCRIPT_EXT, "").replace(/\.(luau|lua)$/, "").replace(ROJO_DATA_EXT, "");
      if (stem !== "init") rest.push(stem);
      return [m.instancePath, ...rest].filter(Boolean).join(".");
    }
  }
  return undefined;
}

/** The layout `rojo init` generates; used only when no project file exists, and flagged as a guess. */
export const DEFAULT_TEMPLATE_MAPPINGS: RojoMapping[] = [
  { fsPath: "src/server", instancePath: "ServerScriptService.Server" },
  { fsPath: "src/client", instancePath: "StarterPlayer.StarterPlayerScripts.Client" },
  { fsPath: "src/shared", instancePath: "ReplicatedStorage.Shared" },
];

/** Every instance path a file is synced to (a file can sit under several mapped nodes). */
export function allInstancePathsFor(file: string, mappings: RojoMapping[]): string[] {
  const out: string[] = [];
  for (const m of mappings) {
    const one = instancePathFor(file, [m]);
    if (one && !out.includes(one)) out.push(one);
  }
  return out;
}
