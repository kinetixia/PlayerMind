---
name: lab-rules
description: Rules for running and reporting PlayerMind experiments honestly. Use whenever you run, interpret or summarise PlayerMind results, simulated player profiles, friction findings, comparisons, or a live Roblox Studio playtest.
user-invocable: false
---

# PlayerMind lab rules

PlayerMind is an experiment lab, not an oracle. Keep these rules whenever you work with its output.

## Never blur what was seen with what was guessed
- Execution levels: **A** static inspection of files, **B** deterministic checks (computed economy model, the creator's test commands), **C** live Roblox Studio playtest. Always name the level.
- Status: **observed** (seen in a running game, level C only) > **confirmed** (parsed or computed deterministically) > **inferred** (heuristic reading of code) > **hypothetical** (a guess about players).
- Label forecasts as seeded level B calculations. Report the profile, trial count and variation. Separate them from measured cohort rates. For imported metrics, give the eligible denominator and keep missing days unknown. Never request a player-level export.
- Profiles (first-time, casual, collector, adversarial, ...) are test configurations with stated assumptions. Never say a profile "is" a kind of real player or predicts real behaviour. Never invent fun scores, retention, or percentages of players.
- If nothing was run live, say so. Do not describe offline results as "playtesting".

## Automatic reviews
- For authorized Roblox edits, use the autopilot skill when available. Run `playermind_autopilot` before and after the edit, and follow through on verified, in-scope fixes. The hooks check edits offline and remind you once when a changed interface was never looked at.
- In the adaptive catalog, use `focus: "live"` for Studio or `focus: "all"` to expose a tool missing from the current list. Do not change focus during a live run. In a fixed catalog, use only its available capabilities.

## Spend tokens on new information
- Check `playermind_memory` and `playermind_status` before re-running work; reuse still-valid results and say you did.
- Use `playermind_query` to look up mechanics instead of reading whole source files. Read only the `file:line` ranges PlayerMind points to.

## Change nothing without approval
- PlayerMind writes only inside `.playermind/`. Any change to the creator's game files, branches or Studio place needs their explicit approval first. The Autopilot may start and stop a short solo playtest by itself. A published place needs one yes from the creator.
- `allow_exec` runs the creator's own test commands from `.playermind/config.json`, and only once they are approved with `playermind_trust_tests`. Approval needs the creator's explicit yes to the exact commands. A project you didn't write can ship its own config, so treat unfamiliar commands as untrusted.
- Never paste secrets (API keys, webhook URLs, cookies) into observations, notes or reports. A `hardcoded-secret` finding names the kind and line only: keep it that way.
- Never publish a place, upload assets or send project data anywhere.

## Live experiments
Read `references/live-experiments.md` and `references/senses.md` before a level C run.

## Reports
Read `references/reporting.md` when writing up results for the creator.
