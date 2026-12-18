---
name: agents
description: Six rule-based player agents (beginner, casual, competitive, explorer, grinder, exploit tester) play through the economy read from the code and log every decision, to show where each would quit, get stuck, run out of things to do, or find an abuse. Model only.
argument-hint: "[decisions to show per agent]"
allowed-tools: [mcp__plugin_playermind_playermind__playermind_agents, mcp__plugin_playermind_playermind__playermind_economy, mcp__plugin_playermind_playermind__playermind_experiment]
---

# Player agents

1. Call `playermind_agents` (pass `decisions` if the creator wants the full log of each agent).
2. Say once, first, that this is a model: the agents follow fixed rules through the prices and rewards PlayerMind read from the code. Nothing ran in Roblox and no real player follows one rule.
3. If the output says problems were withheld (an uncertain economy reading, or a game where earning isn't a steady pace), say so plainly and don't present the leads as findings. Offer `/playermind:economy` to see what was read.
4. Otherwise, for each agent give: its goal and whether it was met in the model, the one or two problems that matter (quit point, softlock, monotony, content that runs out, dead currency, abuse) with file:line, and the decision that led there.
5. Every problem is a lead for a live check. End with the one live test that would settle the most important one (`/playermind:experiment <journey> <profile> --level C`) if Roblox Studio is connected.
