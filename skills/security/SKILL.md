---
name: security
description: Security audit of the Roblox game. Lists exploits split into confirmed in code, possible, and reproduced live, each with file:line, the path the client value takes across modules, what an attacker needs, the impact and a fix.
argument-hint: ""
allowed-tools: [mcp__plugin_playermind_playermind__playermind_security, mcp__plugin_playermind_playermind__playermind_map, mcp__plugin_playermind_playermind__playermind_query]
---

# Security audit

1. Call `playermind_security`. It runs the analysis if needed.
2. Keep its three groups apart and in its order: reproduced in a live playtest, confirmed in code, possible. Never move a finding to a more certain group, and never say an exploit "works" or was "tested" unless it's in the live group.
3. For the top findings (at most five), read the lines each one points to before explaining it. Say if the code contradicts the finding.
4. For each, write: what a cheater does, what they get, where (`file:line`, plus the path across modules when there is one), how sure (confidence and group), and the fix as a concrete change.
5. Mention the coverage line: handlers that couldn't be followed are not checked.
6. Don't change any code until the creator picks a finding. Security fixes change gameplay rules, so show the diff and wait for a yes. Afterwards suggest `/playermind:verify`.
7. To reproduce a finding, only use a test place with Roblox Studio connected (`/playermind:experiment J-adversarial adversarial --level C`). Never fire exploit tests against a live game or its real DataStores.
