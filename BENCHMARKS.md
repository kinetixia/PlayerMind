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

## Unreleased changes vs 0.4.0, run on 17 December 2026 (same 61 games, same machine)

Both versions were run on the same games in the same session. Timings are the mean of two full runs of `scripts/simulate.mjs` per version.

| | 0.4.0 | now |
|---|---|---|
| Findings on the 61 games | 108 | **67** |
| of which `data/unprotected-datastore-call` | 63 | **20** (merged per function, or `pcall` in every caller) |
| Security findings (`integrity/*`) | 14 | 16 (the 2 new ones are a hotbar remote in EternalWinter, checked by hand and real) |
| New findings from the race and NaN rules | | 0 (no false alarms; the patterns don't occur in these games) |
| Planted bugs detected | 830 / 830 | **830 / 830** |
| Correct version stays quiet | 774 / 774 | **774 / 774** |
| Journeys settled without playing | 116 / 432 | 116 / 431 (one fewer journey: `SprintCostPerSecond` in beacon-nine was stamina, not a price) |
| Economies where item multipliers or income are applied | | 7 of 43 |
| Cold analysis, median | 325 ms | 377 ms (+16%) |
| Warm analysis, median | 98 ms | 100 ms |
| Summary size, median | 1,344 tokens | 1,344 tokens |
| 25,000 scripts (copies of syndicatecity), cold / warm | 174 s / 9.6 s | 187 s / **8.7 s** |
| 25,000 scripts, peak memory | 2.9 GB | **2.6 GB** |

The cold analysis is slower because every file now records its call sites, so a DataStore call can be cleared when all of its callers use `pcall`. Warm runs, which are what you see after the first one, are unchanged. The 0.4.0 warm figure at 25,000 scripts hid a bug: a warm run counted only bytes it re-read against the size cap, so it read files the cold run had skipped. That's fixed, and both runs now stop at the same file.

The end-to-end comparison (Claude Code with and without the plugin on the same questions) now has a harness, `scripts/ab-bench.mjs`. It hasn't been run: it needs an API key. See the last section.

## Real games: 0.4.0, run on 17 December 2026 (Node v22.23.5, Intel Xeon 2.1 GHz, 4 cores)

61 open-source Roblox games from GitHub with 6 to 450 scripts each (4,723 scripts, about 11.9 million tokens of source). They were read as untrusted data and never executed. They come in four sets, so the detectors are never scored only on games they were tuned on:

| set | games | role |
|---|---|---|
| 1 | 13 | tuning: false alarms here were fixed |
| 2 | 12 | holdout: scored once, then fixed |
| 3 | 12 | clean test for 0.3.0: scored on first contact |
| 4 | 24 | clean test for 0.4.0: cloned and analysed only after the code was frozen |

Every finding on sets 2, 3 and 4 was checked by hand against the code.

### Headline numbers

| | result |
|---|---|
| Correct findings on games never seen before (sets 3 + 4, first contact) | **14 of 28 (50%)** |
| Security findings (`integrity/*`) correct, all 61 games, current version | **14 of 14 (100%)** |
| Planted bugs detected (61 games, 15 kinds) | **830 of 830 (100%)** |
| False alarms on the correct version of the same code | **0 of 774 (0%)** |
| Journeys settled (pass or fail) without playing | **116 of 432 (27%)**, up from 21% in 0.3.0 |
| Journeys about the economy settled | **69 of 93 (74%)** |
| Pass verdicts from code contracts confirmed by hand | **12 of 12** checked |
| Games with an economy model PlayerMind could compute | **33 of 61 (54%)** |
| Analysis time, median / slowest game | **0.25 s / 1.8 s** |
| Re-analysis with nothing changed, median | **0.07 s** |
| Summary size vs. reading every script, median | **95× smaller** (1,369 tokens) |
| Tool calls in simulated sessions / errors | **942 / 0** |

### Accuracy on games never seen before

Set 4 was analysed for the first time after the code was frozen:

| finding | verdict |
|---|---|
| `monetization/product-without-receipt` (kitchen-rush): products are prompted, no `ProcessReceipt` anywhere | correct |
| `data/no-bindtoclose` (super-coin-world): saves on leave, nothing on shutdown | correct |
| `experience/no-onboarding-guidance` ×2: a hypothesis, and there really is no tutorial code | correct as stated |
| `reference/unresolved-require` ×2 (blackout-freight): the targets are `.json` files Rojo syncs as modules | wrong |
| `experience/shop-without-entry-point` (slime-defense): "shop" was inferred from a field called `purchases` | wrong |

4 of 7 correct (57%). Together with set 3's first contact under 0.3.0 (10 of 21), that's **14 of 28 (50%)**.

After set 4 was scored, two fixes followed: Rojo data files (`.json`, `.toml`, `.rbxm`, `.rbxmx`) now count as instances, and handing the server an instance to destroy or move is reported. On set 4 that gives 5 of 6 correct (83%), but it's tuned on that set, so it isn't the headline.

**A hand audit of real exploits.** Two set 4 games (52 server handlers) were read by hand for exploits. One was found: in elomala's Fighting-game, a remote destroys whatever instance the client sends (`project:Destroy()`), so a cheater can delete anything in the map. The frozen version missed it. It's caught now, so first-contact recall on hand-found exploits is 0 of 1, and that one is fixed.

**The current version on all 61 games.** It reports 100 findings. All 14 security findings were checked and are real, among them:

- negative quantities that duplicate items through a helper in another module (EternalWinter `DropItem`, `DestroyItem`);
- a stat upgrade that only checks the upper bound, so a negative number refunds points (EternalWinter `ChangeStatAttribute`);
- remotes where the client picks which player, slot or instance gets changed (EternalWinter, RuRails, Fighting-game).

The weakest rule is still `data/unprotected-datastore-call`. Calls made through backend tables and callbacks are reported as `inferred`/medium because a caller several steps away may protect them.

### Recall: planted bugs

`scripts/inject.mjs` copies a game, plants one bug in a folder Rojo syncs, analyses the copy, then does the same with the correct version of the code. 61 games: 6 basic bugs with 6 controls, and 9 harder bugs with 8 controls. "n/a" means the game has no Rojo project or no folder the bug can go in.

| planted bug | detected | correct version stays quiet |
|---|---|---|
| require of a module that doesn't exist | 52 / 52 | 52 / 52 |
| `GetAsync` without pcall | 56 / 56 | 56 / 56 |
| client value written into server state | 56 / 56 | 56 / 56 |
| reward remote without a cooldown | 56 / 56 | 56 / 56 |
| client fires a remote nobody handles | 53 / 53 | 53 / 53 |
| Discord webhook in a client script | 53 / 53 | 53 / 53 |
| only an upper bound on a cost (a negative refunds) | 56 / 56 | 56 / 56 (full range check) |
| `tonumber` as the only check | 56 / 56 | 56 / 56 (`math.clamp`) |
| client picks whose coins change | 56 / 56 | 56 / 56 (allow-list) |
| handler passed by name | 56 / 56 | 56 / 56 (validated) |
| DataStore helper that's never wrapped in pcall | 56 / 56 | 56 / 56 (`pcall(loadData, player)`) |
| MemoryStore call without pcall | 56 / 56 | 56 / 56 (`HttpService:GetAsync`) |
| no ceiling on a gain | 56 / 56 | 56 / 56 (`math.min`) |
| write through `SetAttribute` | 56 / 56 | 56 / 56 (own validator function) |
| client value written in another module | 56 / 56 | |
| **total** | **830 / 830** | **774 / 774** |

The harder variants copy shapes from real games, but they were written in the same update as the rules that catch them. Read this as "these patterns are covered in every codebase layout tried". It isn't real-world recall: the hand audit above is the honest view of that.

### Journeys settled without playing

| journey | settled | how |
|---|---|---|
| first reward, first upgrade, progression | 69 / 93 (74%) | economy model (level B) |
| session flow (saving and loading) | 26 / 59 (44%) | code contract, or a data rule failing it |
| adversarial (can a client cheat) | 17 / 57 (30%) | code contract, or an integrity rule failing it |
| onboarding, shop, inventory, multiplayer | 4 / 223 (2%) | needs a live Studio test (level C) |

A code-contract pass needs the whole contract in the code: every handler followed, every client argument checked, data loaded, saved on leave and on shutdown. 12 of the 37 contract passes were read by hand (8 on sets 1 to 3, 4 on set 4), and all 12 match the code. Routers like `function(player, ...)` that forward to code PlayerMind can't follow stay inconclusive on purpose.

### Speed, memory and tokens

All 61 games, full simulated sessions (`scripts/simulate.mjs` drives the MCP server the way Claude Code does):

| | min | median | 90th percentile | max |
|---|---|---|---|---|
| cold analyze (ms) | 64 | 251 | 496 | 1,802 |
| warm analyze (ms) | 37 | 68 | 146 | 410 |
| full simulated session (s) | 0.9 | 2.2 | 4.1 | 13.3 |
| server peak memory (MB) | 84 | 134 | 176 | 219 |
| analyze output (tokens, est.) | 263 | 1,369 | 1,743 | 2,270 |

Reading every script in these games would cost about 11.9 million tokens. The 61 summaries come to about 80,000, a median of 95 times smaller per game (9× to 800×). 0.4.0 reads more per file than 0.3.0 (cross-file calls, ranges, targets), so the median cold analysis went from 170 to 249 ms on the same 37 games.

### Scaling

Synthetic projects built by copying the scripts of the largest real game into renamed folders, analysed in a fresh process:

| scripts | cold | warm | peak memory |
|---|---|---|---|
| 1,000 | 2.3 s | 0.2 s | 185 MB |
| 5,000 | 9.4 s | 0.9 s | 514 MB |
| 25,000 (the scanner's cap) | 49.5 s | 3.9 s | 1.9 GB |

No real game tested came close: the largest had 450 scripts. The finding counts in these copies are meaningless (copied relative requires break), so they aren't shown.

### History: 0.3.0 on sets 1 to 3

- Set 3 first contact: 10 of 21 correct (48%). By rule: remote trust 5/5, unhandled remotes 2/3, onboarding hypotheses 3/3, missing requires 0/2, DataStore 0/7, loaded-never-saved 0/1.
- Set 2 first contact: 66 of 85 correct (78%, or 10/26 = 38% without RuRails, which alone had 55 real ones).
- Planted bugs: 207 of 207 detected, 0 of 207 false alarms, 6 basic kinds over 37 games.
- One known miss from that run, a one-sided bound in EternalWinter, is caught by 0.4.0's `client-number-out-of-range`.

### Reproduce

The games aren't bundled (their licences differ). Clone any Rojo games, then:

```
npm run build
node scripts/simulate.mjs path/to/game ... > sim.json
node scripts/inject.mjs path/to/game ... > inject.json
node scripts/scale.mjs path/to/game 1000 5000 25000 > scale.json
```

All three print JSON and delete what they create.

<details><summary>Per game (0.4.0 as frozen before set 4)</summary>

| set | game | scripts | source tokens | summary tokens | game type | findings | journeys settled | cold ms | warm ms | session s | peak MB |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | GrowABrainrot | 27 | 115,714 | 1,431 | simulator (medium) | 0 | 4/9 | 310 | 116 | 3.1 | 143 |
| 1 | Imperium | 103 | 125,992 | 1,449 | round-based (low) | 2 | 1/6 | 244 | 75 | 2.1 | 134 |
| 1 | Traitor | 450 | 375,038 | 1,680 | round-based (low) | 1 | 0/6 | 560 | 196 | 5.3 | 176 |
| 1 | anomaly-grove | 143 | 439,539 | 1,594 | simulator (medium) | 0 | 1/7 | 579 | 66 | 3.0 | 178 |
| 1 | ascendant-mortal | 48 | 74,851 | 901 | unknown (low) | 0 | 0/8 | 168 | 65 | 1.7 | 106 |
| 1 | astral-hatchery | 11 | 11,878 | 1,262 | simulator (high) | 0 | 4/8 | 64 | 37 | 1.3 | 109 |
| 1 | bonk-blocks | 60 | 111,556 | 1,513 | simulator (medium) | 0 | 4/9 | 205 | 53 | 2.0 | 139 |
| 1 | lantai-runtuh | 26 | 30,241 | 999 | round-based (low) | 1 | 3/9 | 103 | 42 | 1.4 | 101 |
| 1 | paint-or-hide | 51 | 50,850 | 881 | round-based (low) | 0 | 1/5 | 159 | 68 | 1.4 | 104 |
| 1 | projet_expedition | 97 | 87,235 | 1,270 | round-based (low) | 1 | 1/6 | 348 | 220 | 5.0 | 119 |
| 1 | skytrail-expedition | 18 | 10,106 | 1,052 | obby (low) | 0 | 3/5 | 74 | 67 | 0.9 | 102 |
| 1 | steal-a-cat | 145 | 273,590 | 1,218 | simulator (medium) | 0 | 1/6 | 444 | 75 | 2.6 | 146 |
| 1 | throw-treats-tame-pets | 373 | 776,346 | 1,633 | simulator (high) | 0 | 3/9 | 886 | 237 | 8.8 | 219 |
| 2 | BeyondCombat | 32 | 454,026 | 904 | round-based (low) | 0 | 0/6 | 190 | 61 | 1.8 | 125 |
| 2 | RuRails | 288 | 267,516 | 1,551 | unknown (low) | 57 | 3/7 | 326 | 147 | 3.7 | 142 |
| 2 | anomaly-vault-heist | 18 | 184,155 | 1,191 | simulator (medium) | 1 | 0/6 | 241 | 64 | 2.1 | 136 |
| 2 | barish-bash | 63 | 105,333 | 1,425 | simulator (low) | 0 | 3/8 | 257 | 76 | 2.5 | 124 |
| 2 | beacon-nine | 35 | 81,173 | 930 | obby (low) | 0 | 2/6 | 202 | 79 | 2.3 | 122 |
| 2 | billionaire-empire | 58 | 102,741 | 1,133 | tycoon (medium) | 0 | 3/8 | 306 | 69 | 2.4 | 138 |
| 2 | bo-kata | 44 | 99,400 | 1,457 | simulator (low) | 0 | 3/8 | 249 | 69 | 2.3 | 151 |
| 2 | gridiron-gm | 93 | 334,439 | 1,153 | round-based (medium) | 0 | 2/7 | 465 | 66 | 3.2 | 181 |
| 2 | polr-roblox | 76 | 170,920 | 692 | round-based (low) | 0 | 0/4 | 240 | 78 | 1.9 | 114 |
| 2 | roblox-hoteltree | 81 | 314,860 | 2,270 | simulator (high) | 9 | 5/9 | 496 | 146 | 5.0 | 160 |
| 2 | survive-your-anime-ideas | 53 | 126,353 | 1,609 | simulator (low) | 0 | 1/8 | 267 | 70 | 2.1 | 138 |
| 2 | walled-city-express-roblox | 44 | 205,194 | 1,369 | round-based (medium) | 0 | 0/6 | 408 | 84 | 2.3 | 144 |
| 3 | Dekkonot_crossroads-rojo | 32 | 9,824 | 843 | unknown (low) | 0 | 2/6 | 69 | 42 | 1.0 | 87 |
| 3 | EclipzeCode_syndicatecity | 137 | 493,350 | 1,980 | tycoon (low) | 5 | 1/6 | 632 | 96 | 3.8 | 174 |
| 3 | LILRINO71_power-punch-simulator | 16 | 14,679 | 1,126 | unknown (low) | 1 | 1/6 | 69 | 50 | 1.0 | 106 |
| 3 | Spook65_Oddworks | 75 | 152,533 | 1,528 | simulator (low) | 0 | 0/6 | 280 | 105 | 2.5 | 121 |
| 3 | Tboy450_Roblox-game | 22 | 106,767 | 1,373 | simulator (high) | 0 | 4/9 | 194 | 49 | 1.9 | 147 |
| 3 | camsr003_EternalWinter | 177 | 231,609 | 2,011 | round-based (low) | 11 | 4/8 | 382 | 69 | 2.6 | 141 |
| 3 | erkanbstn_IslanFarmTycoon.Luaua.Game | 252 | 887,958 | 1,806 | simulator (low) | 0 | 3/9 | 937 | 410 | 13.3 | 209 |
| 3 | hirokyserega-web_roblox-simulator | 55 | 46,781 | 1,517 | simulator (high) | 3 | 3/9 | 124 | 57 | 1.8 | 115 |
| 3 | jiggamang2007-ctrl_BrainRotRoyale | 6 | 15,461 | 828 | round-based (low) | 1 | 0/6 | 116 | 75 | 1.8 | 96 |
| 3 | kron-studio_vibeblox-game | 25 | 34,986 | 1,258 | simulator (low) | 0 | 3/8 | 107 | 47 | 1.4 | 101 |
| 3 | shadowwingnight-pixel_mutant-farm | 26 | 49,086 | 1,185 | tycoon (low) | 0 | 5/9 | 133 | 39 | 1.6 | 110 |
| 3 | yoelthewhale_brickblast-roblox | 52 | 193,758 | 1,879 | tycoon (low) | 0 | 1/9 | 302 | 69 | 2.6 | 150 |
| 4 | Alexey-Stp_roblox-food-thief | 61 | 299,933 | 1,585 | simulator (medium) | 0 | 1/9 | 294 | 99 | 3.4 | 144 |
| 4 | BMarx981_MazeCity | 95 | 315,066 | 1,472 | simulator (high) | 0 | 4/9 | 279 | 55 | 2.3 | 135 |
| 4 | Barenton_keywright | 92 | 308,642 | 545 | round-based (low) | 0 | 0/2 | 263 | 71 | 1.5 | 120 |
| 4 | GlebAvershin_blackout-freight | 54 | 148,776 | 1,471 | round-based (low) | 2 | 3/6 | 314 | 167 | 4.1 | 147 |
| 4 | HappySunChild_confusion | 105 | 67,545 | 263 | unknown (low) | 0 | 0/2 | 156 | 68 | 1.1 | 84 |
| 4 | LuciooF_roblox-farming-game | 81 | 447,072 | 1,902 | simulator (low) | 0 | 1/9 | 470 | 108 | 3.7 | 176 |
| 4 | OGSarah_Nightmare-in-Cassmoor | 54 | 143,382 | 1,033 | simulator (medium) | 0 | 2/6 | 191 | 51 | 1.6 | 123 |
| 4 | SeanAminov_Build-a-Hoard | 50 | 118,562 | 1,254 | tycoon (low) | 0 | 1/7 | 195 | 46 | 1.5 | 124 |
| 4 | adenyadegar_roblox-zombie-survival | 24 | 58,655 | 1,122 | round-based (low) | 0 | 1/8 | 119 | 45 | 1.6 | 118 |
| 4 | adm02o5_glitch-rng | 99 | 1,047,700 | 1,309 | round-based (low) | 0 | 0/8 | 1802 | 73 | 5.9 | 196 |
| 4 | almanzarangel17_bombword-roblox | 8 | 20,250 | 1,086 | round-based (low) | 1 | 0/6 | 97 | 49 | 1.2 | 116 |
| 4 | dig1t_slime-defense | 16 | 16,856 | 697 | round-based (low) | 1 | 0/5 | 91 | 56 | 1.1 | 97 |
| 4 | elomala_Fighting-game | 70 | 81,161 | 664 | unknown (low) | 0 | 0/4 | 244 | 92 | 1.7 | 108 |
| 4 | jblayn_StealALeviathan | 59 | 234,478 | 1,391 | simulator (low) | 0 | 3/8 | 273 | 67 | 2.3 | 136 |
| 4 | laurentsar_baby-foot | 8 | 96,349 | 1,487 | simulator (medium) | 0 | 1/6 | 201 | 57 | 1.5 | 125 |
| 4 | lucasmasen_brainrot-hatchery | 69 | 107,557 | 1,604 | tycoon (medium) | 0 | 4/9 | 301 | 105 | 3.5 | 129 |
| 4 | michaeladeniyi8839_huss-folk-valley | 75 | 315,998 | 1,592 | simulator (low) | 0 | 1/8 | 335 | 61 | 2.2 | 145 |
| 4 | pastadudes_colorando | 119 | 52,709 | 1,234 | round-based (low) | 0 | 2/7 | 157 | 83 | 1.9 | 94 |
| 4 | rgosmano_steal-a-peptide | 73 | 266,840 | 1,743 | simulator (high) | 0 | 1/7 | 359 | 51 | 2.3 | 147 |
| 4 | rgosmano_train-and-throw-toys | 32 | 122,624 | 1,578 | simulator (medium) | 0 | 3/9 | 251 | 61 | 2.3 | 145 |
| 4 | riesswielt_kitchen-rush-roblox | 68 | 165,910 | 1,697 | tycoon (low) | 1 | 6/9 | 373 | 49 | 2.5 | 153 |
| 4 | sharkkkoff_TurboCircuit | 14 | 59,170 | 881 | round-based (low) | 0 | 3/6 | 220 | 67 | 1.8 | 118 |
| 4 | sleepy-classic_pixel-rollers-td | 56 | 165,077 | 1,487 | round-based (low) | 0 | 4/9 | 300 | 66 | 2.6 | 144 |
| 4 | thegamerbay_super-coin-world | 29 | 37,480 | 1,084 | tycoon (medium) | 2 | 0/6 | 110 | 93 | 1.9 | 107 |

</details>

## Not executed: the Claude-in-the-loop benchmark

The comparison that matters is end to end: give Claude the same question about the same game twice, once with PlayerMind and once without, and measure tokens used, answer correctness against ground truth, and time. It hasn't been run yet: it needs paid model API calls. The protocol:

1. Pick 5 or more real Rojo projects of different genres, with a ground-truth list of mechanics and known issues written by someone who knows the game.
2. Ask a fixed set of questions (e.g. "what's the first upgrade and how long does it take a new player to afford it?", "which remotes trust the client?").
3. Run each question 3 times per condition, with a fresh session each time.
4. Record input and output tokens from the API usage fields, wall-clock time and correctness. Report medians and the spread, not just the best run.

`scripts/ab-bench.mjs` runs this protocol. It starts Claude Code in print mode on a fresh copy of each project, once with the plugin and once without, read-only tools only, and records tokens, cost, time and the answer. Each answer is checked automatically against the facts in the task file and written to a CSV for a person to grade.

```
export ANTHROPIC_API_KEY=...        # your own key; never commit it
node scripts/ab-bench.mjs --tasks scripts/ab-tasks.example.json --reps 3 --out ab.json
node scripts/ab-bench.mjs --tasks scripts/ab-tasks.example.json --dry-run   # shows the plan, spends nothing
```

## Reproduce

```
npm install
npm run bench
```
