---
name: economy
description: Economy balance of a Roblox game, calculated from its config. Time to progress per player profile, payback per upgrade, useless upgrades, sell-back loops, drop odds and free-to-play vs paid. Also purchase forecasts, rule-based players that go through the economy, and reports from a CSV with retention or drop-off.
argument-hint: "[forecast|agents|metrics]"
allowed-tools: [mcp__plugin_playermind_playermind__playermind_economy, mcp__plugin_playermind_playermind__playermind_compare, mcp__plugin_playermind_playermind__playermind_query, mcp__plugin_playermind_playermind__playermind_forecast, mcp__plugin_playermind_playermind__playermind_agents, mcp__plugin_playermind_playermind__playermind_experiment, mcp__plugin_playermind_playermind__playermind_metrics, mcp__plugin_playermind_playermind__playermind_journeys]
---

# Economy report

Arguments: $ARGUMENTS

If the arguments start with one of these words, or the request is about it, follow that file instead of the steps below:

- `forecast`: purchase timing and drop chances when players vary in pace, or two configurations side by side. Read `references/forecast.md`.
- `agents`: where six rule-based players quit, get stuck or find an abuse in the model. Read `references/agents.md`.
- `metrics`: a CSV with daily cohorts, retention, session length or drop-off. Read `references/metrics.md`.

1. Call `playermind_economy`.
2. Lead with what a designer would change: loops first, then upgrades that add nothing or are dominated, then a dominant buying order, then pacing (first purchase, content that runs out, walls), then drop odds and the free-to-play gap.
3. Every number here is calculated from config values under stated assumptions (level B). Say so once, and repeat the assumption that matters for each conclusion (for example the selected multiplier rule and its evidence). Never present them as what real players do.
4. If a value looks wrong (an item read as a price that isn't one), say which and point to its `file:line`.
5. To try a change without editing code, suggest `/playermind:experiment compare --set "<path>=<value>" --metric secondsToFirstItem --expect decrease`.
