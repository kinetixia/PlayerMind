// Cross-module data flow. Each file records small function summaries (which
// arguments reach a server-state write unchecked, which are handed on to other
// functions). Here they are joined into chains such as
//   remote Give -> Inventory.add (Inventory.luau:3) -> Inventory.store (:6) -> write :8
// Calls are resolved through `local X = require(...)` aliases first, then within
// the same file, and only then by a table name (Service.f) that is unique in the
// whole project. A bare call f() never leaves its file.
// Nothing is executed; a chain is a reading of the code, not a run.

import type { ProjectAnalysis } from "./project.js";
import type { FunctionSink } from "./fileAnalysis.js";

export interface SinkRef extends FunctionSink {
  path: string;
}

export interface Hop {
  file: string;
  line: number;
  label: string;
}

export interface Flow {
  resolve(fromFile: string, fn: string, qual?: string): SinkRef | null;
  /** chain from a call into `sink` with an unchecked value at argument `arg` to the write it reaches, or null */
  reach(sink: SinkRef, arg: number): Hop[] | null;
  /** files that require `file`, directly */
  requiredBy(file: string): string[];
  /** files `file` requires, directly (resolved only) */
  requires(file: string): string[];
  /** searches that gave up at the depth or work limit instead of reaching an answer; the result there is unknown, not "safe" */
  incomplete(): { file: string; line: number; fn: string; reason: "depth" | "budget" }[];
}

/** default depth of a call chain; configurable with maxCallDepth in .playermind/config.json */
export const MAX_HOPS = 6;
/** functions visited per search: bounds the cost on large, densely connected projects */
export const MAX_VISITS = 5_000;

export interface FlowOptions {
  maxHops?: number;
  maxVisits?: number;
}

