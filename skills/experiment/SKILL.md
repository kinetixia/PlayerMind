---
name: experiment
description: Test a player journey in a Roblox game for a profile at the highest level that is genuinely available (static, deterministic, or a live Roblox Studio playtest). Also proposes journeys, previews many at once, compares two designs or versions, and lists where different players would get stuck.
argument-hint: "<journey-id> <profile-id> [--level A|B|C] [--device desktop|phone|tablet|gamepad] [--players N] [--full] [--set key=value] | journeys | compare | matrix | swarm"
---

# Run an experiment

Arguments: $ARGUMENTS

If the arguments start with one of these words, or the request is about it, follow that file instead of the steps below:

- `journeys`: which journeys are worth testing in this game. Read `references/journeys.md`.
- `compare`: a baseline against a git revision, the working tree, another folder or changed numbers. Read `references/compare.md`.
- `matrix`: many journeys and profiles in one table. Read `references/matrix.md`.
- `swarm`: six kinds of players over the same evidence. Read `references/swarm.md`.

Read `../lab-rules/SKILL.md` first if you have not this session.

1. Parse the journey id and profile id. If either is missing, call `playermind_journeys` and ask.
2. Check `playermind_memory`. If a still-valid result exists for the same journey, profile and level, show it and ask whether to rerun.
3. Offline run (default): call `playermind_experiment` with `level: "auto"`. Pass `full: true` for `--full` or when formulas and detailed assumptions are needed.
   - `--set key=value` becomes `overrides` (numbers only; keys: `reward`, `start`, `passive` or an item path shown by analyze, e.g. `Upgrades[1].Price`).
   - To include the creator's own test commands, pass `allow_exec: true`. Test commands from `.playermind/config.json` never run until the creator approves them on this machine. To get approval: call `playermind_trust_tests` with no arguments, show the creator the exact commands it lists (copy them, don't summarise), and ask whether to run them. Only after an explicit yes, call `playermind_trust_tests` with the `hash` it gave. Never approve on the creator's behalf, and never approve commands that download or run anything from the internet without pointing that out.
4. Live run (`--level C`): pass `--device` and `--players` as `device` and `players`. Follow `../lab-rules/references/live-experiments.md` exactly. Without a connected Roblox Studio MCP, say so and stop; do not simulate a playtest in prose.
5. Report: outcome, level, the key metrics, the observations that drove the outcome, and the limitations. Say "inconclusive" plainly when it is. Never describe a level A or B result as a playtest.
