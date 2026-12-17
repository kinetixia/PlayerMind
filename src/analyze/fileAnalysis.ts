// Per-file deterministic analysis of a Luau script. Pure function of the
// file text + its instance path, so results can be cached by content hash.
// Nothing here executes project code.

import { tokenize, Token, parseLuauNumber } from "../luau/lexer.js";
import { extractModuleConstants, flatten, LuauValue } from "../luau/table.js";
import type { Mechanic, MechanicKind, Confidence, EpistemicStatus, SourceRef } from "../types.js";

export interface RawRequire {
  line: number;
  expression: string;
  /** resolved absolute instance segments, or null if dynamic */
  segments: string[] | null;
  /** true when the path started at `script` (needs this file's instance path) */
  relative: boolean;
  /** the path uses WaitForChild: the author expects the target may appear at run time */
  waits?: boolean;
}

export interface RemoteHandler {
  remote: string;
  line: number;
  endLine: number;
  params: string[];
  /** client params that flow into currency/state writes without validation */
  unvalidatedWrites: { param: string; line: number }[];
  grantsReward: boolean;
  hasCooldown: boolean;
  validatesTypes: boolean;
}

export interface EconomyCandidate {
  role: "cost" | "reward" | "passive" | "start";
  path: string; // config path or code description
  name: string;
  value: number;
  line: number;
  confidence: Confidence;
  method: string;
}

export interface FileFacts {
  /** memory: the file only uses MemoryStoreService (temporary data), not DataStores */
  dataStoreCalls: { method: string; line: number; protected: boolean; memory?: boolean; fn?: string; selfCall?: boolean }[];
  /** names of functions handed to pcall/xpcall (pcall(io.readV1) -> readV1) */
  pcallTargets?: string[];
  /** simple name aliases: local writer = defaultWriter */
  nameAliases?: [string, string][];
  usesMemoryStore?: boolean;
  usesDataStoreService: boolean;
  usesSessionLibrary: boolean; // ProfileService / ProfileStore / DataStore2 etc.
  bindToClose: boolean;
  playerRemoving: boolean;
  playerAdded: boolean;
  remotesCreated: string[];
  /** named: the remote's real name is known (string literal or a resolved variable), not just a variable name */
  remotesFiredFromClient: { name: string; line: number; named?: boolean }[];
  remotesHandledOnServer: string[];
  remotesFiredToClient: string[];
  remotesListenedOnClient: string[];
  remoteHandlers: RemoteHandler[];
  waitForChild: { name: string; line: number }[];
  promptsProductPurchase: number[];
  processReceipt: boolean;
  feedbackSignals: { kind: string; line: number }[];
  tutorialSignals: { kind: string; line: number }[];
  leaderstatsLine: number | null;
  /** string literals that look like credentials; the value itself is never stored */
  hardcodedSecrets: { kind: string; line: number }[];
  /** distinct short string literals, used to see whether server code mentions a remote by name (wrappers like Net.Connect("X")) */
  strings: string[];
}

export interface FileAnalysis {
  path: string;
  /** vendored third-party library (ProfileStore, ProfileService, a Vendor/ folder): not the creator's code */
  library?: boolean;
  scriptType: "server" | "client" | "module" | "unknown";
  mechanics: Mechanic[];
  requires: RawRequire[];
  economy: EconomyCandidate[];
  facts: FileFacts;
}

const CURRENCY_NAME = /^(coins?|cash|money|gems?|gold|diamonds?|bucks|points|tokens?|credits?|crystals?|shards?|souls|energy|strength|power)$/i;
const PROGRESS_STAT = /^(stage|level|lvl|wins?|kills?|rebirths?|xp|exp|eggs? ?hatched|steps|deaths)$/i;

const KEYWORD_KINDS: { re: RegExp; kind: MechanicKind; label: string }[] = [
  { re: /checkpoint|respawnlocation|spawnlocation/i, kind: "checkpoint", label: "checkpoints" },
  { re: /\b(kill ?brick|lava|killpart|deadly)\b|killbrick|killpart/i, kind: "hazard", label: "hazards" },
  { re: /intermission|round(s|state|status|time|length)?\b|^round/i, kind: "round", label: "round loop" },
  { re: /\bteams?\b|^teams$/i, kind: "team", label: "teams" },
  { re: /^(buy|purchase)|shop|merchant|storefront|^vendor/i, kind: "shop", label: "shop" },
  { re: /upgrade|rebirth|multiplier/i, kind: "upgrade", label: "upgrades" },
  { re: /inventory|backpack|equip|unequip|hotbar/i, kind: "inventory", label: "inventory" },
  { re: /\bpets?\b|^pets?|pets?$/i, kind: "pet", label: "pets" },
  { re: /\beggs?\b|^eggs?|hatch/i, kind: "egg", label: "eggs / hatching" },
  { re: /island|zone|world\d|area\d|portal/i, kind: "zone", label: "zones / islands" },
  { re: /[Qq]uest|(^|_)[Mm]issions?|Mission|[Oo]bjective|[Aa]chievement/, kind: "quest", label: "quests" },
  { re: /tutorial|onboard|hint|guide ?arrow|walkthrough|firsttime|first_time|newplayer/i, kind: "tutorial", label: "tutorial / hints" },
  { re: /dropper|conveyor|collector|oreprocessor/i, kind: "tycoon-dropper", label: "droppers / collectors" },
  { re: /tycoon|plot|claim ?pad|ownership/i, kind: "tycoon-button", label: "tycoon plots / buttons" },
];

