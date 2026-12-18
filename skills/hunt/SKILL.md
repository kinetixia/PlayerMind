---
name: hunt
description: Investigate bugs and exploits step by step. Rank suspects, read the code, plan a test, run it live when Studio is connected, collect evidence, propose a fix and a regression check, and wait for approval before changing anything sensitive.
argument-hint: "[finding id or area]"
allowed-tools: [mcp__plugin_playermind_playermind__playermind_security, mcp__plugin_playermind_playermind__playermind_friction, mcp__plugin_playermind_playermind__playermind_map, mcp__plugin_playermind_playermind__playermind_query, mcp__plugin_playermind_playermind__playermind_experiment, mcp__plugin_playermind_playermind__playermind_record_observation, mcp__plugin_playermind_playermind__playermind_finish_run, mcp__plugin_playermind_playermind__playermind_verify, mcp__plugin_playermind_playermind__playermind_impact]
---

# Bug hunt

Arguments: $ARGUMENTS

Work one suspect at a time, and keep a short log of what was read, run and seen.

1. **Rank.** Call `playermind_security` and `playermind_friction`. Pick the suspect from the argument, or the highest-impact one that isn't informational.
2. **Read.** Open only the lines the finding points to, and the path across modules if there is one (`playermind_map` with `file`). Decide whether the code really does what the finding says. If it doesn't, say so and move on.
3. **Plan a test.** Write the scenario: starting state, the exact action (for example "fire Give with count = -1000"), and the expected safe result. Use the finding's retest line as the base.
4. **Run it only in a safe place.** If Roblox Studio is connected, run the matching journey at level C (`playermind_experiment` with `level: "C"`) in a test place, and record what you see with `playermind_record_observation`. Never run destructive tests in a published game or against real player DataStores; if you can't tell which place is open, stop and ask. Without Studio, say the suspect stays unconfirmed.
5. **Collect evidence.** Finish the run with `playermind_finish_run`. Only a live observation counts as reproduced.
6. **Propose a fix** as a diff, plus a regression check: the static rule that must clear and, if there's a test framework, a test that fires the bad input.
7. **Stop for approval** before applying anything that changes security, saving, purchases or economy values. Apply small, non-sensitive fixes only if the creator asked for that.
8. **Confirm.** After the fix, call `playermind_verify` and `playermind_impact`, and repeat the live test if one was run.
