---
name: forecast
description: Estimate purchase timing and drop probabilities under variable player pace, with a reproducible comparison of two economy configurations.
argument-hint: "[--profile ID] [--trials N] [--spread PERCENT] [--seed N] [--set key=value]"
allowed-tools: [mcp__plugin_playermind_playermind__playermind_forecast, mcp__plugin_playermind_playermind__playermind_economy]
---

# Session forecast

Call `playermind_forecast` with the requested profile, seed, trials, spread and numeric overrides. Use `playermind_economy` if the creator needs an item path.

Report the first purchase, P50 and P90 timing, the share reaching each relevant milestone, and any change under matched samples. Flag changes in the first item. State the pace distribution, seed and input confidence. Drop budgets are independent of purchases. Label results as model calculations and keep the distinction from measured retention.
