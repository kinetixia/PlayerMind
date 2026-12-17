# Benchmarks

Everything here is measured offline with `npm run bench` over the fixtures in `test/fixtures/`. Token counts are **estimates** (about 4 characters per token). They are not counted by a model's tokenizer.

## Run on 16 December 2026 (Node v22.23.5, linux-x64)

| fixture | source files | source tokens (est.) | summary tokens (est.) | game type right | expected mechanics found | expected rules fired | other findings | cold ms | warm ms | files reused (warm) | repeatable |
|---|---|---|---|---|---|---|---|---|---|---|---|
| simulator | 9 | 1391 | 930 | yes (simulator) | 10/10 | n/a | 0 | 41 | 12 | 8/9 | yes |
| tycoon | 4 | 648 | 625 | yes (tycoon) | 4/4 | 2/2 | 1 | 11 | 10 | 3/4 | yes |
| obby | 3 | 476 | 389 | yes (obby) | 4/4 | n/a | 0 | 10 | 9 | 2/3 | yes |
| rounds | 4 | 567 | 467 | yes (round-based) | 6/6 | 2/2 | 1 | 10 | 10 | 3/4 | yes |
| broken | 4 | 372 | 495 | yes (unknown) | 2/2 | 5/5 | 3 | 12 | 10 | 3/4 | yes |
| simulator+150 (synthetic) | 159 | 21098 | 931 | yes (simulator) | 10/10 | n/a | 0 | 73 | 22 | 158/159 | yes |

## What the columns mean

- **source tokens**: what Claude would read if it opened every scanned file.
- **summary tokens**: the size of PlayerMind's `analyze` output, which is what Claude reads instead.
- **expected mechanics / rules**: checked against hand-written ground truth in `scripts/bench-expected.json`. **other findings** are findings outside that list. They're not automatically wrong, but they're counted so noise stays visible.
- **cold / warm ms**: the first analysis, then a second one with nothing changed. **files reused** counts files served from the cache. The Rojo project file is always re-read on purpose.
- **repeatable**: two runs give the same mechanics and findings.

## Honest reading

- On the small fixtures PlayerMind **does not save tokens**. The summary is about as big as the code, and for `broken` it's bigger. Tiny projects are cheaper to read directly.
- The savings show up with size. On the synthetic 159-file project, the summary stays around 930 tokens against about 21,000 for the source. That's because the summary grows with the number of mechanics and findings, not the number of files.
- The synthetic case is generated filler (copies of plain modules) next to the simulator fixture. Real games have more varied code, so expect a smaller ratio than this.
- Detection on the fixtures was checked against fixtures we wrote with these detectors in mind. For real games, see the next section.

## Real games: run on 17 December 2026 (Node v22.23.5, Intel Xeon 2.1 GHz, 4 cores)

37 open-source Roblox games from GitHub, all Rojo or plain Luau projects with 6 to 450 scripts (3,312 scripts in total). They were read as untrusted data and never executed. They're split into three sets so the detectors couldn't be tuned on the games they were then scored on:

- **Set 1, tuning (13 games).** Used to find and fix false alarms.
- **Set 2, holdout (12 games).** Scored once on first contact, then fixed.
- **Set 3, clean (12 games).** Picked after every fix up to that point and scored on first contact. This is the most honest number below.

Every finding in sets 2 and 3 was checked by hand against the code.

### How the simulation works

`scripts/simulate.mjs` starts the MCP server the way Claude Code does (`CLAUDE_PROJECT_DIR` set to the game) and plays a full session over JSON-RPC: init, analyze cold and warm, journeys, one experiment per journey, a reuse call, an economy comparison when the game has income, the friction map, status, then an edit to one file and verify. It records the time and output size of every call, and the server's peak memory (VmHWM).

### Accuracy

