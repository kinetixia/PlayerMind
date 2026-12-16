---
name: doctor
description: Diagnose PlayerMind setup problems (Node, workspace, config, profiles, git, Rojo, secret exclusion, Roblox Studio MCP availability).
argument-hint: ""
allowed-tools: [mcp__plugin_playermind_playermind__playermind_doctor]
---

# Doctor

1. Call `playermind_doctor`.
2. Check your own tool list for the Roblox Studio MCP (a tool named `list_roblox_studios`). PlayerMind cannot see other MCP servers, so this part is yours to report.
   - Present: live (level C) experiments are possible once the creator picks a Studio instance.
   - Absent: offline levels A and B still work. For live runs the creator needs Roblox Studio on Windows or macOS, "Enable Studio as MCP server" switched on, and the Studio MCP connected to Claude Code (Roblox publishes an official Claude Code plugin for this).
3. For each FAIL line, give the exact fix.
