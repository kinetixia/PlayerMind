# Roblox PlayerMind

PlayerMind is a Claude Code plugin that helps Roblox creators check how different kinds of players are likely to get through their game. It maps the game's mechanics with file-and-line evidence, proposes player journeys, finds friction, and lets you compare a design change against the current version. Project analysis runs locally. Standalone installations can opt into automatic plugin updates.

It doesn't generate your game. It's a lab for asking "will a new player understand this?", "is the first upgrade too far away?" and "did my change actually help?", and it keeps what it saw separate from what it guessed.

## Guarded writes and typed signals in 0.14.0

A type annotation on an event or callback table now preserves the connection. The scanner follows stable local aliases, including functions stored as table fields. Run `/playermind:security` to review checks that apply at the point of a write. A condition that only prints a diagnostic cannot protect a later write. Even a bounded number can be an unauthorized reward. The default gate holds when a client-selected amount lacks a verified server decision.

A shop correction can now specify the expected price. A changed price or a conflicting wallet appears in the [evidence report](docs/EVIDENCE.md) and stays out of the modeled schedule. See the [paired scan and context measurements](BENCHMARKS.md) for costs.

## Callback coverage and economy checks in 0.13.0

Start with `/playermind:autopilot`, then use `/playermind:security` to review server handlers, unresolved dynamic connections and dependencies. Local callback tables and constant signal keys are followed where the binding is clear. If a critical path is unresolved the gate holds and gives a source location. Use `/playermind:gate --require-critical` for current Studio evidence on security and persistence journeys.

`/playermind:economy` separates ordinary prices, crafting, rebirths, energy and Robux transactions. Check inferred wallets, observed debits in source and locked items before adjusting a price. Optional aggregate imports compare modeled affordability with actual time to purchase among buyers. See [the evidence guide](docs/EVIDENCE.md) for a sample export, corrections and limits. [Local benchmarks](BENCHMARKS.md) include first-use cost, repeated reviews and the previous engine.

## Adaptive decisions in 0.12.0

`/playermind:autopilot` chooses a next step, explains the evidence and gives a check. It uses current test and Studio records, source changes, the requested focus, profile coverage and the cost of the first upgrade. An incomplete scan leads to diagnostics. A current failure takes precedence over an offline estimate. After a successful live run the next review can choose a different uncovered profile. A normal shop run cannot verify durable grants.

The CLI JSON fields `decision`, `pace` and `timing` show the target, alternatives, profile changes and discrepancies. Local Autopilot state retains a numeric first-purchase estimate per hashed item and profile identity. An edit sequence keeps the earlier estimate until the next manual check. Changes to the item identity or profile start a fresh comparison.

To check model assumptions, record `secondsToFirstItem` on a successful Studio first-upgrade run with actual observations. Autopilot compares a current, unmodified run with the discrete model. A gap larger than the maximum of two seconds, one action interval and 20% of model time prompts a review of inputs and unlocks. This heuristic never changes game prices, profile assumptions or the release gate. Historical evidence from a changed project is excluded.

## Reading payment and save evidence

A purchase ID in a log provides no protection against duplicate grants. `/playermind:security` distinguishes a read, an in-memory record and a reference in `UpdateAsync`. The index records simple matching checks and marks in `contracts.receipts`. Durability stays `NOT_VERIFIED` until tested independently. The analysis follows direct calls up to six levels in one file. Dynamic dispatch, cross-module receipt handling and synchronization can remain unresolved.

`contracts.persistence.shutdown` distinguishes a missing handler, a handler without a recognized write, detached work, a visible write and unknown code. For a live check, use a separate test store. Shut down a server while a player is connected, rejoin and verify the saved fields. Replay a test receipt after an interrupted save and confirm that the balance changed once.

The first-upgrade experiment shows two times. `secondsToFirstItem` smooths income over time. `discreteSecondsToFirstItem` awards the first action after one interval and repeats it at the profile pace, with continuous passive income. The remaining schedule and forecast use the continuous assumption.

## What it does today

