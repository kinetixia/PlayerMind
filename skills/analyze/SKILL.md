---
name: analyze
description: Show game type, mechanics with file and line evidence, model assumptions and top risks.
argument-hint: "[--force] [--full]"
allowed-tools: [mcp__plugin_playermind_playermind__playermind_analyze, mcp__plugin_playermind_playermind__playermind_query]
---

# Analyse

Call `playermind_analyze`. Map `--force` and `--full` to booleans. Report the game type, systems, economy and top findings with confidence and file references. State scan limitations. Inferred mechanics are estimates. Use `playermind_query` to focus on one kind, name or file. Follow its next offset when needed. For detailed assumptions, extra results and unknowns use `full: true`.
