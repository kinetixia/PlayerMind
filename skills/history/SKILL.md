---
name: history
description: Compare this project's earlier PlayerMind scans - new findings, findings that came back after a fix (regressions), findings gone, and files added, removed or changed - or delete the stored history.
argument-hint: "[from] [to] | clear"
allowed-tools: [mcp__plugin_playermind_playermind__playermind_history]
---

# Scan history

1. Call `playermind_history`. With two arguments, pass them as `from` and `to` (a scan id, or a position: 1 is the oldest, -1 the latest).
2. Lead with what came back after being fixed: those are regressions. Then new findings, then what's gone.
3. A finding that's gone isn't proof of a fix: the code may have moved or a rule may have changed (the output says when PlayerMind itself changed between the scans). Suggest `/playermind:verify` to confirm.
4. Only when the creator asks to delete the history: confirm once, then call `playermind_history` with `clear: true`. It removes only `.playermind/history/`.
