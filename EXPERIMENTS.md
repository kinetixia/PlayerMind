# Experiments

## Execution levels

Every result is labelled with exactly one level. A report never mixes them up.

| Level | Name in reports | What actually happened | Can it say "pass"? |
|---|---|---|---|
| A | read the code | Static inspection: tokenised Luau, parsed Rojo projects and constant tables. Nothing ran. | Only for two journeys whose result the server code decides on its own (see "Code contracts" below). Otherwise at most "fail" (when high-severity problems block the journey) or "inconclusive" |
| B | checked by numbers or tests | Deterministic work: arithmetic on constants from your config, or your own test commands | Yes, for what it measured |
| C | seen in a Studio playtest | Claude drove a running game through Roblox's Studio MCP and recorded what the tools returned | Yes, if observations were recorded |

## Code contracts (level A pass)

Two journeys are about things players can't change and the server code alone decides, so reading that code can settle them:

- **Adversarial** passes when every server remote handler was followed (inline or named in the same file, not hidden behind a `function(player, ...)` router), every client argument a handler uses is type- or range-checked, and no integrity rule fired. Anything less stays inconclusive.
- **Session flow** passes when data is loaded, saved when players leave and on shutdown (BindToClose), every DataStore call is protected and no data rule fired, or when a session library (ProfileStore, ProfileService and similar) is used and the game handles players leaving.

These passes have low confidence. They mean "the code shows the whole contract", not "a player tried it", and the run says so. Respawning, whether the right fields are saved, and exploits outside known patterns still need a live test.

## Epistemic status

| Status | Meaning |
|---|---|
| observed | Seen in a running game (level C only) |
| confirmed | Parsed or computed deterministically, for example "this GetAsync isn't inside pcall" |
| inferred | A heuristic reading of code, for example "identifiers mention pets, so there's probably a pet system" |
| hypothetical | A guess about player experience, for example "new players may not find the shop" |

Reports translate the status into a verdict for people, with what it's based on:

| Verdict | Status | Reads as |
|---|---|---|
| Confirmed | observed, confirmed | seen in a playtest, read directly from code, or calculated from the game's numbers |
| Suspected | inferred | a pattern match or a guess from names; worth checking before acting |
| Worth a look | hypothetical | a possible experience problem, not a bug |

Findings are listed by impact: severity first, then verdict, then category (exploits before data loss before broken references). "Worth a look" findings always come last.

## Profiles

Built-in profiles: `first-time`, `casual`, `progression`, `collector`, `social`, `competitive`, `accessibility`, `adversarial`, `free-to-play` and `advanced`. Each has goals, an experience level, priorities, allowed actions, stopping conditions, signals to watch, assumptions and limitations, plus three numbers used by the economy model:

| Profile | actions/min | patience (s) | session (min) |
|---|---|---|---|
| first-time | 20 | 60 | 8 |
| casual | 25 | 120 | 10 |
| progression | 45 | 300 | 30 |
| collector | 30 | 180 | 20 |
| social | 20 | 180 | 15 |
| competitive | 60 | 240 | 25 |
| accessibility | 12 | 120 | 10 |
| adversarial | 600 | 600 | 10 |
| free-to-play | 30 | 180 | 20 |
| advanced | 60 | 900 | 60 |

These numbers are assumptions chosen to be readable and easy to change. They aren't measurements of real players. Edit them or add your own profiles (see [USAGE.md](USAGE.md)). Editing a profile invalidates every result that used it.

## Journeys

A journey is proposed only when the mechanics it needs are present:

| Journey | Needs | Offline level B via |
|---|---|---|
| J-onboarding | any Luau | economy model (time to first reward only) or tests |
| J-first-reward | a currency or reward constant | economy model or tests |
| J-first-upgrade | priced items | economy model or tests |
| J-progression | three or more priced items | economy model or tests |
| J-inventory | inventory, pet or egg systems | tests |
| J-shop | shop, upgrade or tycoon buttons | tests |
| J-session-flow | persistence or lifecycle code | tests |
| J-multiplayer | rounds or teams | tests |
| J-adversarial | remotes | tests |

All of them can also run live (level C).

## The economy model (level B)

Inputs come from constant data modules (`return { ... }` or `local Config = {} ... return Config`), parsed without executing anything:

- **costs**: keys containing `Price` or `Cost` (item names come from a sibling `Name` or from the table key)
- **reward per action**: keys like `ClickReward`, `CoinsPerClick`, `Reward`, or a code pattern like `coins.Value += 5`
- **passive income**: keys like `CashPerSecond`, `IncomePerSecond`
- **starting balance**: keys like `StartingCoins`, or the leaderstat's initial `.Value = N`
- **item effects**: an item with a price and a sibling `Multiplier`/`Boost` (above 1) or `CashPerSecond`-style key. Keys like `CostPerSecond` are not read as prices.

Formulas:

```
income/s                = rewardPerAction x actionsPerMinute / 60 + passiveIncomePerSecond
secondsToAfford(item)   = max(0, cost - balance) / income/s     (items bought in price order)
after each purchase      income/s = active x combined multiplier + passive + income from owned items
first-upgrade passes    when secondsToAfford(cheapest) <= patienceSeconds x 3
first-reward passes     when 60 / actionsPerMinute (or 1 s of passive income) <= patienceSeconds
progression wall        when one gap is >= 4x the previous gap and longer than 60 s
```

Values that would make the numbers meaningless are dropped and listed in the run's limitations: a reward or passive income that isn't a positive finite number, a negative or non-finite starting balance (treated as 0), and items whose cost is negative or not finite. Items that can't be bought within one session are reported (`unreachableAfter`).