export function buildFlow(pa: ProjectAnalysis, opts: FlowOptions = {}): Flow {
  const maxHops = opts.maxHops ?? MAX_HOPS;
  const maxVisits = opts.maxVisits ?? MAX_VISITS;
  const byFile = new Map<string, SinkRef[]>();
  const byName = new Map<string, SinkRef[]>();
  for (const a of pa.analyses) {
    if (a.scriptType === "client") continue;
    for (const s of a.facts.functionSinks ?? []) {
      const ref: SinkRef = { ...s, path: a.path };
      if (!byFile.has(a.path)) byFile.set(a.path, []);
      if (!byName.has(s.fn)) byName.set(s.fn, []);
      byFile.get(a.path)!.push(ref);
      byName.get(s.fn)!.push(ref);
    }
  }
  const aliasTarget = new Map<string, Map<string, string>>();
  const deps = new Map<string, Set<string>>();
  const rdeps = new Map<string, Set<string>>();
  for (const r of pa.index.requires) {
    if (r.status !== "resolved" || !r.resolvedTo) continue;
    if (r.alias) {
      const m = aliasTarget.get(r.from) ?? new Map<string, string>();
      m.set(r.alias, r.resolvedTo);
      aliasTarget.set(r.from, m);
    }
    if (!deps.has(r.from)) deps.set(r.from, new Set());
    deps.get(r.from)!.add(r.resolvedTo);
    if (!rdeps.has(r.resolvedTo)) rdeps.set(r.resolvedTo, new Set());
    rdeps.get(r.resolvedTo)!.add(r.from);
  }

  const definedIn = new Map<string, Set<string>>();
  for (const a of pa.analyses) if (a.facts.definedFns) definedIn.set(a.path, new Set(a.facts.definedFns));

  const pickIn = (list: SinkRef[] | undefined, fn: string, qual?: string, preferMember = false): SinkRef | null => {
    const named = (list ?? []).filter((s) => s.fn === fn);
    if (named.length === 0) return null;
    // Module.f through a require alias names a table member, never a bare local/global function of the same name
    const pool = preferMember ? named.filter((s) => s.qual !== undefined) : named;
    if (pool.length === 1) return pool[0]!;
    if (pool.length === 0) return null;
    const q = pool.filter((s) => s.qual === qual);
    if (q.length === 1) return q[0]!;
    // Knit: self.Server:Buy() from a Client method means the service's own Buy, not the Client one
    const server = pool.filter((s) => s.qual !== "Client");
    return server.length === 1 ? server[0]! : null;
  };

  const resolve = (fromFile: string, fn: string, qual?: string): SinkRef | null => {
    // through a require alias: the module file is known exactly
    const target = qual ? aliasTarget.get(fromFile)?.get(qual) : undefined;
    if (target) return pickIn(byFile.get(target), fn, undefined, true);
    // a bare call f(...) can only mean a function of this file (or a global it sets)
    if (!qual) return pickIn((byFile.get(fromFile) ?? []).filter((s) => s.qual === undefined), fn);
    // the same file: function M.f / self:f
    const own = pickIn(byFile.get(fromFile), fn, qual);
    if (own) return own;
    // defined here but not a sink: the call stays in this file, don't guess another file's function
    const here = definedIn.get(fromFile);
    if (here && (here.has(`${qual}.${fn}`) || (/^(self|this)$/.test(qual) && [...here].some((d) => d.endsWith(`.${fn}`))))) return null;
    // Service.f elsewhere: the same table name (or the module file named like it), and only if that is unique
    const cands = (byName.get(fn) ?? []).filter((c) => c.qual !== undefined && (c.qual === qual || moduleLabel(c.path, c.qual) === qual));
    return cands.length === 1 ? cands[0]! : null;
  };

  const memo = new Map<string, Hop[] | null>();
  const cut: { file: string; line: number; fn: string; reason: "depth" | "budget" }[] = [];
  const cutSeen = new Set<string>();
  // per top-level search: did it stop at a limit somewhere, and how much work has it done
  let hitDepth = false;
  let visits = 0;
  const step = (sink: SinkRef, arg: number, depth: number, seen: Set<string>): Hop[] | null => {
    const key = `${sink.path}|${sink.line}|${arg}`;
    if (memo.has(key)) return memo.get(key)!;
    if (seen.has(key)) return null; // a cycle: the same function and argument again adds nothing
    if (depth > maxHops) {
      hitDepth = true;
      return null;
    }
    if (++visits > maxVisits) return null;
    seen.add(key);
    const name = `${sink.qual ? `${moduleLabel(sink.path, sink.qual)}.` : ""}${sink.fn}`;
    let out: Hop[] | null = null;
    const w = sink.writes?.find((x) => x.arg === arg) ?? (sink.args.includes(arg) ? { arg, line: sink.line } : undefined);
    if (w) out = [{ file: sink.path, line: sink.line, label: `${name}()` }, { file: sink.path, line: w.line, label: w.target ? `writes ${w.target}` : "writes server state" }];
    else {
      for (const f of sink.forwards ?? []) {
        if (f.from !== arg) continue;
        const next = resolve(sink.path, f.fn, f.qual);
        if (!next) continue;
        const rest = step(next, f.arg, depth + 1, seen);
        if (rest) {
          out = [{ file: sink.path, line: sink.line, label: `${name}()` }, ...rest];
          break;
        }
      }
    }
    seen.delete(key);
    // a dead end is only remembered when nothing below it was cut short
    if (out || (depth === 0 && !hitDepth && visits <= maxVisits)) memo.set(key, out);
    return out;
  };
  const reach = (sink: SinkRef, arg: number): Hop[] | null => {
    hitDepth = false;
    visits = 0;
    const out = step(sink, arg, 0, new Set());
    if (!out && (hitDepth || visits > maxVisits)) {
      const k = `${sink.path}|${sink.line}|${arg}`;
      if (!cutSeen.has(k)) {
        cutSeen.add(k);
        cut.push({ file: sink.path, line: sink.line, fn: sink.fn, reason: visits > maxVisits ? "budget" : "depth" });
      }
    }
    return out;
  };

  return {
    resolve,
    reach,
    requiredBy: (file) => [...(rdeps.get(file) ?? [])].sort(),
    requires: (file) => [...(deps.get(file) ?? [])].sort(),
    incomplete: () => [...cut],
  };
}

/** Show `Inventory.add` rather than `M.add` when a module calls its own table M, module or self. */
function moduleLabel(file: string, qual: string): string {
  if (!/^(M|m|module|Module|self|this|exports|Service|service|lib|Lib)$/.test(qual)) return qual;
  const parts = file.split("/");
  let base = (parts.at(-1) ?? "").replace(/\.(luau|lua)$/, "").replace(/\.(server|client)$/, "");
  if (base === "init" && parts.length > 1) base = parts.at(-2)!;
  return base || qual;
}
