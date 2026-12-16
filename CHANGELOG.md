# Changelog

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