| | findings | correct | precision |
|---|---|---|---|
| Set 3, first contact (clean) | 21 | 10 | **48%** |
| Set 3, after the fixes it prompted | 16 | 10 | 63% (tuned on this set, so optimistic) |
| Set 2, first contact | 85 | 66 | 78% (10/26 = 38% without RuRails, which alone had 55 real ones) |
| Set 2, after fixes | 66 | 66 | 100% (tuned) |
| Set 1, after fixes | 5 | 5 | 100% (tuned) |

By rule, on set 3 first contact:

| rule | correct / reported |
|---|---|
| `integrity/unvalidated-remote-write` | 5 / 5 |
| `reference/remote-never-handled` | 2 / 3 |
| `experience/no-onboarding-guidance` (a hypothesis by design) | 3 / 3 |
| `reference/unresolved-require` | 0 / 2 |
| `data/unprotected-datastore-call` | 0 / 7 |
| `data/loaded-never-saved` | 0 / 1 |

The data rules were the weakest. They didn't know that a pcall around the caller protects the call, that `HttpService:GetAsync` isn't a DataStore, or that vendored ProfileStore code handles its own errors. Those are fixed, and calls that might be protected by a caller are now reported as `inferred`/medium instead of `confirmed`/high. The remote-trust rule was right every time.

**Known miss.** In EternalWinter, `ChangeStatAttribute` checks only the upper bound of a client-sent increment, so a negative number passes. PlayerMind flags that the value comes from the client, but it doesn't recognise a one-sided bound check as incomplete.

### Recall: planted bugs

`scripts/inject.mjs` copies each game, plants one bug in a server or client folder that Rojo syncs, analyses the copy, then does the same with the correct version of the code (the control). 6 bugs and 6 controls per game. "n/a" means the game has no Rojo project or no folder the bug can go in.

| planted | detected | controls quiet (no false alarm) | n/a |
|---|---|---|---|
| require of a module that doesn't exist | 33 / 33 | 33 / 33 | 4 |
| `GetAsync` without pcall | 36 / 36 | 36 / 36 | 1 |
| client value written into server state | 36 / 36 | 36 / 36 | 1 |
| reward remote without a cooldown | 36 / 36 | 36 / 36 | 1 |
| client fires a remote nobody handles | 33 / 33 | 33 / 33 | 4 |
| Discord webhook in a client script | 33 / 33 | 33 / 33 | 4 |
| **total** | **207 / 207** | **207 / 207** | |

These are textbook versions of each bug. Real bugs are messier (see the known miss above), so read this as "the detectors work on every codebase layout tried", not as real-world recall.

### Speed, memory and tokens

Across all 37 games:

| | min | median | 90th percentile | max |
|---|---|---|---|---|
| cold analyze (ms) | 59 | 170 | 422 | 895 |
| warm analyze (ms) | 36 | 62 | 115 | 426 |
| full simulated session (s) | 0.9 | 1.9 | 4.2 | 13.3 |
| server peak memory (MB) | 69 | 115 | 165 | 200 |
| analyze output (tokens, est.) | 692 | 1,363 | 1,804 | 2,221 |

Reading every script in these games would cost about 7.2 million tokens in total. The 37 analyze summaries come to about 49,000, a median of 87 times smaller per game (9× for the smallest, 502× for the largest). That's only the summary: Claude still opens files when it needs details. 577 tool calls were made and none returned an error.

Experiments on the 264 generated journeys: 43 pass, 12 fail, 209 inconclusive. Most journeys can't be settled without playing the game (level C), and PlayerMind says so instead of guessing.

### Scaling

Synthetic projects built by copying the scripts of the largest real game (throw-treats-tame-pets) into renamed folders, analysed in a fresh process:

