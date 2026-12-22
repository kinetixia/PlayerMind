# Audit, 0.6.0 (18 December 2026)

> **0.7.0 correction.** The conclusion below about Git was too broad. A local run of the existing regression test showed that `diff-index` could invoke a configured filter even without an explicit refresh. Revision tracking now compares raw bytes against the HEAD tree. The same test passes with the replacement. This document otherwise describes the earlier release.

A check of every point in an outside review of 0.5.0, done on the whole repository at commit `898cd57`. For each point: what the code actually did, whether it was a real defect, the test that reproduces it, and what changed. Points that turned out not to be defects say so.

Baseline before any change: `npm test` 108 of 108 pass, `tsc` clean, `npm run bench` on the fixtures all expected mechanics and rules found.

## Summary

| # | Point from the review | Verdict | Fixed in 0.6.0 | Regression test (`test/audit-060.test.ts`) |
|---|---|---|---|---|
| 1 | `O_NOFOLLOW` missing on Windows | **Defect** (narrow): no check at all on Windows between listing and opening a file | Yes: inode check on every platform | `readFileNoFollow: refuses a symlink, and a file swapped...` |
| 2 | Trust boundaries while scanning | **Two defects** found: `.playermindignore` bypassed when a git revision is read; a custom profile linked to any file leaked its first characters | Yes | `.playermindignore also applies...`, `a custom profile that links to a private file...` |
| 3 | Running the creator's commands | **Defect**: test commands kept running after playermind was stopped (Ctrl+C, Claude Code closing the server), with no timeout left. Also: a test folder could be a link out of the project | Yes | `test commands don't outlive playermind...`, `a cancelled request stops...`, `test commands can't run in a folder that is a link...` |
| 4 | Call chains limited to 6 levels | **Defect** (reporting): a chain cut at the limit was silently treated like a checked value | Yes: reported as partial, limit configurable, work budget added | `a chain longer than the depth limit is reported...`, `mutually recursive functions...` |
| 5 | Custom Luau parser | **Not a defect** in practice: fuzzing found no crash. One hardening gap: a single file failing would have stopped the whole scan | Yes: per-file isolation | `a script that can't be read during analysis...`, `modern Luau syntax is read...` |
| 6 | Hypotheses shown as facts | **Defect**: runs that executed nothing (a code reading, an economy calculation) were shown as `PASS` | Yes: test status PASS / FAIL / BLOCKED / NOT_VERIFIED, certainty CONFIRMED / LIKELY / POTENTIAL / NOT_VERIFIED | `test status: PASS and FAIL only when something ran`, `certainty: ...` |
| 7 | Benchmarks not reproducible | **Partly true**: the numbers reproduce exactly, but commits weren't pinned, so nobody else could rerun them | Yes: pinned manifest + `scripts/repro.mjs` | `node scripts/repro.mjs bench/set6.json` (25 of 25 games match) |

## 1. Reading files without following links

**What the code did.** `readNoFollow()` in `src/scan/scanner.ts` opened files with `O_NOFOLLOW` on Linux and macOS and with no flag on Windows. The scanner skips entries that `readdir` reports as links, so a link that is already there is never followed on any platform. The gap is a race: between listing a folder and opening a file, something on the machine swaps the file for a symlink or junction. On POSIX `O_NOFOLLOW` refuses it; on Windows the open followed it. The same was true for folders on every platform: a folder swapped for a link after its parent was listed was walked into.

**Who could exploit it.** Only a process already running on the machine as the user, timing the swap during a scan. A downloaded project on its own can't race. Low severity, but the old docs claimed `O_NOFOLLOW` protection without saying Windows lacked it.

**Fix.** `readFileNoFollow()` in `src/util/fsSafe.ts`, used for every file playermind reads (scanner, ignore files, its own JSON, profiles): `lstat` first, open (with `O_NOFOLLOW` where it exists), then `fstat` the open handle and refuse the read if device or inode differ. That catches a swap on Windows too. The read also stops at the size limit plus one byte, so a file that grows after the check can't make it read more. Folders are re-checked (`lstat` + real path inside the project) right before they're listed.

**Limits that remain** (now in SECURITY.md): hard links look like ordinary files; file systems without stable inode numbers (FAT, some network drives) make the inode check blind; there is still a window between the folder re-check and its listing. Node has no `openat`, so a fully race-free walk isn't possible without native code.

