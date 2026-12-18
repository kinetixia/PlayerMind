// Cross-module data flow. Each file records small function summaries (which
// arguments reach a server-state write unchecked, which are handed on to other
// functions). Here they are joined into chains such as
//   remote Give -> Inventory.add (Inventory.luau:3) -> Inventory.store (:6) -> write :8
// Calls are resolved through `local X = require(...)` aliases first, then within
// the same file, and only then by a name that is unique in the whole project.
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
}

export const MAX_HOPS = 6;

export function buildFlow(pa: ProjectAnalysis): Flow {
  const byFile = new Map<string, SinkRef[]>();
  const byName = new Map<string, SinkRef[]>();
  for (const a of pa.analyses) {
    if (a.scriptType === "client") continue;
    for (const s of a.facts.functionSinks ?? []) {
      const ref: SinkRef = { ...s, path: a.path };
      byFile.set(a.path, [...(byFile.get(a.path) ?? []), ref]);
      byName.set(s.fn, [...(byName.get(s.fn) ?? []), ref]);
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

  const pickIn = (list: SinkRef[] | undefined, fn: string, qual?: string): SinkRef | null => {
    const named = (list ?? []).filter((s) => s.fn === fn);
    if (named.length === 0) return null;
    if (named.length === 1) return named[0]!;
    const q = named.filter((s) => s.qual === qual);
    if (q.length === 1) return q[0]!;
    // Knit: self.Server:Buy() from a Client method means the service's own Buy, not the Client one
    const server = named.filter((s) => s.qual !== "Client");
    return server.length === 1 ? server[0]! : null;
  };

  const resolve = (fromFile: string, fn: string, qual?: string): SinkRef | null => {
    // through a require alias: the module file is known exactly
    const target = qual ? aliasTarget.get(fromFile)?.get(qual) : undefined;
    if (target) return pickIn(byFile.get(target), fn);
    // the same file: local function f / function M.f / self:f
    const own = pickIn(byFile.get(fromFile), fn, qual);
    if (own) return own;
    // a name used only once in the project; anything ambiguous stays unresolved on purpose
    let cands = byName.get(fn) ?? [];
    if (qual) {
      const q = cands.filter((c) => c.qual === qual);
      if (q.length) cands = q;
    }
    return cands.length === 1 ? cands[0]! : null;
  };

  const memo = new Map<string, Hop[] | null>();
  const reach = (sink: SinkRef, arg: number, depth = 0, seen = new Set<string>()): Hop[] | null => {
    const key = `${sink.path}|${sink.line}|${arg}`;
    if (memo.has(key)) return memo.get(key)!;
    if (depth > MAX_HOPS || seen.has(key)) return null;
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
        const rest = reach(next, f.arg, depth + 1, seen);
        if (rest) {
          out = [{ file: sink.path, line: sink.line, label: `${name}()` }, ...rest];
          break;
        }
      }
    }
    seen.delete(key);
    if (depth === 0 || out) memo.set(key, out);
    return out;
  };

  return {
    resolve,
    reach,
    requiredBy: (file) => [...(rdeps.get(file) ?? [])].sort(),
    requires: (file) => [...(deps.get(file) ?? [])].sort(),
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