| You ask | PlayerMind does | How sure it is |
|---|---|---|
| `/playermind:start` | First run: sets up, analyses, and shows the three findings that matter most with evidence and a proposed fix | Each finding has a certainty (CONFIRMED, LIKELY, POTENTIAL or NOT_VERIFIED) and says what it rests on; nothing is called reproduced unless a live run did it |
| `/playermind:autopilot` | Select checks after Roblox edits, refresh affected player scenarios and review the current gate | Local estimates and direct Studio results stay separate |
| `/playermind:analyze` | Indexes Luau, Rojo and optionally Roblox XML exports, detects currencies, shops, upgrades, pets, eggs, checkpoints, rounds, remotes, DataStores, UI entry points, and classifies the game type | Every mechanic has `file:line`, the method used, a confidence and a status (`confirmed` or `inferred`) |
| `/playermind:journeys` | Proposes journeys (onboarding, first reward, first upgrade, progression, shop, inventory, session flow, multiplayer, adversarial) only when the code contains what they need | Steps without code evidence are flagged |
| `/playermind:experiment` | Runs a journey for a profile at the highest level actually available | Level A: read the code. Level B: computed from your config values, or your own test commands. Level C: a live Studio playtest that Claude drives through Roblox's Studio MCP. PASS or FAIL only when something ran; a reading or a calculation is NOT_VERIFIED |
| `/playermind:senses` | Review Studio UI and sound or compare two PNG, PCM WAV or Client JSON captures | Separates measured signals, potential usability issues and direct Studio evidence |
| `/playermind:friction` | Writes a friction map (Markdown + an offline HTML page) | Severity, affected profiles, evidence, confidence, fix and retest steps for each finding |
| `/playermind:compare` | Compares a baseline with a variant: a git revision, your uncommitted edits, a worktree, or a "what if this price were 30" override | Reports `supports`, `rejects` or `cannot-determine`, plus every confounding change |
| `/playermind:verify` | After a fix, shows what was resolved, what's new, and reruns stale experiments | Results tied to changed files are never reused |
| `/playermind:security` | Exploits grouped as confirmed in code, possible, or reproduced live. Follows client values across modules (`Remote -> Inventory.add -> Inventory.store -> write`), reads Knit services, data tables, receipts, admin remotes | Each finding has `file:line`, the full path, what an attacker needs, what they get, and a fix. "Reproduced" only comes from a live run |
| `/playermind:economy` | Payback per item, shop order vs best buying order per profile, sell-back loops, egg and drop odds, Robux products kept apart, free-to-play vs paid | Every number shows its formula and assumptions. Calculated from config, not from players |
| `/playermind:forecast` | Simulates variable pace and drop chances. Compare two prices using the same sample of sessions | Seeded model with P10, P50 and P90 timing and explicit assumptions |
| `/playermind:metrics` | Compare two aggregate exports and save an offline HTML report with retention intervals, session length and funnel losses | Each day has its own eligible population. A blank day stays unknown |
| `/playermind:matrix` | Compare offline estimates across player profiles and journeys in one scan | Test and Studio results appear separately. A preview never counts as a pass |
| `/playermind:gate` | Check release criteria against the current scan, executed tests and recorded Studio sessions | Critical gaps hold by default. Missing required evidence blocks the gate |
| `/playermind:updates` | Show the running version, next launch and last known update status | Local status only. The standalone update channel is controlled from the CLI |
| `/playermind:map` | Which remotes exist, who fires them, what each handler checks and what server state it reaches; what a file requires and what depends on it | Read from code |
| `/playermind:impact` | What an update touches: changed files, systems that depend on them, security findings resolved or new, broken requires, economy values that moved | Static comparison of two revisions; says what to retest live |
| `/playermind:swarm` | Six player types (new, casual, competitive, exploit hunter, free-to-play, advanced) look at the same evidence with their own strategy | Every line is tagged code, calculated, hypothesis, seen live or live test needed. Nobody plays |
| `/playermind:agents` | Six player agents (beginner, casual, competitive, explorer, grinder, exploit tester) with written decision rules play through your economy and log every decision: where they quit, get stuck, grind with nothing new, or find an abuse | A model of your config, not gameplay. Problems are withheld when the economy reading is too uncertain (measured: [BENCHMARKS.md](BENCHMARKS.md)) |
| `/playermind:history` | What changed since an earlier scan: new findings, findings that came back after a fix, findings gone, files changed | Exact comparison of stored scans; "gone" isn't proof of a fix |
| `/playermind:hunt` | Investigates one suspect step by step, runs live tests only in a test place, proposes a fix and a regression check | Stops for approval before security, saving, purchase or economy changes |
| `/playermind:status`, `/playermind:doctor`, `/playermind:init` | Status, setup diagnosis, first-time setup | |