const SECRET_NAME = /api[_-]?key|apikey|secret|token|password|passwd|webhook|cookie|bearer|authorization/i;

/** What kind of credential a string literal looks like, or null. Never returns the value. */
export function secretKind(value: string, toks: Token[], i: number): string | null {
  if (/^https:\/\/(?:ptb\.|canary\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[\w-]{20,}/.test(value)) return "Discord webhook URL";
  if (value.includes("_|WARNING:-DO-NOT-SHARE-THIS")) return ".ROBLOSECURITY cookie";
  if (/^gh[pousr]_[A-Za-z0-9]{20,}$/.test(value)) return "GitHub token";
  if (/^AKIA[0-9A-Z]{16}$/.test(value)) return "AWS access key";
  if (/^sk-[A-Za-z0-9_-]{20,}$/.test(value)) return "API secret key";
  if (/^xox[abposr]-[A-Za-z0-9-]{10,}$/.test(value)) return "Slack token";
  // name = "..." or ["x-api-key"] = "..." with a long, placeholder-free value
  // generic: long, random-looking (letters AND digits), not a URL or asset id, not a placeholder
  if (value.length >= 20 && !/\s/.test(value) && /[A-Za-z]/.test(value) && /\d/.test(value) && !value.includes("://") && !/^(your|my|insert|replace|todo|xxx|<|\$\{)/i.test(value) && !/^(.)\1+$/.test(value)) {
    for (let k = i - 1; k >= Math.max(0, i - 4); k--) {
      const p = toks[k]!;
      if (p.type === "op" && !["=", "[", "]", ":", "("].includes(p.value)) break;
      if ((p.type === "name" || p.type === "string") && SECRET_NAME.test(p.value)) return "hard-coded credential";
    }
  }
  return null;
}

function mech(kind: MechanicKind, name: string, file: string, instancePath: string | undefined, lineStart: number, lineEnd: number, method: string, confidence: Confidence, status: EpistemicStatus, detail?: string): Mechanic {
  const src: SourceRef = { file, lineStart, lineEnd };
  if (instancePath) src.instancePath = instancePath;
  const m: Mechanic = {
    id: `${kind}:${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}:${file}`,
    kind,
    name,
    provenance: { sources: [src], method, confidence, status },
  };
  if (detail) m.detail = detail;
  return m;
}

function isOp(t: Token | undefined, v: string): boolean {
  return !!t && t.type === "op" && t.value === v;
}
function isName(t: Token | undefined, v?: string): boolean {
  return !!t && t.type === "name" && (v === undefined || t.value === v);
}

/** Find index of the token that closes the block opened at `start` (a `function` keyword). */
function blockEnd(toks: Token[], start: number): number {
  let depth = 0;
  for (let i = start; i < toks.length; i++) {
    const t = toks[i]!;
    if (t.type !== "keyword") continue;
    if (t.value === "function" || t.value === "do" || t.value === "then" || t.value === "repeat") depth++;
    else if (t.value === "elseif") depth--;
    else if (t.value === "end" || t.value === "until") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return toks.length - 1;
}

/**
 * Is the call at idx protected? True when a pcall/xpcall is on the same
 * statement line, or when any enclosing function is an anonymous function
 * passed as an argument (pcall(function() ... end), or a retry/safe-call
 * helper like attempt(function() ... end)).
 */
function lineHasPcall(toks: Token[], idx: number): boolean {
  const line = toks[idx]!.line;
  for (let j = idx - 1; j >= 0 && toks[j]!.line >= line; j--) {
    if (isName(toks[j], "pcall") || isName(toks[j], "xpcall")) return true;
  }
  let depth = 0;
  for (let j = idx - 1; j >= Math.max(0, idx - 20_000); j--) {
    const t = toks[j]!;
    if (t.type !== "keyword") continue;
    if (t.value === "end" || t.value === "until") depth++;
    else if (t.value === "function" || t.value === "do" || t.value === "if" || t.value === "repeat") {
      if (depth > 0) {
        depth--;
        continue;
      }
      // an enclosing block: is it an anonymous function handed to a protecting call?
      if (t.value === "function" && (isOp(toks[j - 1], "(") || isOp(toks[j - 1], ","))) {
        const callee = calleeOfArgument(toks, j - 1);
        if (callee !== null && !NOT_PROTECTING.has(callee)) return true;
      }
    }
  }
  return false;
}

// Calls that take a function but don't catch its errors. Any other callee
// (pcall, xpcall, or a project's own retry/safe-call helper) counts as protecting.
const NOT_PROTECTING = new Set([
  "Connect", "ConnectParallel", "Once", "Wait", "spawn", "defer", "delay", "wrap", "create", "resume",
  "sort", "foreach", "foreachi", "map", "filter", "forEach", "BindToClose", "BindToRenderStep", "OnInvoke",
  "SetCallback", "SetCore", "GetPropertyChangedSignal",
]);

/** Name of the function being called, given the index of the "(" or "," just before an argument. */
function calleeOfArgument(toks: Token[], k: number): string | null {
  let depth = 0;
  for (let j = k; j >= Math.max(0, k - 2000); j--) {
    const t = toks[j]!;
    if (isOp(t, ")") || isOp(t, "}") || isOp(t, "]")) depth++;
    else if (isOp(t, "(") || isOp(t, "{") || isOp(t, "[")) {
      if (depth > 0) {
        depth--;
        continue;
      }
      if (!isOp(t, "(")) return null; // inside a table constructor, not a call
      const callee = toks[j - 1];
      return callee && callee.type === "name" ? callee.value : null;
    }
  }
  return null;
}

/** Name of the nearest named function around idx (local function f / function A.b / f = function), if any. */
function enclosingFunctionName(toks: Token[], idx: number): string | undefined {
  let depth = 0;
  for (let j = idx - 1; j >= Math.max(0, idx - 20_000); j--) {
    const t = toks[j]!;
    if (t.type !== "keyword") continue;
    if (t.value === "end" || t.value === "until") depth++;
    else if (t.value === "function" || t.value === "do" || t.value === "if" || t.value === "repeat") {
      if (depth > 0) {
        depth--;
        continue;
      }
      if (t.value !== "function") continue;
      if (isName(toks[j + 1])) {
        let k = j + 1;
        let last = toks[k]!.value;
        while ((isOp(toks[k + 1], ".") || isOp(toks[k + 1], ":")) && isName(toks[k + 2])) {
          k += 2;
          last = toks[k]!.value;
        }
        return last;
      }
      if (isOp(toks[j - 1], "=") && isName(toks[j - 2])) return toks[j - 2]!.value;
    }
  }
  return undefined;
}

const LIBRARY_FILE = /(^|\/)(ProfileStore|ProfileService|DataStore2|Lapis|DocumentService|Quicksave|SuphisDataStoreModule|DataKeep)(\.[a-z]+)?\.(luau|lua)$|(^|\/)(vendor|Vendor|_Index|lib\/external)\//;

/** HttpService:GetAsync(url) is a web request, not a DataStore call. */
function receiverIsHttp(toks: Token[], colonIdx: number, aliases: Map<string, { segments: string[]; relative: boolean }>): boolean {
  const prev = toks[colonIdx - 1];
  if (isName(prev, "HttpService")) return true;
  if (isName(prev) && aliases.get(prev!.value)?.segments.at(-1) === "HttpService") return true;
  return isOp(prev, ")") && toks[colonIdx - 2]?.type === "string" && toks[colonIdx - 2]!.value === "HttpService";
}

/** `function Store:GetAsync(` is a method definition, not a call. */
function isMethodDefinition(toks: Token[], colonIdx: number): boolean {
  let j = colonIdx - 1;
  while (j >= 0 && isName(toks[j])) {
    if (isOp(toks[j - 1], ".")) j -= 2;
    else break;
  }
  const before = toks[j - 1];
  return !!before && before.type === "keyword" && before.value === "function";
}

export function analyzeLuauFile(file: string, text: string, scriptType: FileAnalysis["scriptType"], instancePath?: string): FileAnalysis {
  const toks = tokenize(text);
  const mechanics: Mechanic[] = [];
  const requires: RawRequire[] = [];
  const economy: EconomyCandidate[] = [];
  const facts: FileFacts = {
    dataStoreCalls: [],
    usesDataStoreService: false,
    usesSessionLibrary: false,
    bindToClose: false,
    playerRemoving: false,
    playerAdded: false,
    remotesCreated: [],
    remotesFiredFromClient: [],
    remotesHandledOnServer: [],
    remotesFiredToClient: [],
    remotesListenedOnClient: [],
    remoteHandlers: [],
    waitForChild: [],
    promptsProductPurchase: [],
    processReceipt: false,
    feedbackSignals: [],
    tutorialSignals: [],
    leaderstatsLine: null,
    hardcodedSecrets: [],
    strings: [],
  };
  const stringSet = new Set<string>();
  const pcallTargets = new Set<string>();
  const nameAliases: [string, string][] = [];
  const add = (m: Mechanic) => {
    if (!mechanics.some((x) => x.id === m.id)) mechanics.push(m);
  };

  // local name -> absolute instance segments (services and aliases)
  // relative aliases keep their "<script>"/"<parent>" segments (script.Parent:WaitForChild("X"))
  const aliases = new Map<string, { segments: string[]; relative: boolean }>();
  // local var -> Instance.new class
  const instanceVars = new Map<string, string>();
  // local var -> leaderstat name (after .Name = "X")
  const statVars = new Map<string, string>();
  // local var -> remote instance name (Instance.new + .Name, or :WaitForChild("X"))
  const remoteVars = new Map<string, string>();
  const remoteName = (n: string | null) => (n ? remoteVars.get(n) ?? n : n);
  const keywordHits = new Map<MechanicKind, { label: string; first: number; last: number; terms: Set<string> }>();

  const noteKeyword = (word: string, line: number) => {
    for (const k of KEYWORD_KINDS) {
      if (k.re.test(word)) {
        const hit = keywordHits.get(k.kind) ?? { label: k.label, first: line, last: line, terms: new Set<string>() };
        hit.last = Math.max(hit.last, line);
        hit.first = Math.min(hit.first, line);
        if (hit.terms.size < 6) hit.terms.add(word);
        keywordHits.set(k.kind, hit);
      }
    }
  };

  /** Parse an instance path expression starting at i; returns segments + next index. */
  const parsePathExpr = (i: number): { segments: string[] | null; relative: boolean; next: number; text: string } => {
    const start = i;
    let segments: string[] | null = [];
    let relative = false;
    const t = toks[i];
    if (isName(t, "script")) {
      relative = true;
      segments = ["<script>"];
      i++;
    } else if (isName(t, "game")) {
      i++;
    } else if (isName(t) && aliases.has(t!.value)) {
      const a = aliases.get(t!.value)!;
      relative = a.relative;
      segments = [...a.segments];
      i++;
    } else {
      // unknown base: walk past it
      i++;
      segments = null;
    }
    for (;;) {
      if (isOp(toks[i], ".") && isName(toks[i + 1])) {
        const f = toks[i + 1]!.value;
        if (segments) {
          if (f === "Parent") segments.push("<parent>");
          else segments.push(f);
        }
        i += 2;
      } else if (isOp(toks[i], ":") && isName(toks[i + 1]) && isOp(toks[i + 2], "(")) {
        const method = toks[i + 1]!.value;
        const arg = toks[i + 3];
        if ((method === "WaitForChild" || method === "FindFirstChild" || method === "GetService" || method === "FindService") && arg?.type === "string") {
          if (segments) segments.push(arg.value);
          if (method === "WaitForChild" && scriptType !== "unknown") facts.waitForChild.push({ name: arg.value, line: arg.line });
          // skip to closing paren
          let d = 0;
          let j = i + 2;
          do {
            if (isOp(toks[j], "(")) d++;
            else if (isOp(toks[j], ")")) d--;
            j++;
          } while (d > 0 && j < toks.length);
          i = j;
        } else break;
      } else if (isOp(toks[i], "[") && toks[i + 1]?.type === "string" && isOp(toks[i + 2], "]")) {
        if (segments) segments.push(toks[i + 1]!.value);
        i += 3;
      } else break;
    }
    const text = toks.slice(start, i).map((x) => (x.type === "string" ? JSON.stringify(x.value) : x.value)).join("");
    return { segments, relative, next: i, text };
  };

  for (let i = 0; i < toks.length; i++) {
    const t = toks[i]!;

    // keyword notes from identifiers and short strings
    if (t.type === "name" && !(t.value === "task" && isOp(toks[i + 1], "."))) noteKeyword(t.value, t.line);
    if (t.type === "string" && t.value.length <= 40) noteKeyword(t.value, t.line);
    if (t.type === "string" && t.value.length > 0 && t.value.length <= 64 && stringSet.size < 5000) stringSet.add(t.value);
    if ((isName(t, "pcall") || isName(t, "xpcall")) && isOp(toks[i + 1], "(") && isName(toks[i + 2])) {
      let k = i + 2;
      let last = toks[k]!.value;
      while ((isOp(toks[k + 1], ".") || isOp(toks[k + 1], ":")) && isName(toks[k + 2])) {
        k += 2;
        last = toks[k]!.value;
      }
      if (isOp(toks[k + 1], ",") || isOp(toks[k + 1], ")")) pcallTargets.add(last);
    }
    if (isName(t) && isOp(toks[i + 1], "=") && !isOp(toks[i - 1], ".") && isName(toks[i + 2])) {
      // A = B   or   A = B or C
      const names: string[] = [];
      let k = i + 2;
      while (isName(toks[k]) && names.length < 4) {
        names.push(toks[k]!.value);
        if (toks[k + 1]?.type === "keyword" && toks[k + 1]!.value === "or" && isName(toks[k + 2])) k += 2;
        else break;
      }
      const after = toks[k + 1];
      if (!after || after.type === "eof" || after.type === "name" || (after.type === "keyword" && after.value !== "and" && after.value !== "or")) for (const n of names) nameAliases.push([t.value, n]);
    }
    if (t.type === "string" && t.value.length >= 12) {
      const kind = secretKind(t.value, toks, i);
      if (kind && !facts.hardcodedSecrets.some((x) => x.line === t.line)) facts.hardcodedSecrets.push({ kind, line: t.line });
    }

    // local X = game:GetService("Y") / local X = <path>
    if (t.type === "keyword" && t.value === "local" && isName(toks[i + 1]) && isOp(toks[i + 2], "=")) {
      const name = toks[i + 1]!.value;
      const rhs = toks[i + 3];
      if (isName(rhs, "game") || isName(rhs, "script") || (isName(rhs) && aliases.has(rhs!.value))) {
        const p = parsePathExpr(i + 3);
        const lastTok = toks[p.next - 2];
        if (isOp(toks[p.next - 1], ")") && lastTok?.type === "string") remoteVars.set(name, lastTok.value);
        // Only a plain path expression makes an alias: "local f = a and a:FindFirstChild(x)"
        // or "local c = folder:Clone()" must not.
        const after = toks[p.next];
        const endsStatement = !after || after.type === "eof" || after.type === "name" || (after.type === "op" && after.value === ";") || (after.type === "keyword" && !["and", "or", "not"].includes(after.value));
        if (p.segments && endsStatement) aliases.set(name, { segments: p.segments, relative: p.relative });
        else aliases.delete(name);
      }
      if (isName(rhs, "Instance") && isOp(toks[i + 4], ".") && isName(toks[i + 5], "new") && toks[i + 7]?.type === "string") {
        instanceVars.set(name, toks[i + 7]!.value);
        const cls = toks[i + 7]!.value;
        if (cls === "RemoteEvent" || cls === "RemoteFunction" || cls === "UnreliableRemoteEvent") {
          // name assigned later via .Name
        }
        if (cls === "Folder" && isOp(toks[i + 8], ",") === false) {
          /* leaderstats folder detected through its name string */
        }
      }
    }

    // require(...)
    if (isName(t, "require") && isOp(toks[i + 1], "(")) {
      const argTok = toks[i + 2];
      if (argTok?.type === "number") {
        requires.push({ line: t.line, expression: `require(${argTok.value})`, segments: null, relative: false });
      } else {
        const p = parsePathExpr(i + 2);
        const closed = isOp(toks[p.next], ")");
        // require(ref.Value) follows an ObjectValue: the target is only known at run time
        const viaValue = p.segments !== null && p.segments[p.segments.length - 1] === "Value";
        requires.push({ line: t.line, expression: `require(${p.text}${closed ? ")" : "...)"}`, segments: closed && !viaValue ? p.segments : null, relative: p.relative, ...(p.text.includes("WaitForChild") ? { waits: true } : {}) });
        const last = p.segments?.[p.segments.length - 1];
        if (last && /profileservice|profilestore|datastore2|suphisdatastore|lapis|documentservice/i.test(last)) facts.usesSessionLibrary = true;
      }
    }

    // X.Name = "..."
    if (isName(t) && isOp(toks[i + 1], ".") && isName(toks[i + 2], "Name") && isOp(toks[i + 3], "=") && toks[i + 4]?.type === "string") {
      const v = t.value;
      const nm = toks[i + 4]!.value;
      const cls = instanceVars.get(v);
      if (cls === "RemoteEvent" || cls === "RemoteFunction" || cls === "UnreliableRemoteEvent") {
        facts.remotesCreated.push(nm);
        remoteVars.set(v, nm);
        add(mech("remote", nm, file, instancePath, t.line, t.line, "luau:Instance.new-remote", "high", "confirmed", cls));
      }
      if (cls && /^(IntValue|NumberValue|StringValue)$/.test(cls)) {
        statVars.set(v, nm);
      }
      if (nm === "leaderstats") facts.leaderstatsLine = t.line;
    }
    if (t.type === "string" && t.value === "leaderstats" && facts.leaderstatsLine === null) facts.leaderstatsLine = t.line;

    // stat.Value = N  (starting amount)
    if (isName(t) && statVars.has(t.value) && isOp(toks[i + 1], ".") && isName(toks[i + 2], "Value") && isOp(toks[i + 3], "=") && toks[i + 4]?.type === "number" && !isOp(toks[i + 5], "+")) {
      const v = parseLuauNumber(toks[i + 4]!.value);
      const statName = statVars.get(t.value)!;
      if (v !== null && CURRENCY_NAME.test(statName)) economy.push({ role: "start", path: `leaderstats.${statName}`, name: statName, value: v, line: t.line, confidence: "high", method: "luau:leaderstat-initial-value" });
    }

    // X.Value = X.Value + N  |  X.Value += N   (reward per action, inferred)
    if (isName(t) && isOp(toks[i + 1], ".") && isName(toks[i + 2], "Value")) {
      let numTok: Token | undefined;
      if (isOp(toks[i + 3], "+=") && toks[i + 4]?.type === "number") numTok = toks[i + 4];
      if (isOp(toks[i + 3], "=") && isName(toks[i + 4], t.value) && isOp(toks[i + 5], ".") && isName(toks[i + 6], "Value") && isOp(toks[i + 7], "+") && toks[i + 8]?.type === "number") numTok = toks[i + 8];
      if (numTok) {
        const v = parseLuauNumber(numTok.value);
        const stat = statVars.get(t.value) ?? t.value;
        if (v !== null && v > 0) economy.push({ role: "reward", path: `code:${stat}.Value += ${v}`, name: stat, value: v, line: t.line, confidence: "medium", method: "luau:value-increment" });
      }
    }

    // DataStore
    if (t.type === "string" && t.value === "DataStoreService") facts.usesDataStoreService = true;
    if (t.type === "string" && t.value === "MemoryStoreService") facts.usesMemoryStore = true;
    if (isOp(t, ":") && isName(toks[i + 1]) && isOp(toks[i + 2], "(")) {
      const m = toks[i + 1]!.value;
      if (/^(GetAsync|SetAsync|UpdateAsync|RemoveAsync|IncrementAsync)$/.test(m) && !isMethodDefinition(toks, i) && !receiverIsHttp(toks, i, aliases)) {
        const fn = enclosingFunctionName(toks, i);
        facts.dataStoreCalls.push({ method: m, line: t.line, protected: lineHasPcall(toks, i), ...(fn ? { fn } : {}), ...(isName(toks[i - 1], "self") && !isOp(toks[i - 2], ".") ? { selfCall: true } : {}) });
      }
      if (m === "PromptProductPurchase") facts.promptsProductPurchase.push(t.line);
      if (m === "BindToClose") facts.bindToClose = true;
      if (m === "Play" || m === "Create" /* TweenService:Create */) facts.feedbackSignals.push({ kind: m === "Play" ? "sound/animation" : "tween", line: t.line });
      if (m === "SetCore" && toks[i + 3]?.type === "string" && toks[i + 3]!.value === "SendNotification") facts.feedbackSignals.push({ kind: "notification", line: t.line });
      if (m === "FireServer") {
        const raw = remoteNameBefore(toks, i);
        const p = remoteName(raw);
        const named = !!raw && (toks[i - 1]?.type !== "name" || remoteVars.has(raw));
        if (p) facts.remotesFiredFromClient.push({ name: p, line: t.line, named });
      }
      if (m === "FireClient" || m === "FireAllClients") {
        const p = remoteName(remoteNameBefore(toks, i));
        if (p) facts.remotesFiredToClient.push(p);
      }
    }
    if (isName(t, "BindToClose")) facts.bindToClose = true;
    if (isName(t, "ProcessReceipt") && isOp(toks[i + 1], "=")) {
      facts.processReceipt = true;
      add(mech("monetization", "Developer product receipts", file, instancePath, t.line, t.line, "luau:ProcessReceipt", "high", "confirmed"));
    }
    if (isName(t, "PromptGamePassPurchase") || isName(t, "UserOwnsGamePassAsync")) add(mech("monetization", "Game passes", file, instancePath, t.line, t.line, "luau:gamepass-api", "high", "confirmed"));
    if (isName(t, "ParticleEmitter") || (t.type === "string" && /^(ParticleEmitter|Sound|Highlight|BillboardGui)$/.test(t.value))) facts.feedbackSignals.push({ kind: "vfx/sfx", line: t.line });
    if (t.type === "string" && /^(Beam|Highlight)$/.test(t.value)) facts.tutorialSignals.push({ kind: "visual pointer", line: t.line });

    // Players.PlayerAdded / PlayerRemoving / CharacterAdded / Died
    if (isOp(t, ".") && isName(toks[i + 1])) {
      const ev = toks[i + 1]!.value;
      if (ev === "PlayerAdded") {
        facts.playerAdded = true;
        add(mech("lifecycle", "Player joins", file, instancePath, t.line, t.line, "luau:PlayerAdded", "high", "confirmed"));
      } else if (ev === "PlayerRemoving") {
        facts.playerRemoving = true;
        add(mech("lifecycle", "Player leaves", file, instancePath, t.line, t.line, "luau:PlayerRemoving", "high", "confirmed"));
      } else if (ev === "CharacterAdded") add(mech("lifecycle", "Character spawns", file, instancePath, t.line, t.line, "luau:CharacterAdded", "high", "confirmed"));
      else if (ev === "Died") add(mech("lifecycle", "Character dies", file, instancePath, t.line, t.line, "luau:Humanoid.Died", "high", "confirmed"));
      else if (ev === "MouseButton1Click" || ev === "Activated") {
        const owner = toks[i - 1]?.type === "name" ? toks[i - 1]!.value : "button";
        add(mech("ui-entry", owner, file, instancePath, t.line, t.line, `luau:${ev}`, "high", "confirmed", "GUI button handler"));
      } else if (ev === "Triggered" && /prompt/i.test(toks[i - 1]?.value ?? "")) {
        add(mech("ui-entry", toks[i - 1]!.value, file, instancePath, t.line, t.line, "luau:ProximityPrompt.Triggered", "high", "confirmed", "ProximityPrompt"));
      } else if (ev === "MouseClick") {
        add(mech("ui-entry", toks[i - 1]?.value ?? "ClickDetector", file, instancePath, t.line, t.line, "luau:ClickDetector.MouseClick", "high", "confirmed", "ClickDetector"));
      } else if (ev === "OnClientEvent") {
        const p = remoteName(remoteNameBefore(toks, i));
        if (p) facts.remotesListenedOnClient.push(p);
      } else if (ev === "OnServerEvent" || ev === "OnServerInvoke") {
        const remote = remoteName(remoteNameBefore(toks, i)) ?? "remote";
        facts.remotesHandledOnServer.push(remote);
        const h = analyzeHandler(toks, i, remote, statVars);
        if (h) facts.remoteHandlers.push(h);
        add(mech("remote", remote, file, instancePath, t.line, h?.endLine ?? t.line, `luau:${ev}`, "high", "confirmed", "server handler"));
      } else if (ev === "Touched") {
        const owner = toks[i - 1]?.type === "name" ? toks[i - 1]!.value : "part";
        noteKeyword(owner, t.line);
      }
    }
  }

  // leaderstats
  if (facts.leaderstatsLine !== null) {
    for (const [, statName] of statVars) {
      const line = findLine(toks, statName) ?? facts.leaderstatsLine;
      if (CURRENCY_NAME.test(statName)) add(mech("currency", statName, file, instancePath, line, line, "luau:leaderstats-value", "high", "confirmed", "leaderstat currency"));
      else if (PROGRESS_STAT.test(statName)) add(mech("leaderstat", statName, file, instancePath, line, line, "luau:leaderstats-value", "high", "confirmed", "progress stat"));
      else add(mech("leaderstat", statName, file, instancePath, line, line, "luau:leaderstats-value", "medium", "confirmed"));
    }
  }

  // persistence
  if (facts.usesDataStoreService || facts.dataStoreCalls.length > 0 || facts.usesSessionLibrary) {
    const first = facts.dataStoreCalls[0]?.line ?? findLine(toks, "DataStoreService") ?? 1;
    add(mech("persistence", facts.usesSessionLibrary ? "Session-locked data library" : "DataStore", file, instancePath, first, facts.dataStoreCalls.at(-1)?.line ?? first, "luau:datastore-api", "high", "confirmed"));
  }

  // keyword-derived mechanics are inferred, not confirmed
  for (const [kind, hit] of keywordHits) {
    const terms = [...hit.terms];
    const conf: Confidence = terms.length >= 2 ? "medium" : "low";
    add(mech(kind, hit.label, file, instancePath, hit.first, hit.last, "luau:identifier-keywords", conf, "inferred", `terms: ${terms.join(", ")}`));
  }
  for (const h of facts.tutorialSignals) noteKeyword("hint", h.line);

  // module constants -> economy candidates
  if (scriptType === "module") {
    try {
      const mc = extractModuleConstants(text);
      const value = mc.returned && mc.returned.kind === "table" ? mc.returned : undefined;
      if (value) {
        economy.push(...economyFromTable(value));
        if (economy.some((e) => e.method.startsWith("config"))) {
          add(mech("config", "Game config", file, instancePath, value.line, value.kind === "table" ? value.endLine : value.line, "luau:constant-table", "high", "confirmed", "constant data module"));
        }
      }
    } catch {
      /* malformed module: skip constants, keep other facts */
    }
  }

  facts.strings = [...stringSet];
  if (pcallTargets.size) facts.pcallTargets = [...pcallTargets];
  if (nameAliases.length) facts.nameAliases = nameAliases.slice(0, 500);
  if (facts.usesMemoryStore && !facts.usesDataStoreService) for (const c of facts.dataStoreCalls) c.memory = true;
  return { path: file, scriptType, mechanics, requires, economy, facts, ...(LIBRARY_FILE.test(file) ? { library: true } : {}) };
}

function findLine(toks: Token[], value: string): number | undefined {
  return toks.find((t) => (t.type === "string" || t.type === "name") && t.value === value)?.line;
}

/** Name of the remote an event/method is called on: `Remotes.BuyItem.OnServerEvent`, `remote:FireServer`, `X:WaitForChild("Buy").OnServerEvent`. */
function remoteNameBefore(toks: Token[], i: number): string | null {
  const prev = toks[i - 1];
  if (!prev) return null;
  if (prev.type === "name") return prev.value;
  if (isOp(prev, ")") && toks[i - 2]?.type === "string") return toks[i - 2]!.value;
  if (isOp(prev, "]") && toks[i - 2]?.type === "string") return toks[i - 2]!.value;
  return null;
}

const VALIDATORS = new Set(["typeof", "type", "tonumber", "math", "assert", "clamp", "IsA", "table"]);

function analyzeHandler(toks: Token[], evIdx: number, remote: string, statVars: Map<string, string>): RemoteHandler | null {
  // .OnServerEvent:Connect(function(player, a, b) ... end)
  let j = evIdx + 2;
  if (isOp(toks[j], ":") && isName(toks[j + 1], "Connect") && isOp(toks[j + 2], "(")) j += 3;
  else if (isOp(toks[j], "=")) j += 1; // OnServerInvoke = function
  else return null;
  let fnIdx = j;
  if (!(toks[fnIdx]?.type === "keyword" && toks[fnIdx]!.value === "function")) {
    // handler passed by name: can't follow without a call graph
    return { remote, line: toks[evIdx]!.line, endLine: toks[evIdx]!.line, params: [], unvalidatedWrites: [], grantsReward: false, hasCooldown: false, validatesTypes: false };
  }
  const params: string[] = [];
  let k = fnIdx + 1;
  if (isOp(toks[k], "(")) {
    k++;
    while (k < toks.length && !isOp(toks[k], ")")) {
      if (isName(toks[k])) params.push(toks[k]!.value);
      if (isOp(toks[k], ":")) k += 2; // skip type annotation name
      else k++;
    }
  }
  const end = blockEnd(toks, fnIdx);
  const body = toks.slice(k, end);
  const clientParams = new Set(params.slice(1));
  const validated = new Set<string>();
  let hasCooldown = false;
  let grantsReward = false;
  const unvalidatedWrites: { param: string; line: number }[] = [];
  for (let b = 0; b < body.length; b++) {
    const t = body[b]!;
    if (isName(t) && VALIDATORS.has(t.value)) {
      // mark params appearing in the next few tokens as validated
      for (let c = b + 1; c < Math.min(body.length, b + 8); c++) if (isName(body[c]) && clientParams.has(body[c]!.value)) validated.add(body[c]!.value);
    }
    if (isName(t) && /^(tick|os|time|DateTime|workspace)$/.test(t.value)) {
      const nxt = body.slice(b, b + 4).map((x) => x.value).join("");
      if (/^(tick\(|os\.clock|os\.time|time\(|workspace:GetServerTimeNow|DateTime)/.test(nxt)) hasCooldown = true;
    }
    if (isName(t) && /cooldown|debounce|lastfire|lastused|ratelimit|throttle/i.test(t.value)) hasCooldown = true;
    // comparisons with a client param count as validation (e.g. if amount > 0 and amount <= price)
    if (isName(t) && clientParams.has(t.value) && (isOp(body[b + 1], "<") || isOp(body[b + 1], ">") || isOp(body[b + 1], "<=") || isOp(body[b + 1], ">=") || isOp(body[b - 1], "<") || isOp(body[b - 1], ">") || isOp(body[b - 1], "<=") || isOp(body[b - 1], ">="))) {
      validated.add(t.value);
    }
    // client value passed straight into damage
    if (isOp(t, ":") && isName(body[b + 1], "TakeDamage") && isOp(body[b + 2], "(")) {
      for (let c = b + 3; c < body.length && !isOp(body[c], ")"); c++) {
        const x = body[c]!;
        if (isName(x) && clientParams.has(x.value) && !validated.has(x.value)) unvalidatedWrites.push({ param: x.value, line: x.line });
      }
    }
    // writes: X.Value = ... / X.Value += ... / Humanoid.Health -= ...
    if (isOp(t, ".") && isName(body[b + 1]) && /^(Value|Health|WalkSpeed|JumpPower|JumpHeight|MaxHealth)$/.test(body[b + 1]!.value) && (isOp(body[b + 2], "=") || isOp(body[b + 2], "+=") || isOp(body[b + 2], "-="))) {
      const target = body[b - 1]?.type === "name" ? body[b - 1]!.value : "";
      const stmtLine = body[b + 2]!.line;
      const rhs: Token[] = [];
      for (let c = b + 3; c < body.length && body[c]!.line === stmtLine; c++) rhs.push(body[c]!);
      const isIncrease = isOp(body[b + 2], "+=") || rhs.some((x) => isOp(x, "+"));
      if (isIncrease && body[b + 1]!.value === "Value" && (statVars.has(target) || CURRENCY_NAME.test(target) || PROGRESS_STAT.test(target) || /coins|cash|money|gems|points|stat/i.test(target))) grantsReward = true;
      for (const x of rhs) {
        if (isName(x) && clientParams.has(x.value) && !validated.has(x.value)) unvalidatedWrites.push({ param: x.value, line: x.line });
      }
    }
  }
  return {
    remote,
    line: toks[evIdx]!.line,
    endLine: toks[end]?.line ?? toks[evIdx]!.line,
    params,
    unvalidatedWrites,
    grantsReward,
    hasCooldown,
    validatesTypes: validated.size > 0,
  };
}

const COST_KEY = /price|cost/i;
const REWARD_KEY = /^(reward|coinsperclick|perclick|clickreward|clickvalue|coinreward|pickupvalue|coinvalue|earn(ings)?|gain|amountperclick|value)$/i;
const PASSIVE_KEY = /persecond|per_second|ratepersecond|income|droppervalue|dropvalue|generationrate/i;
const START_KEY = /^start(ing)?_?(coins|cash|money|gems|balance|currency|amount)$/i;
const NAME_KEYS = ["Name", "name", "DisplayName", "Id", "id"];

export function economyFromTable(t: LuauValue, basePath = ""): EconomyCandidate[] {
  const out: EconomyCandidate[] = [];
  const leaves = flatten(t, basePath);
  // path -> string value, for finding an item's Name next to its Price in one pass
  const strings = new Map<string, string>();
  for (const l of leaves) if (l.value.kind === "string") strings.set(l.path, l.value.value);
  for (const leaf of leaves) {
    if (leaf.value.kind !== "number") continue;
    const segs = leaf.path.split(/\.|(?=\[)/);
    const key = (segs[segs.length - 1] ?? "").replace(/^\[|\]$/g, "").replace(/"/g, "");
    const num = leaf.value.value;
    const parentPath = leaf.path.slice(0, leaf.path.length - (segs[segs.length - 1] ?? "").length).replace(/\.$/, "");
    const parentSegs = parentPath.split(/\.|\[/).map((x) => x.replace(/\]$/, "").replace(/"/g, "")).filter(Boolean);
    const own = parentSegs[parentSegs.length - 1];
    const group = parentSegs[parentSegs.length - 2];
    const itemName = siblingName(strings, parentPath) ?? (own ? (group && !/^\d+$/.test(own) ? `${own} (${singular(group)})` : own) : key);
    if (START_KEY.test(key)) out.push({ role: "start", path: leaf.path, name: key, value: num, line: leaf.value.line, confidence: "high", method: "config:starting-key" });
    else if (COST_KEY.test(key)) out.push({ role: "cost", path: leaf.path, name: itemName || key, value: num, line: leaf.value.line, confidence: "high", method: "config:cost-key" });
    else if (PASSIVE_KEY.test(key)) out.push({ role: "passive", path: leaf.path, name: itemName || key, value: num, line: leaf.value.line, confidence: "medium", method: "config:passive-key" });
    else if (REWARD_KEY.test(key)) out.push({ role: "reward", path: leaf.path, name: itemName || key, value: num, line: leaf.value.line, confidence: key.toLowerCase() === "value" ? "low" : "high", method: "config:reward-key" });
    else if (/Prices?$|Costs?$/i.test(parentPath.split(".").pop() ?? "")) out.push({ role: "cost", path: leaf.path, name: key, value: num, line: leaf.value.line, confidence: "medium", method: "config:price-table" });
  }
  return out;
}

function singular(word: string): string {
  return word.endsWith("s") && word.length > 3 ? word.slice(0, -1) : word;
}

function siblingName(strings: Map<string, string>, parentPath: string): string | undefined {
  if (!parentPath) return undefined;
  for (const k of NAME_KEYS) {
    const v = strings.get(`${parentPath}.${k}`);
    if (v !== undefined) return v;
  }
  return undefined;
}
