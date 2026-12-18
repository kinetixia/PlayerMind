# Architecture

```
Claude Code
 ├─ skills/                     18 slash commands + 1 background skill (lab-rules, with references/)
 └─ MCP: playermind (stdio)     dist/mcp/server.js, 22 tools, no network listener
        │
        ▼
   ops.ts, ops-intel.ts  ── same operations back the CLI (dist/cli.js);
                            ops-intel: security, economy, map, impact, swarm
        │
   engine.ts  (analysis, experiments, memory, validity, verify, friction)
   ├─ scan/scanner.ts       walk files: .gitignore, user excludes, secret deny-list, no symlink following
   ├─ scan/rojo.ts          *.project.json → instance paths
   ├─ luau/lexer.ts         tokenizer (comments/strings never leak into code matching)
   ├─ luau/table.ts         constant tables without execution (arithmetic folding, field assignments)
   ├─ analyze/fileAnalysis  per-file mechanics, remotes, handlers, DataStore calls, economy candidates
   ├─ analyze/project.ts    merge, require resolution, economy model, game type; per-file cache
   ├─ analyze/flow.ts       cross-module data flow: per-function summaries joined through require
   │                        aliases into chains (remote → A.f → B.g → write), 6 calls deep by default
   │                        (maxCallDepth), 5,000 functions per search; cut searches are reported
   ├─ checks/static.ts      level A rules → findings
   ├─ checks/tests.ts       creator test commands (argv only, timeout, minimal env, redacted output)
   ├─ checks/trust.ts       approval of exact test commands, stored outside the project
   ├─ economy/simulate.ts   level B economy model and overrides
   ├─ economy/intel.ts      payback per item, buying strategies per profile, sell-back loops,
                            drop odds, Robux products kept apart, free-to-play vs paid
   ├─ journeys/             evidence-grounded journey proposals
   ├─ profiles/             built-in + custom profiles, validation, hashing
   ├─ experiments/live.ts   level C protocol and read-only Luau probes
   ├─ agents/               rule-based player agents played through the economy model, with decision logs
   ├─ history/              scan snapshots (format 1, last 50) and diffs: new, gone, came back
   ├─ compare/              snapshots from working tree, git objects or worktrees; verdicts
   └─ report/               compact Markdown for Claude; offline HTML for people;
                            verdict.ts: certainty (CONFIRMED / LIKELY / POTENTIAL / NOT_VERIFIED) for findings,
                            test status (PASS / FAIL / BLOCKED / NOT_VERIFIED) for runs, sort by impact
```

## Storage

Everything lives in the project's `.playermind/` folder, which has its own `.gitignore` containing `*`:

| Path | Contents |
|---|---|
| `config.json` | exclusions, file size limit, creator test commands |
| `index.json` | latest project index (mechanics, requires, economy, unknowns) |
| `findings.json` | latest static findings and the file hashes they were computed from |
| `journeys.json` | proposed journeys |
| `cache/files.json` | per-file scan metadata and analysis results keyed by content hash |
| `profiles/*.json` | custom or overridden profiles |
| `runs/*.json` | experiment runs with observations, metrics and validity |
| `comparisons/*.json` | comparisons |
| `memory.json` | short facts from runs, each tied to the run's validity |
| `reports/` | friction maps |
| `history/scan-*.json` | one snapshot per analysis whose result changed (finding ids, rules, locations, file hashes; no source) |

JSON files are written atomically (temp file + rename) with mode 0600. SQLite was considered and rejected for the MVP: the data is small, JSON keeps Node built-ins as the only dependency, and runs stay readable and diffable.

## How a call chain is found

Each server file records small summaries of its own functions while it is read: which arguments reach a server-state write with no check (`writes`), and which are handed on unchecked to another function (`forwards`). These summaries are cached with the rest of the file's analysis, so a chain costs nothing extra on a warm run.

`analyze/flow.ts` joins them. A call is resolved in this order, and anything ambiguous stays unresolved on purpose:

1. `X.f()` where `local X = require(...)` points at a known file: the member `f` of that module.
2. A bare `f()`: only a function of the same file. It never jumps to another file.
3. `Service.f()` or `self:f()` defined in the same file.
4. `Service.f()` elsewhere: only when exactly one function in the project has that table name (or a module file named like it).

A chain stops at the first function that checks the value, at a call it can't resolve, after 6 calls (`maxCallDepth`, up to 32) or after 5,000 functions visited. The finding lists every hop with `file:line`. A search that stopped at a limit isn't treated as "checked": the analysis lists it as partial.

## Decisions

- **No runtime dependencies.** The MCP server is a small JSON-RPC implementation over stdio (initialize, tools/list, tools/call, ping). Fewer dependencies means less supply-chain risk for a tool that reads source code.
- **No Studio bridge.** Live runs go through Roblox's official Studio MCP, driven by Claude. PlayerMind contributes the protocol, the probes and the evidence store.
- **Deterministic first.** Mechanics come from tokens and parsed constants. Keyword hints are allowed but always labelled `inferred`.
- **Incremental.** The scanner reuses files whose size and mtime are unchanged. Per-file analysis is cached by content hash plus a hash of the analyser's own code, so updating the plugin never serves stale analysis. The cache file is only rewritten when something changed. Call sites (used to see whether a caller wraps a DataStore call in `pcall`) are stored as one compact string per file.
- **Small context.** Tools return compact text with ids and `file:line` pointers. `playermind_query` and `playermind_memory` let Claude fetch only what it needs.
- **Cross-platform.** Paths are normalised to forward slashes internally. Path checks reject drive letters, UNC paths and `..` on every platform, and processes are spawned without a shell.