## Autopilot in 0.11.0

Ask Claude to change a shop price, fix a save bug or review a Roblox edit. Claude Code can select the Autopilot skill from the request. To start it explicitly, use `/playermind:autopilot`. The first review establishes a local baseline. Later reviews use file changes, Luau dependencies, player profiles and model inputs to decide which journey estimates to repeat.

While the skill is active, supported Claude Code edits trigger a local check. The skill guides Claude through authorized repairs and retests. It never grants permission to edit files, run project commands or access a live place. A separate [adaptive MCP catalog](INSTALLATION.md#smaller-mcp-catalog) starts with three tools for clients that support list changes. See [the workflow](USAGE.md#19-autopilot) and [benchmarks](BENCHMARKS.md).

## Player senses in 0.10.0

Try `/playermind:senses live` in a test place with Studio MCP connected. Claude checks the game view, reads UI geometry and sound state on the Client, and compares what happens after an action. For a shop test, look for a reachable buy button, a visible balance change and feedback when the purchase succeeds. Missing capture or Client access stays explicit.

For offline comparisons place the requested captures in `.playermind/imports/` after initialization.

```
/playermind:senses before.png --compare after.png --region 120,80,240,64
/playermind:senses old.wav --compare new.wav --report
/playermind:senses phone.json --compare tablet.json --mode sonnet
```

Opus is the default detail budget. Sonnet gets a shorter review and smaller previews. The plugin never changes the active model. By default file imports return measurements only. Add `--image` in Claude Code only for images you want Claude to see. Review [capture limits, evidence and examples](USAGE.md#18-player-senses) and the [offline benchmarks](BENCHMARKS.md).

## Fast project reviews

- MCP analysis, mechanic lookup, journey lists and offline experiment results default to the short view. Request `full: true` for detailed evidence. The CLI keeps the detailed view and supports `--brief` for init, analysis, journeys and queries.
- `/playermind:matrix` checks several player profiles and journeys from one scan. Compare the estimates with existing test and Studio records. Add `--report` for a local HTML table. See [the walkthrough](USAGE.md#16-journey-matrix).
- For a small context window, [core mode](INSTALLATION.md#smaller-mcp-catalog) exposes seven MCP tools. Studio mode exposes 15 tools for live testing. The default includes all 29.

## Automatic updates

For a Marketplace installation use Claude Code's auto-update setting for the PlayerMind marketplace. For a trusted standalone copy, run `node dist/cli.js updates enable` once in the plugin folder. At the next launch the CLI or MCP server checks the stable channel, then checks at most once per 24 hours automatically. The original checkout stays intact. See [installation and rollback](INSTALLATION.md#automatic-updates).

## Try a forecast and a release check

Try a price change on a copy of the bundled simulator. Run these commands from the plugin directory with Node.js 20 or newer. The example creates a disposable game folder and uses the bundled CLI.

```sh
game=$(mktemp -d)
cp -R test/fixtures/simulator/. "$game/"
node dist/cli.js init --root "$game"
node dist/cli.js forecast --root "$game" --seed 42 --trials 1000 --set 'Upgrades[1].Price=30'
node dist/cli.js gate --root "$game" --severity high
```

The gate reports findings and current evidence. Add `--require-tests` or `--require-live` to require executed checks. The forecast shows both prices with the same sampled player speeds. For a measured funnel, use your own aggregate CSV. The [usage guide](USAGE.md#10-session-forecast) covers both commands and the optional XML reader. The [local benchmarks](BENCHMARKS.md) cover fixtures and synthetic scale tests.

## Token use with and without the plugin

`npm run bench:tokens` measures the text returned by direct file reads, selective reads and PlayerMind on the same fixtures. It includes startup estimates with selected or full MCP tool definitions and a separate lookup benchmark. Small projects and exact text searches can be cheaper without the plugin. See [results, assumptions and raw data](BENCHMARKS.md#playermind-versus-direct-reads). The offline benchmark makes no model calls.

## Earlier measurements on real games

Version 0.6.0 ([AUDIT.md](AUDIT.md)): every point of an outside review checked against the code; 6 real defects fixed with regression tests (the worst: test commands that kept running after PlayerMind stopped, and a linked profile file that leaked the start of any readable file). The held-out benchmark reproduces exactly from pinned commits (`node scripts/repro.mjs bench/set6.json`, 25 of 25 games).

From [BENCHMARKS.md](BENCHMARKS.md), version 0.5.0 on 89 games:

- On 25 games cloned after the code was frozen, **3 of the 6** findings 0.5.0 adds were correct: 3 of 4 security findings (a Knit shop that takes the price from the client, among them), 0 of 2 economy findings.
- **1,486 of 1,486** planted bugs found on 64 games (596 of them for the new rules), with **0** false alarms on 1,546 correct versions of the same code.
- About 6 to 12% slower than before in total; the median game still takes about **0.13 s**.
- The new economy, map, impact and swarm reports are calculations and readings of the code, not measurements of players.

Version 0.4.0, on 61 games:

- **50%** of findings were correct on games PlayerMind had never seen (14 of 28, checked by hand). Security findings were right 14 of 14 times.
- **830 of 830** planted bugs found, with **0** false alarms on 774 correct versions of the same code.
- **27%** of journeys had a raw offline outcome in that version. Coverage was 74% for economy journeys and 2% for journeys that need a live test.
- A median of **0.25 s** to analyse a game and **0.07 s** to re-check it. The summary Claude reads is a median of **95×** smaller than the code.

After 0.4.0: **38% fewer findings** on the same 61 games (108 to 67) with no security finding lost, mostly from DataStore calls that every caller already wraps in `pcall`.

## What it does not do

- It doesn't simulate real people. Profiles like "first-time player" or "collector" are editable test configurations with stated assumptions. A profile passing a journey doesn't predict what real players will do.
- It doesn't play your game by itself. Live (level C) runs need Roblox Studio with its MCP server, and Claude drives them with Roblox's own tools. Everything else is offline analysis, and reports say so on the first line.
- No fun scores, retention predictions or invented percentages.
- It never publishes games or uploads project data to the update service. See [PRIVACY.md](PRIVACY.md).

## Install

You need Node.js 20 or newer and Claude Code.

```
/plugin marketplace add kinetixia/playermind
/plugin install playermind@playermind
```

Details, local installs and the optional Roblox Studio connection are covered in [INSTALLATION.md](INSTALLATION.md).

## Quick start

In a Roblox project folder (a Rojo project works best), start with:

```
/playermind:start
```

It sets PlayerMind up and shows the three findings that matter most. From there, the full toolset:

```
/playermind:init
/playermind:analyze
/playermind:journeys
/playermind:experiment J-first-upgrade first-time
/playermind:compare --set "Upgrades[1].Price=30" --metric secondsToFirstItem --expect decrease
/playermind:friction
/playermind:security
/playermind:economy
/playermind:impact
```

Then open `.playermind/reports/latest.html` in a browser. There's a full walkthrough in [USAGE.md](USAGE.md).

## Documents

- [PRODUCT_SCOPE.md](PRODUCT_SCOPE.md): who it's for, what's in the MVP and what isn't
- [EXPERIMENTS.md](EXPERIMENTS.md): execution levels, profiles, journeys, metrics and formulas
- [ARCHITECTURE.md](ARCHITECTURE.md): how the engine, plugin and MCP server fit together
- [COMPETITIVE_ANALYSIS.md](COMPETITIVE_ANALYSIS.md): what else exists and where PlayerMind fits
- [BENCHMARKS.md](BENCHMARKS.md): measured results and how to reproduce them
- [PRIVACY.md](PRIVACY.md) and [SECURITY.md](SECURITY.md)
- [CHANGELOG.md](CHANGELOG.md)

## Development

```
npm install      # dev dependencies only (TypeScript, Node types)
npm test         # builds and runs the offline test suite
npm run bench    # offline fixture and context benchmarks
npm run bench:autopilot  # compare targeted checks to the full matrix and gate
```

`dist/` is committed so the plugin runs without a build step. PlayerMind has no runtime dependencies.

## License

MIT, see [LICENSE](LICENSE).