## 2. Trust boundaries while scanning

Checked: every place that reads a file (`grep readFile` and all callers of the fs helpers). Path arguments from tools go through `resolveInside` (rejects `..`, absolute, drive, UNC, NUL), the scanner never follows links, `.playermind/` and its sub-folders are refused if linked.

**Defect 2a: `.playermindignore` bypass through git.** `/playermind:compare` and `/playermind:impact` read old revisions with `git ls-tree` + `cat-file`. That path applied the built-in secret patterns and the `exclude` list from config, but not `.playermindignore`. A folder the creator had excluded was read back from history. Fixed: the working tree's `.playermindignore` applies to git snapshots too.

**Defect 2b (found during this audit, not in the review): profile files leaked file content.** Custom profiles in `.playermind/profiles/*.json` were read with plain `readFile`, and a JSON error was reported with Node's message, which quotes the start of the input. A hostile project could ship `.playermind/profiles/x.json` as a link to any file the user can read, and `playermind profiles` (or Claude through MCP) printed its first characters: `Unexpected token 'T', "TOP-SECRET"... is not valid JSON`. Fixed: profiles go through the same reader as playermind's other JSON (links refused, errors never quote content).

## 3. Running the creator's test commands

Checked: all three places that start processes. `git` in `src/compare/sources.ts` (argv only, hooks/fsmonitor/pager off, revisions validated) is fine. Test commands in `src/checks/tests.ts`: argv only, no shell, minimal environment, explicit approval stored outside the project, timeout that kills the process group. No shell injection is possible: there is no shell.

**Defect 3a: orphaned test processes.** Test commands run in their own process group so a timeout can kill grandchildren. Side effect: Ctrl+C doesn't reach them, and the timeout timer lives in playermind. Reproduced: start a test command, send SIGTERM or SIGINT to playermind, and the test keeps running with no limit. Same when Claude Code closes the MCP server. Fixed: running tests are tracked and killed on exit, SIGINT, SIGTERM and SIGHUP; the MCP server stops them on `notifications/cancelled` (handled immediately, not after the request it cancels) and when the client disconnects. On Windows the whole tree is stopped with `taskkill /T` (before, only the first process was killed on timeout).

**Defect 3b: test folder through a link.** `cwd` was checked lexically but not for links, so `"cwd": "tools"` could be a link to anywhere. Fixed: the real path must be inside the project; otherwise the command isn't started and the run is BLOCKED.

**Shown before approval** (new): each command with its folder and timeout, plus a plain statement that it runs as the user, isn't a sandbox, and gets no API keys.

**Not done:** memory limits. Node has no portable way to cap a child's memory; it would need OS tools (cgroups, job objects). Documented as a limit.

## 4. Call-chain depth

`MAX_HOPS = 6` in `src/analyze/flow.ts` stops a search for where a client value ends up. The limit exists to bound cost; cycles were already handled by a visited set.

**Defect.** When a search hit the limit it returned "no chain", the same answer as "the value is checked". A remote whose value travels 7 functions deep before an unchecked write produced no finding and no warning. Reproduced with a generated 10-function chain.

**Fix.** Searches that stop at the depth limit, or at a new work budget (5,000 functions visited per search), are recorded and reported in the analysis as `Partial analysis: ... followed for 6 calls ... whether they are checked further down is unknown`. `maxCallDepth` in `.playermind/config.json` raises the limit up to 32. Results are unchanged otherwise: on the 25 held-out games, the findings are identical to 0.5.0 and no game hit the limit.

## 5. The Luau reader

playermind has a tokenizer and a constant-table reader, not a full parser or interpreter. What it handles and doesn't is listed in [docs/LUAU_SUPPORT.md](docs/LUAU_SUPPORT.md).

Fuzzed with hostile inputs (20,000 nested tables, parentheses, `if` blocks, 5,000 nested functions and interpolated strings, a 200,000-term expression, random symbol soup): no crash, each under 0.2 s. So the parser itself didn't need changes. What was missing was isolation: one file throwing (or vanishing between the scan and its analysis) would have stopped the whole analysis. Now that file is skipped and reported (`analysisFailed` in the stats and a `Partial analysis` note).

