---
name: security
description: Security audit of the Roblox game. Lists exploits split into confirmed in code, possible, and reproduced live, each with file:line, what an attacker needs, the impact and a fix. Also hunts one bug or exploit step by step until it is confirmed or ruled out.
argument-hint: "[hunt] [finding id or area]"
allowed-tools: [mcp__plugin_playermind_playermind__playermind_security, mcp__plugin_playermind_playermind__playermind_map, mcp__plugin_playermind_playermind__playermind_query, mcp__plugin_playermind_playermind__playermind_friction, mcp__plugin_playermind_playermind__playermind_experiment, mcp__plugin_playermind_playermind__playermind_record_observation, mcp__plugin_playermind_playermind__playermind_finish_run, mcp__plugin_playermind_playermind__playermind_verify, mcp__plugin_playermind_playermind__playermind_impact]
---

# Security audit

Arguments: $ARGUMENTS

If the arguments start with one of these words, or the request is about it, follow that file instead of the steps below:

- `hunt`: one suspect followed from the code to a test, a fix and a regression check. Read `references/hunt.md`.

1. Call `playermind_security`. It runs the analysis if needed.
2. Keep its three groups apart and in its order: reproduced in a live playtest, confirmed in code, possible. Never move a finding to a more certain group, and never say an exploit "works" or was "tested" unless it's in the live group.
3. For the top findings (at most five), read the lines each one points to before explaining it. Say if the code contradicts the finding.
4. For each, write: what a cheater does, what they get, where (`file:line`, plus the path across modules when there is one), how sure (confidence and group), and the fix as a concrete change.
5. Mention the coverage line: handlers that couldn't be followed are not checked.
6. Don't change any code until the creator picks a finding. Security fixes change gameplay rules, so show the diff and wait for a yes. Afterwards suggest `/playermind:verify`.
7. To reproduce a finding, only use a test place with Roblox Studio connected (`/playermind:experiment J-adversarial adversarial --level C`). Never fire exploit tests against a live game or its real DataStores.
