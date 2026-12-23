# Architecture

```
Claude Code
 ├─ skills/                     8 slash commands + 1 background skill (lab-rules, with references/)
 └─ MCP: playermind (stdio)     dist/mcp/server.js, 34 tools (9 core, 21 studio, 5 initially in auto), no network listener
        │
        ▼
   updates/                 original CLI or MCP launcher → verified runtime or fallback
        │
   ops.ts, ops-intel.ts  ── same operations back the CLI (dist/cli.js);
                            ops-intel: security, economy, map, impact, swarm
        │
   autopilot/              edit and stop hooks, dependency-based selection, offline review and the look at a changed interface (view.ts)
   studio/                 find the open place, read its scripts into memory, observe a playtest
   │                        (client, session, luau and detect are identical in rocore)
   play/                   gameplay agents: goal (conditions), agents (decision rules), control (input and
   │                        readings), run (loop and status), scenarios, store (sessions, report, compare)
   sim/                    the rehearsal: place (Rojo, .rbxl, .rbxlx, loose scripts), run and worker, vm (Luau in
   │                        WebAssembly), judge (report → problems), index (one run for both plugins).
   │                        blob.ts is packed from sim/ in the repository root. Identical in rocore
   rehearse.ts             problems → findings, joined with what reading the code showed
   senses/                 Client probe, numeric snapshot review, PNG and PCM WAV comparisons
   report/senses.ts        local diagrams from measurements
   engine.ts  (analysis, experiments, memory, validity, verify, friction)
   ├─ scan/scanner.ts       walk files: .gitignore, user excludes, secret deny-list, no symlink following
   ├─ scan/xml.ts           optional bounded reader of exported Roblox instances and saved flags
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
   ├─ economy/forecast.ts   paired simulations, milestones and independent drop draws
   ├─ metrics.ts            aggregate CSV validation, eligible cohorts, ordered funnel and deltas
   ├─ report/metrics.ts     offline cohort HTML using aggregate results only
   ├─ matrix.ts             multi-profile previews sharing one index, with saved evidence shown separately
   ├─ report/brief.ts       short MCP answers and opt-in CLI summaries
   ├─ gate.ts               evaluate current findings, test coverage and observed results
   ├─ journeys/             evidence-grounded journey proposals
   ├─ profiles/             built-in + custom profiles, validation, hashing
   ├─ experiments/live.ts   level C protocol and read-only Luau probes
   ├─ experiments/playtest.ts  hand-off of a live run to rocore and of its timing back
   ├─ agents/               rule-based player agents played through the economy model, with decision logs
   ├─ history/              scan snapshots (format 1, last 50) and diffs: new, gone, came back
   ├─ compare/              snapshots from working tree, git objects or worktrees; verdicts
   └─ report/               compact Markdown for Claude; offline HTML for people;
                            verdict.ts: certainty (CONFIRMED / LIKELY / POTENTIAL / NOT_VERIFIED) for findings,
                            test status (PASS / FAIL / BLOCKED / NOT_VERIFIED) for runs, sort by impact
```

Autopilot computes area membership from mechanic evidence and per-file facts. It propagates caller areas through resolved Luau dependencies, including cycles. Comparing per-area file digests catches edits, deletion and lost membership. Per-pair fingerprints include the journey, relevant findings, applicable model or contract and profile. Unclassified files and global configuration changes trigger broad checks. The review shares one analysis between the gate and unsaved previews. A scoped hook carries forward only allowlisted area labels for the next foreground review. Adaptive MCP catalogs are scoped to one stdio connection.

## Storage

Analysis data lives in the project's `.playermind/` folder, which has its own `.gitignore` containing `*`:

| Path | Contents |
|---|---|
| `config.json` | script source, exclusions, file size, XML opt-in, multiplier policy, call depth, creator tests |
| `imports/*.csv` | creator-supplied aggregate data read only on explicit request |
| `index.json` | latest project index (mechanics, requires, economy, unknowns) |
| `findings.json` | latest static findings and the file hashes they were computed from |
| `journeys.json` | proposed journeys |
| `cache/files.json` | per-file scan metadata and analysis results keyed by content hash |
| `profiles/*.json` | custom or overridden profiles |
| `runs/*.json` | experiment runs with observations, metrics and validity |
| `comparisons/*.json` | comparisons |
| `memory.json` | short facts from runs, each tied to the run's validity |
| `playtest.json` | the live run in progress, for rocore (ids, device, players and a code hash) |
| `reports/` | friction maps |
| `history/scan-*.json` | one snapshot per analysis whose result changed (finding ids, rules, locations, file hashes; no source) |

