# Changelog

## 0.2.0 (17 December 2026)

A security pass. It assumes the project being analysed may have been written by someone else.

- Test commands from `.playermind/config.json` now run only after you approve the exact commands (`/playermind:verify` asks, or `playermind trust-tests`). Approval is stored outside the project and resets when the commands change. Test commands get a minimal environment with no API keys or tokens, and a timeout now also stops their child processes.
- Git is used in a way a hostile `.git/config` can't hijack: no fsmonitor, hooks, filters, pagers or external diff tools, and the working-tree check no longer uses `git status`.
- Gitignore matching was rewritten without regular expressions. A crafted `.gitignore` could previously freeze the scanner or crash it with an invalid pattern.
- `.playermind/` or its sub-folders being a symlink is refused, PlayerMind's JSON files are never read through symlinks, and JSON errors don't echo file contents.
- The MCP server answers malformed messages with an error instead of getting stuck, and schema checks no longer accept inherited names like `constructor`.
- HTML reports allow only their own script, by hash. Inline scripts and event handlers are blocked.
- Redaction is linear-time and works field by field, so it can't corrupt structured observations.
- The scanner caps ignore-file size, source-file count (25,000) and folder depth (64), and opens files without following symlinks.
- New rule `integrity/hardcoded-secret`: Discord webhooks, `.ROBLOSECURITY` cookies, API keys and similar in scripts. It's critical when the script replicates to players. The value itself is never copied.
- 9 new tests (48 total).

## 0.1.0 (16 December 2026)

The first release.

- Claude Code plugin `playermind` with the commands init, analyze, journeys, experiment, compare, friction, verify, status and doctor, plus a background lab-rules skill.
- A local MCP server with 14 tools (no network, no dependencies) and a matching `playermind` CLI.
- Scans Luau and Rojo projects while respecting `.gitignore`, `.playermindignore` and secret-file rules. Results are cached by file hash.
- Detects currencies, leaderstats, remotes, DataStores, shops, upgrades, pets, eggs, checkpoints, hazards, rounds, teams, tutorials, UI entry points and monetization, each with `file:line` evidence.
- Static checks for remote trust, reward cooldowns, DataStore safety, saving on leave and shutdown, receipt handling, unresolved requires, unhandled remotes, onboarding and feedback.
- Eight built-in player profiles, which you can edit or extend.
- Journeys built from the code, with experiments at level A (static), B (economy model or your own test commands) and C (live Studio playtest recorded through the Studio MCP).
- Baseline-vs-variant comparison over git revisions, the working tree, worktrees or value overrides, with confounders listed.
- A friction map as Markdown and an offline HTML report.
- Result validity tracking: results go stale when the files, profile, engine or economy they depend on change.
- Five test fixtures, 39 offline tests and an offline benchmark.