| scripts | cold | warm | peak memory |
|---|---|---|---|
| 1,000 | 1.8 s | 0.15 s | 176 MB |
| 5,000 | 7.6 s | 0.7 s | 481 MB |
| 25,000 (the scanner's cap) | 36.6 s | 7.0 s | 1.9 GB |

Before this run, 25,000 scripts crashed (the cache outgrew a file-size limit) and a warm run at 5,000 took 7.9 s because of quadratic loops. Both are fixed. The finding counts in these copies are meaningless (copied relative requires break), so they aren't shown. 25,000 scripts needs a machine with 2 GB free. No real game tested came close: the largest had 450.

### Reproduce

The games aren't bundled (their licences differ). Clone any Rojo games, then:

```
npm run build
node scripts/simulate.mjs path/to/game ... > sim.json
node scripts/inject.mjs path/to/game ... > inject.json
node scripts/scale.mjs path/to/game 1000 5000 25000 > scale.json
```

All three print JSON and delete what they create.

<details><summary>Per game</summary>

| set | game | scripts | source tokens | summary tokens | game type | findings | cold ms | warm ms | session s | peak MB |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 (tuning) | GrowABrainrot | 27 | 115,714 | 1,431 | simulator (medium) | 0 | 194 | 75 | 2.6 | 125 |
| 1 (tuning) | Imperium | 103 | 125,992 | 1,449 | round-based (low) | 2 | 159 | 68 | 1.6 | 109 |
| 1 (tuning) | Traitor | 450 | 375,038 | 1,680 | round-based (low) | 1 | 545 | 198 | 4.8 | 174 |
| 1 (tuning) | anomaly-grove | 143 | 439,539 | 1,501 | simulator (medium) | 0 | 422 | 62 | 2.3 | 165 |
| 1 (tuning) | ascendant-mortal | 48 | 74,851 | 901 | unknown (low) | 0 | 115 | 62 | 1.6 | 86 |
| 1 (tuning) | astral-hatchery | 11 | 11,878 | 1,261 | simulator (high) | 0 | 59 | 37 | 1.2 | 82 |
| 1 (tuning) | bonk-blocks | 60 | 111,556 | 1,512 | simulator (medium) | 0 | 187 | 61 | 2.1 | 127 |
| 1 (tuning) | lantai-runtuh | 26 | 30,241 | 999 | round-based (low) | 1 | 82 | 56 | 1.6 | 85 |
| 1 (tuning) | paint-or-hide | 51 | 50,850 | 881 | round-based (low) | 0 | 141 | 67 | 1.4 | 88 |
| 1 (tuning) | projet_expedition | 97 | 87,235 | 1,269 | round-based (low) | 1 | 330 | 277 | 5.5 | 106 |
| 1 (tuning) | skytrail-expedition | 18 | 10,106 | 990 | obby (low) | 0 | 63 | 43 | 0.9 | 82 |
| 1 (tuning) | steal-a-cat | 145 | 273,590 | 1,217 | simulator (medium) | 0 | 318 | 70 | 2.3 | 129 |
| 1 (tuning) | throw-treats-tame-pets | 373 | 776,346 | 1,633 | simulator (high) | 0 | 847 | 208 | 7.7 | 186 |
| 2 (holdout) | BeyondCombat | 32 | 454,026 | 904 | round-based (low) | 0 | 150 | 43 | 1.3 | 124 |
| 2 (holdout) | RuRails | 288 | 267,516 | 1,542 | unknown (low) | 56 | 273 | 102 | 2.9 | 124 |
| 2 (holdout) | anomaly-vault-heist | 18 | 184,155 | 1,191 | simulator (medium) | 1 | 140 | 55 | 1.5 | 117 |
| 2 (holdout) | barish-bash | 63 | 105,333 | 1,424 | simulator (low) | 0 | 139 | 55 | 2.0 | 105 |
| 2 (holdout) | beacon-nine | 35 | 81,173 | 930 | obby (low) | 0 | 140 | 62 | 1.7 | 93 |
| 2 (holdout) | billionaire-empire | 58 | 102,741 | 1,133 | tycoon (medium) | 0 | 167 | 52 | 1.9 | 122 |
| 2 (holdout) | bo-kata | 44 | 99,400 | 1,452 | simulator (low) | 0 | 134 | 51 | 1.7 | 118 |
| 2 (holdout) | gridiron-gm | 93 | 334,439 | 1,092 | round-based (medium) | 0 | 362 | 54 | 2.1 | 180 |
| 2 (holdout) | polr-roblox | 76 | 170,920 | 692 | round-based (low) | 0 | 179 | 61 | 1.4 | 103 |
| 2 (holdout) | roblox-hoteltree | 81 | 314,860 | 2,221 | simulator (high) | 9 | 344 | 115 | 4.2 | 138 |
| 2 (holdout) | survive-your-anime-ideas | 53 | 126,353 | 1,609 | simulator (low) | 0 | 190 | 59 | 1.8 | 115 |
| 2 (holdout) | walled-city-express-roblox | 44 | 205,194 | 1,363 | round-based (medium) | 0 | 252 | 74 | 2.1 | 135 |
| 3 (clean) | Dekkonot_crossroads-rojo | 32 | 9,824 | 843 | unknown (low) | 0 | 63 | 54 | 1.1 | 69 |
| 3 (clean) | EclipzeCode_syndicatecity | 137 | 493,350 | 1,894 | tycoon (low) | 5 | 517 | 112 | 3.2 | 138 |
| 3 (clean) | LILRINO71_power-punch-simulator | 16 | 14,679 | 1,126 | unknown (low) | 1 | 59 | 36 | 1.0 | 92 |
| 3 (clean) | Spook65_Oddworks | 75 | 152,533 | 1,521 | simulator (low) | 0 | 198 | 89 | 2.3 | 113 |
| 3 (clean) | Tboy450_Roblox-game | 22 | 106,767 | 1,374 | simulator (high) | 0 | 170 | 45 | 1.7 | 114 |
| 3 (clean) | camsr003_EternalWinter | 177 | 231,609 | 1,918 | round-based (low) | 6 | 300 | 81 | 2.6 | 136 |
| 3 (clean) | erkanbstn_IslanFarmTycoon.Luaua.Game | 252 | 887,958 | 1,804 | simulator (low) | 0 | 895 | 426 | 13.3 | 200 |
| 3 (clean) | hirokyserega-web_roblox-simulator | 55 | 46,781 | 1,517 | simulator (high) | 3 | 117 | 62 | 1.8 | 91 |
| 3 (clean) | jiggamang2007-ctrl_BrainRotRoyale | 6 | 15,461 | 828 | round-based (low) | 1 | 107 | 87 | 1.9 | 90 |
| 3 (clean) | kron-studio_vibeblox-game | 25 | 34,986 | 1,258 | simulator (low) | 0 | 88 | 46 | 1.4 | 83 |
| 3 (clean) | shadowwingnight-pixel_mutant-farm | 26 | 49,086 | 1,185 | tycoon (low) | 0 | 127 | 51 | 1.6 | 91 |
| 3 (clean) | yoelthewhale_brickblast-roblox | 52 | 193,758 | 1,912 | tycoon (low) | 0 | 217 | 72 | 2.8 | 137 |

</details>

## Not executed: the Claude-in-the-loop benchmark

The comparison that matters is end to end: give Claude the same question about the same game twice, once with PlayerMind and once without, and measure tokens used, answer correctness against ground truth, and time. We didn't run it here because it needs paid model calls and several real projects. The protocol:

1. Pick 5 or more real Rojo projects of different genres, with a ground-truth list of mechanics and known issues written by someone who knows the game.
2. Ask a fixed set of questions (e.g. "what's the first upgrade and how long does it take a new player to afford it?", "which remotes trust the client?").
3. Run each question 3 times per condition, with a fresh session each time.
4. Record input and output tokens from the API usage fields, wall-clock time and correctness. Report medians and the spread, not just the best run.

## Reproduce

```
npm install
npm run bench
```
