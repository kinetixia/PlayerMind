---
name: journeys
description: Propose evidence-grounded player journeys (onboarding, first reward, first upgrade, progression, shop, inventory, session flow, multiplayer, adversarial) for the creator to approve.
argument-hint: ""
allowed-tools: [mcp__plugin_playermind_playermind__playermind_journeys, mcp__plugin_playermind_playermind__playermind_profiles, mcp__plugin_playermind_playermind__playermind_memory]
---

# Propose player journeys

1. Call `playermind_journeys`. Request `full: true` for detailed steps or rationale.
2. Check `playermind_memory` for journeys that already have still-valid results, so you don't propose re-running them.
3. Show each journey in two or three lines: what it checks, which profiles, which levels are available here (A read the code, B numbers or tests, C live Studio playtest), and any step that has no code evidence.
4. Recommend at most three journeys to run first, starting with the ones that can reach level B or C, and ask the creator which to run. Do not run experiments before the creator picks.
5. Profiles are test configurations, not real players. If the creator wants a different kind of player, offer to create a custom profile with `playermind_profiles` (`add`: an object with `id`, `name`, and any of goals, priorities, allowedActions, stoppingConditions, signals, assumptions, params {actionsPerMinute, patienceSeconds, sessionMinutes}).