JSON files are written atomically (temp file + rename) with mode 0600. SQLite was considered and rejected for the MVP: the data is small, JSON keeps Node built-ins as the only dependency, and runs stay readable and diffable.

## Evidence and comparisons

An input hash covers the effective settings and Rojo data filenames. Run validity also checks additions and removals, profile content and the full economy model. Offline verification replays every stale scenario against a shared analysis. Approved commands can write files, so execution-enabled replays rescan. Impact follows dependencies in both revisions so a removed module still has known consumers.

History, impact and verification use `compare/findings.ts`. They pair exact IDs first, then consume one matching rule, filename and title per occurrence. A line move can preserve a finding. A renamed file can still appear as two changes.

The MCP server serialises operations. It tracks cancellation by request ID while reading the stream and discards oversized lines until the next newline. Commands with execution enabled receive an abort signal on disconnect.

## How a call chain is found

Each server file records small summaries of its own functions while it is read: which arguments reach a server-state write with no check (`writes`), and which are handed on unchecked to another function (`forwards`). These summaries are cached with the rest of the file's analysis, so a chain costs nothing extra on a warm run.

`analyze/flow.ts` joins them. A call is resolved in this order, and anything ambiguous stays unresolved on purpose:

1. `X.f()` where `local X = require(...)` points at a known file: the member `f` of that module.
2. A bare `f()`: only a function of the same file. It never jumps to another file.
3. `Service.f()` or `self:f()` defined in the same file.
4. `Service.f()` elsewhere: only when exactly one function in the project has that table name (or a module file named like it).

A chain stops at the first function that checks the value, at a call it can't resolve, after 6 calls (`maxCallDepth`, up to 32) or after 5,000 functions visited. The finding lists every hop with `file:line`. A search that stopped at a limit isn't treated as "checked": the analysis lists it as partial.

## How a rehearsal works

`sim/runtime` is a Roblox written in Luau: instances, services, signals, the task scheduler, the client and server sides, data stores, purchases and a player's screen. `sim/api.json` holds the names, types and defaults of the real API, so a wrong name fails like in Roblox. The game's scripts run on top of it in the official VM (`sim/native`, built with `sim/build.sh`).

Two rules keep the results honest. Whatever the project doesn't contain is replaced by a stand-in that accepts everything, and a thread that touched one can't prove anything afterwards. And what the simulator only approximates is listed with the result.

`node sim/embed.mjs` packs all of it into `src/sim/blob.ts`, because the updater accepts plain JavaScript files only.

## Decisions

- **No runtime dependencies.** The MCP server is a small JSON-RPC implementation over stdio (initialize, tools/list, tools/call, ping). Fewer dependencies means less supply-chain risk for a tool that reads source code.
- **Read-only Studio connection.** playermind talks to Roblox's official Studio MCP launcher to find the open place, read scripts into memory and collect session facts. Only fixed Luau that ships with the plugin is sent. In a level C experiment Claude drives the playtest with its own Studio tools.
- **Input lives in one file.** `play/control.ts` is the only code that sends input to Studio. It can start and stop a playtest, walk, press keys, click and call a remote with a fixed value. Decision rules never see Studio, so they can be tested without it. Luau in `play/luau.ts` contains instance names as byte-escaped strings and nothing else from outside.
- **Two plugins, two small files.** playermind and rocore work without each other. During a live run playermind writes `.playermind/playtest.json` and rocore answers in `.rocore/playtests/`. Both sides validate every field and compare the code hash before trusting the numbers.
- **Deterministic first.** Mechanics come from tokens and parsed constants. Keyword hints are allowed but always labelled `inferred`.
- **Incremental.** Source reuse checks path, kind, size, mtime and ctime. Rojo and enabled XML are read each time. The scanner reserves its budget in traversal order and reads batches of up to 12 files. Per-file analysis is cached by content hash plus a hash of the analyser's own code, so updating the plugin never serves stale analysis. The cache file is only rewritten when something changed. Call sites (used to see whether a caller wraps a DataStore call in `pcall`) are stored as one compact string per file.
- **Small context.** Tools return compact text with ids and `file:line` pointers. `playermind_query` and `playermind_memory` let Claude fetch only what it needs.
- **Cross-platform.** Paths are normalised to forward slashes internally. Path checks reject drive letters, UNC paths and `..` on every platform, and processes are spawned without a shell.
