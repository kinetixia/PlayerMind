---
name: map
description: Map the game's architecture. Remotes from client to server and what state they reach, the modules everything depends on, saved data and Robux code; or one file's dependencies and what a change there touches.
argument-hint: "[file path or remote name]"
allowed-tools: [mcp__plugin_playermind_playermind__playermind_map, mcp__plugin_playermind_playermind__playermind_query]
---

# System map

Arguments: $ARGUMENTS

1. If the argument looks like a file path, call `playermind_map` with `file`. If it's a word, call it with `remote`. Otherwise call it with nothing.
2. Explain the game's structure in a few short paragraphs: how the client talks to the server, which modules are central, where data is saved and where Robux purchases are handled.
3. Point out remotes with no server handler and remotes whose arguments reach state unchecked, with `file:line`.
4. For one file, say what depends on it and what a change there can break.
