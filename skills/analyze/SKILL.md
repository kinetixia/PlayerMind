---
name: analyze
description: Analyse the Roblox project and list its player-facing mechanics, economy, broken references and risks, each with file:line evidence and a confidence.
argument-hint: "[--force]"
allowed-tools: [mcp__plugin_playermind_playermind__playermind_analyze, mcp__plugin_playermind_playermind__playermind_query, mcp__plugin_playermind_playermind__playermind_memory]
---

# Analyse the project

Arguments: $ARGUMENTS

1. Call `playermind_analyze` (pass `force: true` only if the creator wrote `--force`). It is incremental, so unchanged files are not re-read.
2. Present the summary compactly:
   - game type and confidence, and what else scored;
   - the main systems (currency, shop/upgrades, pets/inventory, rounds, checkpoints, persistence, remotes) with one `file:line` each;
   - the economy model if present (start, reward, cheapest item);
   - broken requires and the top findings;
   - the "Unknowns" section verbatim in meaning: say plainly what could not be determined.
3. Label every item with its status. "confirmed" came from parsing code; "inferred" is a heuristic reading of names; never upgrade an inferred mechanic to a fact.
4. To answer follow-up questions, use `playermind_query` (by kind, name or file) before opening source files. Open a source file only when the query result is not enough, and then read only the referenced lines.
5. Offer the next step: `/playermind:journeys`.
