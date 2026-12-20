---
name: economy
description: Economy balance report calculated from the game's config. Time to progress per player profile, payback per upgrade, useless or dominated upgrades, shop order vs best order, sell-back loops, drop odds and free-to-play vs paid.
argument-hint: ""
allowed-tools: [mcp__plugin_playermind_playermind__playermind_economy, mcp__plugin_playermind_playermind__playermind_compare, mcp__plugin_playermind_playermind__playermind_query]
---

# Economy report

1. Call `playermind_economy`.
2. Lead with what a designer would change: loops first, then upgrades that add nothing or are dominated, then a dominant buying order, then pacing (first purchase, content that runs out, walls), then drop odds and the free-to-play gap.
3. Every number here is calculated from config values under stated assumptions (level B). Say so once, and repeat the assumption that matters for each conclusion (for example the selected multiplier rule and its evidence). Never present them as what real players do.
4. If a value looks wrong (an item read as a price that isn't one), say which and point to its `file:line`.
5. To try a change without editing code, suggest `/playermind:compare --set "<path>=<value>" --metric secondsToFirstItem --expect decrease`.
