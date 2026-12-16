---
name: init
description: Set up PlayerMind in the current Roblox project (creates a local, git-ignored .playermind/ folder and builds the first index).
argument-hint: ""
allowed-tools: [mcp__plugin_playermind_playermind__playermind_init, mcp__plugin_playermind_playermind__playermind_status]
---

# Initialise PlayerMind

1. Tell the creator in one line what will happen: a `.playermind/` folder is created in this project with its own `.gitignore`, no existing file is changed, nothing leaves the computer.
2. Call `playermind_init`.
3. Report the result in a few lines: game type and confidence, number of Luau files, number of excluded files (mention that secret-looking files such as `.env` are never read), and the next step (`/playermind:analyze` or `/playermind:journeys`).

If the project has no Luau files, explain that PlayerMind needs scripts on disk (for example a Rojo project). For Studio-only places, suggest exporting scripts with Rojo or connecting the Roblox Studio MCP for live runs.
