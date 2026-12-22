---
name: start
description: First run and overview of a Roblox project. Sets PlayerMind up, shows the three findings that matter most with evidence and a fix, and answers what the game contains, what state the project is in, which place is open in Studio, how to update PlayerMind or why it does not work.
argument-hint: "[friction|analyze|map|studio|status|updates|doctor]"
allowed-tools: [mcp__plugin_playermind_playermind__playermind_init, mcp__plugin_playermind_playermind__playermind_status, mcp__plugin_playermind_playermind__playermind_friction, mcp__plugin_playermind_playermind__playermind_rehearse, mcp__plugin_playermind_playermind__playermind_query, mcp__plugin_playermind_playermind__playermind_analyze, mcp__plugin_playermind_playermind__playermind_map, mcp__plugin_playermind_playermind__playermind_studio, mcp__plugin_playermind_playermind__playermind_memory, mcp__plugin_playermind_playermind__playermind_update_status, mcp__plugin_playermind_playermind__playermind_doctor]
---

# Start here

Arguments: $ARGUMENTS

If the arguments start with one of these words, or the request is about it, follow that file instead of the steps below:

- `friction`: the full list of findings as a map and an offline report. Read `references/friction.md`.
- `analyze`: game type, systems and mechanics with file and line. Read `references/analyze.md`.
- `map`: how remotes, modules, saved data and Robux code connect, or what one file touches. Read `references/map.md`.
- `studio`: the place open in Studio, or a game whose scripts are not on disk. Read `references/studio.md`.
- `status`: fresh and stale results, live runs that wait. Read `references/status.md`.
- `updates`: the installed version and how new ones arrive. Read `references/updates.md`.
- `doctor`: something about the setup does not work. Read `references/doctor.md`.

The goal is one useful result fast, not a tour of every feature.

1. Call `playermind_status`. If the project isn't set up yet, say in one line that a git-ignored `.playermind/` folder will be created and project files stay local, then call `playermind_init`. If the folder has no Luau scripts, PlayerMind reads them from the open Studio place. If it reports that none is open, ask the creator to open the place with Studio's MCP server enabled, or use `/playermind:start studio`.
2. Call `playermind_friction`. It analyses the game and writes the report.
3. Pick at most three findings, in the order returned (the list is already sorted by impact: exploits and data loss first, guesses last). Skip any finding whose verdict is "informational" unless fewer than three others exist.
4. For each one, write four short lines:
   - what's wrong, in one sentence a creator understands;
   - the evidence: `file:line` and what the code does there;
   - how sure it is: the verdict (confirmed / suspected / informational) and what it rests on, exactly as the report says;
   - the fix, as a concrete change to that code.
5. Read the lines a finding points to before proposing a code change, and say if what you see there contradicts the finding.
6. End with one question: which finding should be fixed first. Change code only after the creator picks one, then suggest `/playermind:verify` to confirm the fix.
7. When the report says that something appeared in a simulated run, it really happened when the game's code ran. `playermind_rehearse` tells what led to it.
8. Mention once that `.playermind/reports/latest.html` has the full map. Don't list the rest of the findings unless asked.
