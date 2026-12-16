---
name: status
description: Show PlayerMind status for this project: index freshness, findings, experiments by level, stale results and live runs waiting for observations.
argument-hint: ""
allowed-tools: [mcp__plugin_playermind_playermind__playermind_status, mcp__plugin_playermind_playermind__playermind_memory]
---

# Status

Call `playermind_status` and relay it in a few lines. If there are stale results, suggest `/playermind:verify`. If live runs are awaiting observations, name them.