Using the official Luau parser was considered and not done: it's C++, it would need a native build or WebAssembly on every platform, and the plugin has no runtime dependencies on purpose.

## 6. Honest labels

**Defect.** A level A run could pass on the code reading alone ("every remote handler checks its arguments"), and a level B run could pass or fail on the economy calculation. Both showed `outcome PASS` / `FAIL`, the same as a run where the creator's tests actually executed.

**Fix.** Two fixed vocabularies, derived (nothing stored changes, old runs read fine):

- Runs get a test status: **PASS** / **FAIL** only when something executed (approved test commands, or a live Studio run); **BLOCKED** when it couldn't run (command didn't start, live run abandoned); **NOT_VERIFIED** otherwise, with what the reading or calculation said (`nothing was executed; the economy calculation says pass`).
- Findings get a certainty: **CONFIRMED** (observed live, or a precise rule with high confidence), **LIKELY**, **POTENTIAL** (low-confidence pattern), **NOT_VERIFIED** (hypothesis). Every finding also says it's a static reading, not reproduced in Studio, unless a live run says otherwise.

Raw `outcome`, `status` and `confidence` stay in the data for compatibility.

## 7. Benchmarks

**Reproduced.** Set 6 (25 games cloned after the 0.5.0 freeze) was cloned again and analysed with 0.5.0 (`898cd57`) and the version before it (`d42875d`): 18 findings against 13, 6 added and 1 removed, exactly as BENCHMARKS.md says. Of the 6 added findings, 4 were checked again by hand here (the two Codenames-Roblox shop findings, StoneAcademyObby's receipt, currents' `Unblock`) and the verdicts agree.

**What was missing.** The game list had no commits, so a rerun months later would analyse different code. Now `bench/set6.json` pins each game's commit with its expected findings, and `node scripts/repro.mjs bench/set6.json` clones by commit, analyses, and diffs. Today: 25 of 25 match.

**What the numbers are and aren't.** The precision figures (3 of 6, 16 of 41) are the author's hand checks of findings that changed between versions; findings both versions report weren't re-scored. The "1,486 of 1,486 planted bugs" are bugs written by the same person who wrote the rules: they show the rules work inside real code layouts, not how often real games have these bugs. Recall on real bugs nobody planted hasn't been measured. No independent party has rerun any of this.

## Part II: what was built, and what wasn't

| Item | Done in 0.6.0 | Not done, and why |
|---|---|---|
| 8. Player agents | `/playermind:agents`: beginner, casual, competitive, explorer, grinder and exploit tester. Each has a written decision rule and a measurable goal, plays through the economy model, and logs every decision with its reason. | They don't play the game: there is no game to play offline. Labelled as a model everywhere. Measured on 25 held-out games before shipping: their problem reports were wrong whenever the economy reading was uncertain, so they're withheld unless the economy was read with high confidence in a simulator or tycoon (details in BENCHMARKS.md). |
| 9. Player behaviour | Existing economy timing per profile plus the agents' quit points, monotony and content-runs-out | No telemetry is read. Nothing predicts retention. |
| 10. Game QA in Studio | Unchanged: level C protocols that Claude runs through Roblox's Studio MCP, with PASS / FAIL only from recorded observations | Can't be built or tested here without Studio. |
| 11. Deeper code understanding | Chains now report where they stop; per-file isolation | A real AST, data flow beyond function summaries, and concurrency analysis are larger projects (ROADMAP.md). |
| 12. Economy | Already in 0.5.0 (`/playermind:economy`); the exploit-tester agent adds abuse checks on the same model | A check for "one item, several prices" was tried: 23 hits on 4 held-out games, all wrong (level numbers, crafting recipes). Removed before release. |
| 14. History | `/playermind:history`: every analysis that changes the result is stored (format version 1, last 50 kept); diff of any two scans: new, gone, and **came back after a fix**, files added/removed/changed; `clear` deletes it | Snapshots hold finding ids, titles, rule, severity, location and per-file hashes. No source text, evidence, or config values. |
| 15. Reports | Certainty and test status in Markdown, HTML and MCP output; scan diff after each analysis | |
| 17. Performance | Measured before and after on 25 real games: total within run-to-run noise (4.3–4.5 s before, 4.5–4.6 s after), median game +7 ms (history snapshot and the extra checks on each read) | |
