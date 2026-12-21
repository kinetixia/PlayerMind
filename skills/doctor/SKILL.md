---
name: doctor
description: Diagnose PlayerMind setup problems (Node, workspace, config, profiles, git, Rojo, secret exclusion, Roblox Studio MCP availability).
argument-hint: ""
allowed-tools: [mcp__plugin_playermind_playermind__playermind_doctor, mcp__plugin_playermind_playermind__playermind_studio]
---

# Doctor

1. Call `playermind_doctor`.
2. If the Roblox Studio line passes, call `playermind_studio` to see whether an open place answers. PlayerMind reads from Studio through its own connection.
3. Check your own tool list for the Roblox Studio MCP (a tool named `list_roblox_studios`). You need it to play. PlayerMind cannot see other MCP servers, so this part is yours to report.
   - Present: live (level C) experiments are possible once a place is open.
   - Absent: offline levels A and B still work. For live runs the creator needs Roblox Studio on Windows or macOS, "Enable Studio as MCP server" switched on, and the Studio MCP connected to Claude Code (Roblox publishes an official Claude Code plugin for this).
4. For each FAIL line, give the exact fix.
