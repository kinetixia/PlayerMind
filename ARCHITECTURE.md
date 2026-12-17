# Architecture

```
Claude Code
 ├─ skills/                     10 slash commands + 1 background skill (lab-rules, with references/)
 └─ MCP: playermind (stdio)     dist/mcp/server.js, 15 tools, no network listener
        │
        ▼
   ops.ts  ─────────────── same operations back the CLI (dist/cli.js)
        │
   engine.ts  (analysis, experiments, memory, validity, verify, friction)
   ├─ scan/scanner.ts       walk files: .gitignore, user excludes, secret deny-list, no symlink following
   ├─ scan/rojo.ts          *.project.json → instance paths
   ├─ luau/lexer.ts         tokenizer (comments/strings never leak into code matching)
   ├─ luau/table.ts         constant tables without execution (arithmetic folding, field assignments)
   ├─ analyze/fileAnalysis  per-file mechanics, remotes, handlers, DataStore calls, economy candidates
   ├─ analyze/project.ts    merge, require resolution, economy model, game type; per-file cache
   ├─ checks/static.ts      level A rules → findings
   ├─ checks/tests.ts       creator test commands (argv only, timeout, minimal env, redacted output)
   ├─ checks/trust.ts       approval of exact test commands, stored outside the project
   ├─ economy/simulate.ts   level B economy model and overrides
   ├─ journeys/             evidence-grounded journey proposals
   ├─ profiles/             built-in + custom profiles, validation, hashing
   ├─ experiments/live.ts   level C protocol and read-only Luau probes
   ├─ compare/              snapshots from working tree, git objects or worktrees; verdicts
   └─ report/               compact Markdown for Claude; offline HTML for people;
                            verdict.ts turns status into confirmed / suspected / worth a look and sorts by impact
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

JSON files are written atomically (temp file + rename) with mode 0600. SQLite was considered and rejected for the MVP: the data is small, JSON keeps Node built-ins as the only dependency, and runs stay readable and diffable.

## Decisions

- **No runtime dependencies.** The MCP server is a small JSON-RPC implementation over stdio (initialize, tools/list, tools/call, ping). Fewer dependencies means less supply-chain risk for a tool that reads source code.
- **No Studio bridge.** Live runs go through Roblox's official Studio MCP, driven by Claude. PlayerMind contributes the protocol, the probes and the evidence store.
- **Deterministic first.** Mechanics come from tokens and parsed constants. Keyword hints are allowed but always labelled `inferred`.
- **Incremental.** The scanner reuses files whose size and mtime are unchanged. Per-file analysis is cached by content hash plus a hash of the analyser's own code, so updating the plugin never serves stale analysis. The cache file is only rewritten when something changed. Call sites (used to see whether a caller wraps a DataStore call in `pcall`) are stored as one compact string per file.
- **Small context.** Tools return compact text with ids and `file:line` pointers. `playermind_query` and `playermind_memory` let Claude fetch only what it needs.
- **Cross-platform.** Paths are normalised to forward slashes internally. Path checks reject drive letters, UNC paths and `..` on every platform, and processes are spawned without a shell.
