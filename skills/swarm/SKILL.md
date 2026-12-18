---
name: swarm
description: Run six player agents (new, casual, competitive, exploit hunter, free-to-play, advanced) over the same evidence, each with its own goal and strategy, and see where each would get stuck, bored or exploit the game.
argument-hint: ""
allowed-tools: [mcp__plugin_playermind_playermind__playermind_swarm, mcp__plugin_playermind_playermind__playermind_experiment, mcp__plugin_playermind_playermind__playermind_economy]
---

# Player swarm

1. Call `playermind_swarm`.
2. For each agent, give its two or three most useful conclusions with their tag: code, calculated, hypothesis or seen live. Keep the tags. Never turn a hypothesis into a fact.
3. These agents don't play the game and don't model real people. Say that once, plainly.
4. End with the live tests worth running first (the lines tagged "live test needed") if Roblox Studio is connected, and offer to start one.
