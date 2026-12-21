---
name: start
description: First run in a Roblox project. Sets PlayerMind up, analyses the game and shows the three findings that matter most, each with its evidence and a proposed fix, in a couple of minutes.
argument-hint: ""
allowed-tools: [mcp__plugin_playermind_playermind__playermind_init, mcp__plugin_playermind_playermind__playermind_status, mcp__plugin_playermind_playermind__playermind_friction, mcp__plugin_playermind_playermind__playermind_query]
---

# Start here

The goal is one useful result fast, not a tour of every feature.

1. Call `playermind_status`. If the project isn't set up yet, say in one line that a git-ignored `.playermind/` folder will be created and project files stay local, then call `playermind_init`. If the folder has no Luau scripts, PlayerMind reads them from the open Studio place. If it reports that none is open, ask the creator to open the place with Studio's MCP server enabled, or use `/playermind:studio`.
2. Call `playermind_friction`. It analyses the game and writes the report.
3. Pick at most three findings, in the order returned (the list is already sorted by impact: exploits and data loss first, guesses last). Skip any finding whose verdict is "informational" unless fewer than three others exist.
4. For each one, write four short lines:
   - what's wrong, in one sentence a creator understands;
   - the evidence: `file:line` and what the code does there;
   - how sure it is: the verdict (confirmed / suspected / informational) and what it rests on, exactly as the report says;
   - the fix, as a concrete change to that code.
5. Read the lines a finding points to before proposing a code change, and say if what you see there contradicts the finding.
6. End with one question: which finding should be fixed first. Change code only after the creator picks one, then suggest `/playermind:verify` to confirm the fix.
7. Mention once that `.playermind/reports/latest.html` has the full map. Don't list the rest of the findings unless asked.