Active rewards use the highest owned multiplier or the product of owned multipliers according to `multiplierMode`. The timeline, agents, strategies, paired forecast and comparisons use the same rule. A free starter can provide income immediately. The first reward uses the earlier of the first active action and one second of available passive income. Arbitrary scripted effects and rebirth rules need dedicated tests. The thresholds are heuristics.

## Drop probabilities and sampling

For the rarest entry, `p = weight / sum(positive weights)`. For independent draws with replacement, the probability of at least one success in `n` draws is `1 − (1 − p)^n`. To reach target probability `q`, the minimum count is `ceil(log1p(−q) / log1p(−p))`. At 1% per attempt the median is 69 draws, the mean is 100 and the 95th percentile is 299.

The forecast uses a seeded uniform pace per trial and inverse geometric sampling for the rarest drop in each priced table. P10, P50 and P90 are nearest-rank percentiles. The single-session chance of reaching every purchase uses the profile's time limit. Time to first purchase can be longer than a session. Drop experiments each have their own budget and exclude upgrade effects. Estimates reuse samples across paired variants, which reduces random variation between them. The estimates have sampling error. Use `economy` for fixed-pace closed-form odds.

## Comparisons

`/playermind:experiment compare` analyses two snapshots the same way:

- **baseline / variant**: `WORKTREE` (files on disk), a git revision (read with `git ls-tree` and `git cat-file`, never checked out), or `dir:<path>` for one of this repository's worktrees
- **set**: numeric overrides applied to the variant's economy model only

Metrics: `secondsToFirstItem`, `actionsToFirstItem`, `secondsToFirstReward`, `itemsAffordableInSession`, `maxGapRatio` (level B), and `findingsHigh`, `findingsTotal`, `mechanicsCount` (level A).

Verdict:
- **supports**: every compared profile moved in the expected direction
- **rejects**: none moved in the expected direction
- **cannot-determine**: mixed results, or the metric couldn't be computed

Confounders are listed: every other changed file, journeys that appear or disappear, and reward changes you didn't ask for. With more than one changed file the report says the effect can't be attributed to a single change. A comparison is evidence about the model and the code. It doesn't prove how players will react.

## Invalidation and reuse

New scripts, tests, Rojo mappings, enabled XML files, Rojo data filenames and analysis settings can all invalidate an earlier run. Incomplete scans prevent reuse, and missing values for even one selected profile prevent an overall comparison verdict. Verification records skipped replays and withholds fixes when coverage is incomplete.

Each result stores what it depended on: content hashes of the relevant files, the engine version, the profile's hash, the environment and any overrides. Economy results also store a fingerprint of the economy model, so adding a new price anywhere invalidates them. Before reusing a result, playermind re-derives all of this. If anything differs the result is stale and isn't reused, and `/playermind:verify` reruns stale offline results. Stale live results are listed so they can be repeated in Studio. The friction map doesn't count a stale run as a current verdict: it marks it as stale and says to rerun it.

An inconclusive run lists what would settle it (`resolveBy`): which handlers lack checks, which part of the save contract is missing, which economy value wasn't found, and the level C command to run in Studio. Every finding also carries a `Limits` line that says what its rule can't see.

## Live runs (level C)

1. `playermind_experiment` with level C returns a protocol: prerequisites, rules, and steps that each name a capability, the Studio MCP tools Roblox documents for it, what to observe, and optionally a read-only Luau probe.
2. Claude performs each step with the Studio MCP tools available in that session and records observations with `playermind_record_observation`.
3. `playermind_finish_run` closes the run. If nothing was observed, the outcome is forced to inconclusive.

Roblox's own playtest subagent (a Studio beta) can be used for a step. Its verdict is recorded as one observation, with a note that it can give false passes.

Before initial input and after the last action, check the viewport and run the [Player senses](USAGE.md#18-player-senses) probe on Client. Report the source of each reading and keep inferences separate. Capture intermediate states around important choices, especially menus and rewards. The numeric probe cannot establish whether a message was understood or a sound was heard. A local comparison has no authority to finish a run.

Shop, inventory and upgrade plans count standard Roblox Tools before and after the journey. Inventory plans add checkpoints after each step. The probe only counts Tools in Backpack and Character. Missing containers and custom inventories require UI evidence. The leaderstat probe reads finite numeric values only. These templates need a Studio session for runtime validation.

## Economy intelligence

`/playermind:economy` works from the same config values as the level B model and shows every number it uses.

| Output | How it's computed | Assumptions |
|---|---|---|
| Gain per second of an item | Flat income: the item's income value. Multiplier: (reward per action × actions per minute ÷ 60) × (new multiplier − previous combined multiplier), at the progression profile's pace | Uses the selected multiplier rule |
| Payback | price ÷ gain per second | Constant income |
| Strategies | Two buyers per profile: cheapest first (shop order) and best payback first. Each buys as soon as it can afford the next item, within 50 sessions or one hour, whichever is longer | Constant pace, no breaks, every item can be bought once |
| Sell-back loop | sell value ≥ price for the same config entry | The game lets the player buy and sell it repeatedly |
| Drop odds | chance = weight ÷ sum of the group's weights (or the percent as written); expected opens = 1 ÷ chance; expected cost = opens × open price | Independent opens, no pity timer |
| Robux products | Entries with a Robux price, a game pass or product id, or under a GamePasses/Products/Boosts section or a monetization file | Robux prices never enter the in-game timeline |
| Free-to-play vs paid | Time to own every in-game item without and with the strongest paid multiplier | The paid multiplier applies to the per-action reward only |

Only the sell-back loop, a dominated flat-income item, very long drop odds and "everything bought within a quarter of a session" (config confidence high, at least 3 items with an effect) become findings. "Adds nothing" and strategy differences depend on how the game combines multipliers in code, so they stay in the economy report as calculations.
