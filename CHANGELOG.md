# Changelog

## 0.27.0

Steps aside in games that are not for Roblox. Tried in Claude Code on a three.js game with oops, stunttux, cobblecat, kimpact, ferret and ruckus installed.

- **Recognises three.js, Babylon.js, Phaser, PixiJS, PlayCanvas, Godot, Unity and Unreal projects.** There Claude gets one playermind tool instead of 34, and that one answers that this is no Roblox game. Before, Claude was told to set playermind up in such a project.
- A folder that also holds a Roblox game, such as a game next to its website, works as before.
- The skills name Roblox in their descriptions, so they are not picked for a browser game.
- Roblox maps from streetsmith are history: that plugin is now cobblecat and makes maps for other engines. Big `.rbxmx` maps are still read.

## 0.26.0

Works together with oops, stunttux and streetsmith. Tried in Claude Code with all of them installed. Update rocore to 0.15.0 at the same time.

- **An undo with [oops](https://github.com/kinetixia/oops) is checked like an edit.** The game is played again with the files that were put back. Before, an undo that brought an exploit back went unnoticed.
- **City maps from [streetsmith](https://github.com/kinetixia/streetsmith).** A map with 43,000 objects is read once per check and no longer up to three times. Such a map still makes an edit about 5 seconds slower with both plugins.
- Edits in folders that belong to tools, such as `.streetsmith`, no longer start a check of the game.
- Tested without Roblox Studio.

## 0.25.0

The simulated player now tries out what every button really does, and you can write down the rules of your game. Update rocore to 0.14.0 at the same time.

- **Every action is an experiment.** After the first use, the same button, prompt or pad is tried again with no money, with exactly its price, with one coin less, with a full bag, twice in a row, and until something stops it. The run notes what it took, what it gave and how long it lasted.
- **What the game says is compared with what it does.** Reported are a price that differs from the text, a boost that is over too early or never, a purchase that is paid twice and helps once, goods that are sold and stay in the bag, a recipe that leaves one material, a limit that is passed by one, a level that is ignored, purchases that are missing after the next visit, and more.
- **Your own rules.** Say "the sword costs 100" and Claude keeps it with `playermind_rules`. Every later run checks it. `playermind rules` lists them.
- **Before and after.** `playermind rehearse actions` lists every action with its effect, `playermind rehearse changes` shows what your edits altered. Claude is told by itself when an edit changed how something works.
- **Five new rules when reading code:** a range that is always true or never, a key that is written in another case, a hole left in a list, one item in a price list whose buying and selling price are the wrong way round, and a `return` for one player that ends the loop for everybody.
- Fixed: labels with the same name hid each other, so many texts were never read. Two reports about different numbers could cancel each other. A list that was put back lost its parts, which caused a false "pays for every message".
- Measured four times on new games, each before any tuning on it: **31 of 109 mistakes found, 0.24.0 found 19**, with 8 false alarms, which were removed afterwards. Two of three mistakes still go unnoticed, see [benchmarks](BENCHMARKS.md).
- Tested without Roblox Studio.

## 0.24.0

Short waits after an edit, a simulated player that misses less, and 39 new rules. Update rocore to 0.13.0 at the same time. Both names are written in lower case from now on.

- **Edits no longer wait for the whole run.** The game is played in the background. Both plugins together added 9 to 16 seconds to an edit and now add about 1 to 3. A question at the end waits only for a run that is still going.
- **A run that was cut short says so**, with the parts it didn't get to. Heavy games get further in the same time: every part has its share, every remote is tried once before any is tried twice, and a frame event that keeps failing no longer eats the run.
- **Every button is pressed**, also when one helper makes many of them. Buttons that no run reaches are named.
- **Money in server tables is watched**, not only leaderstats and attributes. Cheating is tried with the goods the player had when the message was sent.
- **No false "lost progress" any more** for money of a single round, or for a leaderboard that was simply behind. A leaderboard, an attribute or a text that keeps an old amount is now a report of its own.
- **New rules, among them:** trades nobody checks again, codes that are never used up, one item that counts as two, paying and being refused afterwards, a failed save that counts as done, new players who share one list, votes and bets that count again, daily waits that are too short or forgotten, players missed by a late script, chances that don't add up to 100, an item that costs more and is worse. Each one is tested against the same code done right.
- Fewer false alarms: goods that take time to make are no sell loop, and a handler that takes something away has a limit.
- Measured on 84 mistakes in four new games, each before any tuning on it: **30 found, 0.23.0 found 20**. What was missed and could be found safely was added afterwards, so the new rules have no fair number of their own yet. On 2,664 public Luau files the new rules spoke five times.
- Tested without Roblox Studio.

## 0.23.0

A smarter simulated player and new rules, from a third sample game with mistakes put in on purpose. Update rocore to 0.12.0 at the same time.

- **The simulated player gets further.** It hits a rock until it breaks, comes back to what has grown again, and plays once with a lot of money, so late parts of the game run too. Skipped when a heavy game has used up its time.
- **New reports from a run:** a reward that pays again for the same thing (the bag isn't emptied, the crop isn't ripe), what a player made that stays in the world after leaving, and progress that is lost because a closing server doesn't wait for the save.
- Remotes that no script sends to are tried too, also with another player and amounts below zero.
- The save of a player who is still there no longer hides that nothing was saved for the one who left.
- **New rules when reading code:** something that belongs to another player is taken without asking who owns it, one waiting time or one table shared by all players, a template that is changed for everybody, an object used after Destroy, a call without the argument the function can't do without, a mark that is set and never checked, a "done" mark that is never set, and settings changed while the game runs.
- A refused payment that nobody reads is also found when the money sits in a class, such as `profile:Pay(80)`.
- Measured on 27 mistakes chosen before the first run: 14 found, no false alarm on 7 traps. What was missed and could be found safely was added afterwards. A condition that is simply the wrong way round is still not found.
- Tested without Roblox Studio.

## 0.22.0

Fixes from two sample games with mistakes put in on purpose. Update rocore to 0.11.0 at the same time.

- **The simulated player really plays.** Before, everything was used once, so whoever sold before finding something to sell never earned and never bought. Now the same things are used in up to 12 rounds, every other one backwards, closed windows are opened again, and of several choices each one is kept for a while. Simulator reports that were missing because of this now appear.
- New reports from a run: a save that always fails because a value can't be stored, progress earned since the last save that is lost on leaving, a player who is kicked when coming back, a purchase that arrives while the player loads and is never given, a balance that falls below zero, a tag that nothing has, and a name that is one letter off from what the project holds.
- Requests behind one shared remote are attacked one by one, also those no button sends.
- **New rules when reading code:** a limit that is checked and never set, a payment whose refusal nobody reads, a field that is loaded and not saved, a save under the player's name instead of the UserId, a table of players that is never emptied, and a window with a fixed size larger than a phone. Check, wait, spend is found on every field, not only on `.Value`.
- **Fewer false alarms:** waiting for `leaderstats` while loading fails, `type(id) == "string" and Items[id]` as a check, a reward that is paid for, `task.spawn(pcall, ...)`, and `math.round` or rounded corners read as a round-based game.
- The audit follows `local h = if ... then handlers[name] else nil` and handlers in a field of an entry.
- A long file path is no longer hidden as if it were a key. Keys and passwords still are.
- A saved map next to a project one folder down is read with it.
- Measured on mistakes chosen before each first run: 13 of 23 in the second game, then 8 of 14 new ones. What was missed and could be read safely was added afterwards. Rewards that can be collected again, crops picked too early and other rules of a game that only its author knows are still not found.
- Tested without Roblox Studio.

## 0.21.0

Fixes from building a real game with both plugins. Update rocore to 0.10.0 at the same time.

- **A save lock that is given back no longer counts as lost progress.** The simulated data store failure called any shrinking number or removed field in the saved data a wiped save, "critical, certain". Now the same visit is played once with working data stores first, and only what the failure itself cost is compared.
- "Certain" needs proof the player would see: less money, a lower level or fewer points at the next visit. When the saved data shrank but nothing visible did, it is called likely and says so.
- The failure now lasts 30 seconds instead of 12, so games that try again for a while are tested too. A save that is deleted instead of overwritten is found as well.
- **The security audit follows requests through one shared function.** `Net.on("Buy", function(player, id) ... end)`, a table of actions behind one remote, a loop that connects a table of handlers and handlers in other modules all lead to the code that does the work, with its file and line. Checks and time limits in the shared function count for every request behind it. What can't be followed is still listed.
- A value inside a message, such as `give(player, message.amount)`, is followed into the function that gets it.
- A handler no longer seems to run into the next function when it contains `if a then b else c` as a value.
- **The Autopilot skill starts in hosted Claude Code sessions.** They refuse a skill that brings hooks of its own. The hooks are in `hooks/hooks.json` only, as before. A copy that is loaded from the folder `updates path` prints has no edit hooks any more, see INSTALLATION.md.
- A damaged or hostile place file can no longer describe an endless tree.
- Tested without Roblox Studio.

## 0.20.1

Fixes for safety and stability. Update rocore to 0.9.1 at the same time.

- **No playtest starts without consent when Studio can't say which place is open.** Such a place now counts as published. playermind finds out what is open before it starts anything. A yes for a place without an ID counts for that one look and isn't saved.
- An older yes that was saved without a place ID is no longer used, so playermind may ask once more. The Exploit Tester refuses a published place before the start, not after it.
- **Only buttons with fully understood code are pressed.** A harmless name is no longer enough. Any button whose code calls the server, can't be followed to the end or can't be found is left alone, and Claude hears which one and why. Fewer screens open by themselves because of this. Open such a screen yourself and playermind looks at it.
- **An entry in a table isn't proof of permission.** `if Plots[plotId] then` shows that the plot exists, not that the player owns it. playermind now asks for a comparison with the owner or an entry in the player's own data, and says when only the existence was checked.
- Two Claude sessions in one project no longer overwrite each other's list of what their edits broke, and one isn't blamed for a script the other is still working on.
- When the game can't be played after an edit, earlier problems stay open and Claude is told. Before, they were silently forgotten.
- A crash can't lock approvals or a live run for good any more. A lock whose process is gone is taken over.
- Saving a file is tried again when Windows briefly holds it, for example during a virus scan.
- Tested on a simulated Studio, not in Roblox Studio itself.

## 0.20.0

- **playermind plays your game without Studio.** It runs the game's own Luau code in a simulated Roblox, with the official Luau VM inside the plugin. A simulated player joins, presses everything, buys, waits, dies, leaves, comes back, meets a data store failure and cheats. `/playermind:play rehearse`, `playermind_rehearse` and `playermind rehearse` start it.
- It happens by itself around every edit. Claude hears within seconds what the edit broke, with the line, and is asked once about serious problems before it finishes.
- New findings from running code: script errors, endless waits, unanswered calls, wiped and lost saves, working exploits, unlimited rewards, purchases that pay twice or never, crashes on bad input and leaks. When reading and running agree, it is one finding marked as confirmed.
- Saved places are read directly: `.rbxl`, `.rbxlx`, `.rbxm` and `.rbxmx`. A place next to a Rojo project adds the map. A game one folder down is found too.
- What isn't in the project is replaced by a stand-in, and nothing that touched one is called certain.
- With rocore 0.9.0 both plugins share one run. playermind says what broke, rocore says what got heavier.
- Game code runs in a sandbox without files, network or processes. Turn it off with `"rehearsal": "off"` in `.playermind/config.json`.
- 25 of 25 planted mistakes found and no false alarm in a well-made test game. The list was used while building, see BENCHMARKS.md. Not compared with Roblox Studio itself.

## 0.19.0

- playermind reads what a button does instead of guessing from its name. It follows the click through your scripts and modules, finds the button that opens the edited screen, also two presses away, and never presses one whose code asks for Robux or sends a purchase, trade or reset to the server.
- Eight new checks for slips that real projects had to fix: a name used before it exists, an assignment that is lost, a fallback that never runs, a comparison that is always the same, the same condition twice, a class that doesn't exist, a layout order that is ignored and a character kept after respawn. See [the benchmark](BENCHMARKS.md#0190-bugs-that-authors-fixed-themselves), including what playermind still misses.
- Eight commands instead of 27. Nothing was removed. The others are now topics of `start`, `verify`, `economy`, `experiment` and `security`, for example `/playermind:verify gate` instead of `/playermind:gate`. MCP tools and terminal commands keep their names.
- The edit check ran twice when the Autopilot skill was loaded. It runs once now.
- Update status tells you how your copy gets new versions. Hooks of a standalone copy now run the updated version too.
- Tested on public projects and a simulated game, not in Roblox Studio itself.

## 0.18.0

- The Autopilot looks at your interface by itself. After an interface edit it starts a short solo playtest, takes screenshots as one player, casual by default, opens the screen that was edited, stops the playtest and compares with the last look. No command is needed.
- Each profile looks for other things. A casual player who can't press the shop button is STOPPED, a hard-to-read label only SLOWS them. Each point names the script and line when it can be found.
- Claude sees the same screenshots, repairs what belongs to the task and looks again. After two repairs without progress it stops.
- Claude can't quietly finish with an interface nobody has looked at. A hook reminds it once per edit, also for edits made straight in Studio.
- playermind learns from you. Say that a finding is wrong for your game and it stays hidden until the cited code changes. After three verdicts a rule is listed earlier or later within its severity. The gate still names hidden high findings.
- The Autopilot sets up a Roblox project by itself on first use.
- Safety: a published place needs one yes, stored outside the project. Buttons that look like a purchase, trade or reset are never pressed. A game you started yourself is never stopped. `"view": {"mode": "off"}` in the config turns the look off and `"numbers"` keeps the pictures on your computer.
- Tested on a simulated game, not in Roblox Studio itself.

## 0.17.0

- Added `/playermind:senses look`. One call takes a screenshot of the running playtest, reads the interface and sound state and says what the player can't use, read or hear.
- Find buttons that are visible but take no press: covered by an invisible frame, under the jump button or under Roblox's top bar. Each result names the object in the way and, when a script names the control, its file and line.
- Measure text contrast in the actual pixels, find states that only colour tells apart for colour-blind players and estimate which control draws attention first.
- Hear more in a WAV: loudness in LUFS, what a small phone speaker loses, whether music covers a cue and whether a loop clicks at its seam. A sound source too far from the listener is reported too.
- JPEG screenshots work next to PNG.
- During a live run, a control that can't be pressed becomes a finding, blocks the gate and comes first in Autopilot after failed runs.
- With rocore 0.7.0, a stutter that returns at a steady interval becomes a finding that names the loop with that wait.
- The Client probe now returns short names of controls and sounds. Player names and long numbers are removed in Studio. Displayed text is still never read.
- Tested on synthetic screens and sounds, a simulated Studio and the official Luau runtime, not in Roblox Studio itself.

## 0.16.1

- Wait until all open Studio windows have reported before choosing one. The first answer can miss the right place.
- Read the place ID from the window name, where current Studio versions put it, and ignore windows without a place.
- Read scripts in smaller steps so that Studio freezes for a shorter time in large games.
- Fixed the Studio tests with `LUAU_BIN`. They used simulated answers instead of the Luau runtime. The read-only Studio scripts now pass in it, and a test fails if the runtime is skipped.

## 0.16.0

- Added `/playermind:play`, `playermind_play` and CLI `play`. Six rule-based agents play a real Studio playtest: they read the game's state, choose an action, walk, press keys or click, and check the result.
- Goals can be a place, an amount earned, a purchase, a Tool, a list of places, every interaction in the map or your own conditions.
- Every session ends as PASS, FAIL, BLOCKED or NOT_VERIFIED with its checks, actions, errors with file and line, reproduction steps and limits. Income without input, a goal that was true from the start and a run on other code never count as PASS.
- Test scenarios come from the code and stay GENERATED until they have run on it. Sessions can be repeated and compared between code versions.
- The Exploit Tester calls the game's remotes with seven fixed malformed values. A published place needs separate approval.
- Nothing starts before a preview is approved. A cancelled run or a closed client also stops the playtest.
- The agents were tested against a simulated game and the official Luau runtime. They still need a check in Roblox Studio itself.

## 0.15.0

- Added `/playermind:studio`, `playermind_studio` and CLI `studio`. playermind finds the open Roblox Studio place for the project by selection, place ID, identical scripts, name or active window. It stops and lists the places when none clearly fits.
- Analyse a game without exporting scripts. A folder without Luau scripts, `--source studio` or `"source": "studio"` reads the open place into memory. Script text is never written to disk.
- Compare the folder with the code in Studio before a live run. A run on different code can no longer end as a pass.
- Live runs accept `device` and `players`. Mobile, gamepad and multiplayer runs need an observation that shows that setup, and the gate lists them separately.
- `playermind_studio` with `observe` records players, device, balances, Tool counts and screen checks for a run.
- Work with rocore 0.6.0 during a playtest. Its frame timing joins the same run, and slow frames become a finding tied to the journey.
- Fixed the live plan for current Studio versions, which need a `studio_id` in every call.
- Fixed rocore's files being read as project data. Each measurement made earlier live runs stale.
- The Studio connection was tested against a simulated Studio and the official Luau runtime. It still needs a check in Roblox Studio itself.

## 0.14.0

- Preserve typed signal, callback and table aliases. Resolve references to stable local functions and stop on ambiguous or mutated bindings.
- Evaluate numeric and ownership checks on paths reaching a sensitive write. Expose separate facts for type, finiteness, bounds and server decisions. Follow multiline expressions and stop at separate statements. Hold the gate on unresolved authorization.
- Read simple local debit aliases and additional fee fields. Flag stale or contradictory creator overrides and lower model confidence.
- Extend the shared Luau corpus to 40 cases. Count unresolved and skipped sites in offline reference scoring.

## 0.13.0

- Follow table callbacks, aliases and immutable signal keys. Report unresolved critical paths in analysis, security, Autopilot and the release gate. Add `--require-critical` for Studio evidence.
- Link direct wallet debits to resolved config modules and separate price types, unlocks and currencies. Support creator classifications in `economyReview`.
- Compare first-item estimates to aggregate exports, including purchase time, session length, pace quartiles and tutorial completion.
- Add a 24-case shared Luau corpus, an offline reference scorer and a reproducible local release check.

## 0.12.0

- Select the next check and relevant adaptive MCP tool using current test results, affected mechanics and missing Studio coverage. Show the decision, reason, target and verification step.
- Compare first-purchase timing across edits for the same profile and item. Show the modeled balance at the patience window and withhold the amount when confidence is low.
- Check current observed purchase times against the discrete model without rewriting game data or profiles.

## 0.11.2

- Follow simple receipt, leave and shutdown callbacks through up to six same-file calls. Distinguish reading an ID, indexing an in-memory table and referencing the ID in an update. Show unresolved handlers explicitly.
- Keep shutdown completion and durable grants unverified until tested. A static session-flow review can identify risks and show a write path. It cannot certify persistence.
- Compare continuous first-purchase time with discrete actions at the profile pace. The price-order schedule, patience threshold and forecast still use continuous income.

## 0.11.1

- Removed the README screenshot and plugin icon. New installs use an image-free runtime index. Older standalone launchers reuse their existing icon when updating.

## 0.11.0

- Added `/playermind:autopilot`, `playermind_autopilot` and CLI `autopilot`. The first review checks all recommended pairs. Later checks use code dependencies, changed inputs and profile fingerprints. Partial scans preserve the previous baseline.
- Added a scoped Claude Code PostToolUse hook for supported edits, guidance for authorized repairs and targeted follow-ups, and a switch to disable automatic checks.
- Added optional `PLAYERMIND_TOOLS=auto` with three initial tools, per-session expansion and retirement, and MCP list change notifications. Full, core and Studio catalogs remain available.
- Added an offline benchmark comparing a matrix plus gate against incremental review. Results include reply lengths, changing tool catalogs and a simulated save regression.

## 0.10.0 (20 December 2026)

- Added `/playermind:senses`, `playermind_senses` and CLI `senses` for local capture analysis and live player checks. Studio plans now request viewport and Client readings before and after input. The CLI JSON result includes the live protocol.
- Added checks for cropped, off-screen and overlapping controls, text fit, contrast, touch size, loading, muted sources, loop layering and zero loudness readings. Limited scans are marked partial.
- Added bounded PNG region comparisons, opt-in MCP image previews, integer PCM WAV timing and level checks, and offline HTML diagrams. No new runtime dependencies.
- Added Opus and Sonnet detail budgets and the 15-tool `PLAYERMIND_TOOLS=studio` catalog. Full and core modes remain available.
- Corrected inferred-only live run memory and the treatment of locally analyzed captures. An imported file cannot create a passing Studio record through Senses.
- Added [measurements](BENCHMARKS.md) for all catalogs, source reads without a plugin and synthetic media. The Studio probe still needs validation in Roblox Studio.

## 0.9.0 (20 December 2026)

### Player journeys and evidence

- `/playermind:matrix` previews recommended or selected journey and profile combinations from one scan. It displays offline estimates, purchase times and current saved test and Studio results separately. The offline HTML report provides reasons and retest commands.
- `gate --require-all-profiles` checks Studio coverage of each recommended combination. The existing `--require-live` criterion is unchanged.
- Concurrent observation writes for a live run are serialised. Only one finish can succeed. Malformed run files and missing current validity fingerprints raise errors. A nonzero exit or timeout takes precedence over a contradictory passing flag.

### Context and reliability

- MCP responses for analysis, query, journeys and offline experiments are shorter. Use `full: true` for detail. Queries support bounded paging. CLI analysis supports `--brief`.
- `PLAYERMIND_TOOLS=core` selects seven tools for small contexts. All 27 tools remain available by default. The offline benchmark reports both catalogs, first-use overhead and retrieval without a plugin.
- Malformed messages share the queue limit. Invalid request IDs, deeply nested arguments and excessive argument counts are rejected. Managed installation checks cover the asset directory, extra root files and launch metadata.
- See [installation](INSTALLATION.md#automatic-updates) for the 0.8.0 launcher and [benchmarks](BENCHMARKS.md) for measurements and limitations.

## 0.8.0 (20 December 2026)

### Installation and recovery

- Standalone CLI and MCP installations can opt into a daily stable channel. `updates status` reads the local state. `check` previews a release, `apply` installs or repairs it, `disable` pauses automatic checks, and `rollback` restores an earlier verified copy and pauses checks. The original installation and game files stay intact. The status tool is also available as `/playermind:updates`.
- A local build writes `updates/stable.json` alongside the compiled runtime. The launcher checks version metadata, import targets, sizes and SHA-256 digests before activating a copy. The channel trusts the official repository over HTTPS. There is no independent signature. `PLAYERMIND_OFFLINE=1` blocks update requests.
- Marketplace users can enable Claude Code's own automatic updates. Standalone users on earlier releases need one manual upgrade. See [installation](INSTALLATION.md#automatic-updates).

### Release checks and player metrics

- `/playermind:gate` and the CLI report `CLEAR` or `HOLD` with reasons and retests. Choose a severity threshold and optionally require current test or Studio coverage. The default decision appears in both friction reports. Live runs require observations to pass. Inconclusive retries no longer hide earlier observed failures.
- `metrics` compares two aggregate exports, detects overlapping dates and incompatible funnels, and adds retention intervals, session changes and drop-off deltas. `--report` saves an offline HTML summary without individual CSV rows.
- Shops with constant income gains reuse a ranking and compare alternatives in cost order. Multipliers keep their dynamic evaluation. See [local benchmarks](BENCHMARKS.md).

### Benchmarks and evidence

- The default benchmark now compares first-use and already-loaded MCP responses against both full and selective reads without the plugin. `npm run bench:tokens` runs only the offline context comparison. The separate Claude Code harness reports matched usage and cost differences by task.
- Currency and progress stat references now point to the name assignment even when an earlier DataStore name uses the same string.

### Compatibility and reliability

- **Review existing test approvals again after upgrading.** Command approval now includes timeouts and journey coverage. Command names must be distinct. `trust-tests --revoke` removes one project's approval. Concurrent approval writes are serialised.
- The MCP server limits queued requests. The setup check verifies workspace safety and checks for a final blanket ignore rule. The scanner excludes managed update storage.

## 0.7.0 (20 December 2026)

### Design and player journeys

- `/playermind:forecast` compares a baseline and proposed changes with the same seeded samples. It reports session milestones, purchase time percentiles and independent odds for rare rewards.
- `/playermind:metrics` summarises local daily cohort exports. It calculates D1, D7 and D30 with a separate eligible population for each day, session-weighted duration and losses between journey milestones.
- `/playermind:economy` reports 50%, 90% and 95% opening counts for the rarest entry and the probability of reaching it in one session. All entries in each recognised group contribute to the denominator. Overrides accept a qualified file and path when short names collide.
- Timelines, agents, strategies and comparisons share a multiplier rule. The default comes from explicit Luau assignments where available. An override selects the strongest multiplier or a cumulative product. A free starter can unlock an income stream.
- Optional XML indexing reads selected instance names, relationships and visibility flags from `.rbxmx` and `.rbxlx`. Relevant entries link to their source lines. Embedded scripts stay opaque.
- The standalone friction report adds text search, severity filtering, reset and XML counts. Its overview links follow the order of the findings. Studio plans include numeric leaderstats and Tool counts at inventory checkpoints. Runtime testing still requires Studio.

### Reliability

- File additions, deletions, changed settings and Rojo data filenames invalidate stale runs. A restored mtime alone no longer suffices to reuse cached content. Queries refresh the index.
- Partial analysis blocks a positive experiment outcome and a comparison verdict. Missing profile results cannot be silently dropped. Verification reports skipped runs and unverified fixes.
- History, impact and verification match repeated findings one at a time across line moves. Impact follows consumers of deleted modules through the earlier dependency graph. DataStore checks recognise more protected callbacks and distinguish unrelated names.
- Offline verification reuses one source snapshot across replays. Files are read in bounded batches. Literal checks reduce unnecessary ignore-pattern matching. Large indexes and caches use compact JSON.

### Local execution and privacy

- Git revision tracking compares file bytes to HEAD objects without asking Git to process the working tree through clean filters. Git snapshots are bounded and scoped to the current project.
- MCP handles cancellation by request ID and limits input lines. A notification cannot execute a tool call. Explicit false flags stay false. Approved commands requested for execution cannot be replaced by an old model result.
- Live observations, notes and sensitive metric fields are redacted. A stopped run without observations does not count as live evidence.
- `scripts/simulate.mjs` now edits only a temporary fixture copy. The old harness could delete an existing playermind workspace. `scripts/verify-bench.mjs` measures eight offline replays after a source edit.

See [usage](USAGE.md#10-session-forecast) and [local benchmark results](BENCHMARKS.md).

## 0.6.0 (18 December 2026)

An audit of 0.5.0 against an outside review, point by point, with a regression test for every real defect: [AUDIT.md](AUDIT.md). Plus player agents with decision logs, and scan history. Findings on real games are unchanged (25 held-out games, identical output); speed is within noise.

Security and reliability fixes:

- Test commands no longer outlive playermind. They used to keep running, with no timeout, after Ctrl+C or when Claude Code closed the server. They're now stopped on exit, on SIGINT/SIGTERM/SIGHUP, when the request is cancelled (`notifications/cancelled`), and when the client disconnects. On Windows the whole process tree is stopped (`taskkill /T`).
- A custom profile in `.playermind/profiles/` that was a link to another file printed the start of that file in an error. Profiles are now read like playermind's other JSON: links refused, errors never quote content.
- `.playermindignore` now also applies when compare or impact read an old git revision. Before, an excluded folder was read back from history.
- A test command's folder must really be inside the project (a link out of it is refused, and the run is BLOCKED).
- Files are checked before and after opening on every platform, so a file swapped for a link or junction in between is refused on Windows too (no `O_NOFOLLOW` there). Folders are re-checked before they're listed. Reads stop at the size limit even if a file grows.
- One script that can't be read or analysed no longer stops the analysis: it's skipped and reported as partial.
- A call chain cut at the depth limit used to look the same as a checked value. It's now reported as partial analysis, the limit is configurable (`maxCallDepth`, 1 to 32, default 6), and each search has a work budget.

Honest labels (no stored format changes):

- Runs show a test status: PASS or FAIL only when something executed (approved test commands or a live Studio run), BLOCKED when it couldn't run, NOT_VERIFIED for a code reading or a calculation (with what it said). Before, a calculation could show `PASS`.
- Findings show a certainty: CONFIRMED, LIKELY, POTENTIAL or NOT_VERIFIED, and say "not reproduced in Studio" unless a live run says otherwise.
- The approval prompt for test commands shows the folder, the timeout, and that the command isn't sandboxed.

New commands (and MCP tools):

- `/playermind:agents`: beginner, casual, competitive, explorer, grinder and exploit tester. Each follows a written decision rule toward a measurable goal through the economy model and logs every decision with its reason; reports quit points, softlocks, monotony, content running out, currency with nothing to spend it on, and abuse (sell-back above cost, free power-ups, extreme multipliers). Model only. Measured on 25 held-out games first: when the economy reading was uncertain every agent problem was wrong, so problems are only shown for high-confidence economies in simulators and tycoons, and otherwise kept as leads in the JSON output.
- `/playermind:history`: every analysis that changes the result stores a small snapshot (no source text). Compare any two: new findings, findings that **came back** after a fix, findings gone, files added/removed/changed. `/playermind:analyze` now ends with a one-line summary of what changed since the previous different scan. `clear` deletes the history.

Benchmarks:

- Set 6 reproduced from scratch: 18 findings against 13, 6 added and 1 removed, as published. Commits are now pinned in `bench/set6.json`, and `node scripts/repro.mjs bench/set6.json` clones by commit and checks every game (25 of 25 match).

Docs: [AUDIT.md](AUDIT.md), [docs/LUAU_SUPPORT.md](docs/LUAU_SUPPORT.md) (what the Luau reader handles and what it doesn't), known limits in [SECURITY.md](SECURITY.md).

## 0.5.0 (18 December 2026)

From a game scanner toward a game intelligence tool: security that follows data across modules, economy maths you can check, a system map, update impact and a player swarm. Measured on 89 real games, numbers in [BENCHMARKS.md](BENCHMARKS.md). Nothing here sends data anywhere or adds dependencies.

Security:

- Writes into data tables count as server state: `profile.Data.Coins += amount`, `data.Items[id] = (data.Items[id] or 0) + count`, `table.insert(profile.Data.Items, item)`. Before, only `.Value`, attributes and `Health`-style properties were seen, so games using ProfileStore-style data had no coverage.
- Client values are followed across modules, up to 6 calls deep, through `require` aliases (`Remote -> Inventory.add -> Inventory.store -> write`). The finding lists every hop with `file:line`, and a check anywhere along the way stops it.
- Knit services: `Service.Client:Method` and `Client.Signal:Connect` are read as remote handlers.
- Every security finding now says what an attacker needs and what they get (`Attacker needs` / `They get` in reports).
- New rules: `integrity/client-decides-trusted-value` (the client sends a price, damage, reward or permission flag), `integrity/admin-remote-without-permission-check`, `integrity/server-invokes-client`, `monetization/receipt-grants-missing-player`, `monetization/receipt-not-idempotent`, `logic/handler-first-param-not-player`, `logic/fireserver-sends-local-player`, `logic/client-writes-leaderstats`.
- Fewer false alarms: lookups tested before use, `table.find` allow-lists, equality checks, ownership calls in conditions, player settings, per-frame input, admin-gated handlers and rate limiters (`limiter:allow(player)`) are recognised. A lexer bug is fixed: `type(x)` was never counted as a check because `type` was read as a keyword.

New commands (and MCP tools):

- `/playermind:security`: confirmed in code / possible / reproduced live, with coverage (how many handlers check every argument, how many couldn't be followed).
- `/playermind:economy`: payback per item, buying strategies per profile (shop order vs best payback), sell-back loops, egg and drop odds, Robux products kept out of the in-game timeline, free-to-play vs paid. Every number shows its formula and assumptions.
- `/playermind:map`: remote -> handler -> what it checks -> what server state it reaches; or, for one file, what it requires and what depends on it.
- `/playermind:impact`: what an update touches (changed files, dependents through `require` and shared remotes), security findings resolved or new, broken requires, economy values that moved. Default: your uncommitted changes against HEAD.
- `/playermind:swarm`: six player types (new, casual, competitive, exploit hunter, free-to-play, advanced) read the same evidence with their own strategy. Every line is tagged code, calculated, hypothesis, seen live or live test needed. They don't play.
- `/playermind:hunt`: a step-by-step bug investigation that only runs destructive tests in a test place and stops for approval before sensitive fixes.
- Two new built-in profiles: `free-to-play` and `advanced`.

Economy:

- New findings: `economy/sell-loop` (sell value at or above price), `economy/dominated-upgrade` (flat income only), `economy/content-runs-out` (high-confidence configs only), `economy/extreme-drop-odds`.
- Robux prices (`RobuxPrice`, a game pass or product id next to a price, prices under GamePasses/Products/Boosts or in a monetization file) are kept apart from in-game prices. Drains per second aren't income, and price-growth constants (`COST_SCALE`) or values below 1 aren't prices.
- "Adds nothing" and "dominant strategy" were tried as findings. "Adds nothing" was wrong 8 times out of 8 on real games, and "dominant strategy" (4 times) couldn't be checked without knowing how the game combines multipliers. Both stay as calculations in `/playermind:economy`, where the assumption (multipliers don't stack) is shown.

Measured (details in BENCHMARKS.md): on 25 games cloned after the code freeze, 3 of the 6 findings 0.5.0 adds are correct (3 of 4 security, 0 of 2 economy). Planted bugs: 1,486 of 1,486 found on 64 games (596 for the new rules), 0 of 1,546 false alarms. Analysis is 6 to 12% slower in total. 108 tests pass.

Also in 0.5.0, from the hardening pass after 0.4.0:

- Terminal safety: file names and strings from the game can no longer inject ANSI/OSC escape sequences into CLI output, MCP tool text or Markdown reports.
- Lexer: `\z` line continuations, `\u{…}`/`\x`/decimal escapes and nested backtick interpolation are read correctly, an unterminated string no longer shifts the line numbers of everything after it, and hostile nesting (200,000 levels) is read in milliseconds instead of overflowing the stack.
- Stale live runs are no longer shown as current verdicts on the friction map; they're marked stale with a rerun hint.
- A 512 MB cap on total source size. Every file counts toward it, read or reused from cache, so a warm run stops at exactly the same file as a cold one. When any scan limit is hit, the analysis says it's partial and why.
- Every finding has a `Limits` line saying what its rule can't see. Inconclusive runs say what would settle them.
- Economy model: negative, NaN or infinite rewards and costs are dropped and listed instead of producing nonsense times; items out of reach in one session are reported.
- Remote handlers: client values are followed through local aliases (`local n = amount`, `amount :: number`, `tonumber(amount)`), handlers connected with `:Once` and `:ConnectParallel` are read, and `Connect(Shop.onBuy)` follows a function defined in the same file. Before, all of these were silently skipped.
- Typed parameters like `items: {string}` or `cb: (number) -> ()` no longer create fake parameters.
- `math.clamp` no longer counts as NaN protection: in Luau `math.clamp(0/0, 1, 10)` returns NaN.
- When the client picks a slot inside the player's own data (`plr.Data[slot].Value = v`), the finding says so and is medium instead of high: other players are out of reach.
- 6 new tests, including a 400-round lexer fuzz test.

Precision and new checks:

- DataStore: a call isn't reported when every place that calls its function does so inside `pcall` (followed across modules, up to 8 levels). Unprotected calls in one function become one finding that lists the methods and lines. On the 61 benchmark games this rule went from 63 findings to 20: most calls were merged into one finding per function, and the rest are wrapped in `pcall` by every caller (checked by hand).
- Handlers that forward everything (`function(...) Shop:onBuy(...) end`, `function(player, ...) return give(player, ...) end`) and method handlers (`function Shop:onBuy`) are followed to the real function.
- New rule `integrity/check-then-spend-race`: a handler checks a balance, yields (`task.wait`, `*Async`, `InvokeClient`) and only then subtracts, so two quick requests can both pass the check. Quiet when the handler uses a lock or debounce flag.
- New rule `integrity/nan-passes-guard`: a client number is checked from both sides, but only in the form `if x < MIN or x > MAX then return end`, which NaN passes. Quiet for the accept form `if x >= MIN and x <= MAX then`.
- Every finding has a verdict a person can read: confirmed, suspected or worth a look, plus what it's based on (read directly, pattern match, guess from names, calculated, live playtest). Findings are sorted by impact, with informational ones last.
- `/playermind:start`: one command sets up the project, builds the friction map and shows the top 3 problems with evidence and a fix.
- Economy model: multipliers and income items bought along the way are applied to the timeline (highest multiplier owned, not stacked). Keys like `CostPerSecond` are no longer read as prices.
- Faster and smaller on big projects: the cache isn't rewritten when nothing changed, and call sites are stored compactly (cache about a third smaller). At 25,000 files a warm run takes 8.7 s.
- `scripts/ab-bench.mjs`: a harness to measure Claude Code with and without the plugin on the same tasks (tokens, time, answer quality). It needs your own `ANTHROPIC_API_KEY`; no results are published yet.
- A catalogue test with a firing and a quiet project for 14 rules, plus robustness and economy tests (87 total).

## 0.4.0 (17 December 2026)

Deeper exploit detection, more journeys settled without playing, and a benchmark on 61 real games (4 sets, the last one scored on first contact). Numbers are in BENCHMARKS.md.

- New rule `integrity/client-number-out-of-range`: a client number that's checked, but not from both sides. Catches negative amounts that turn a cost into a gain, NaN slipping past `if x > MAX`, and gains with no ceiling. It's critical when the number is subtracted.
- New rule `integrity/client-chosen-target`: the client decides which object the server writes, moves or destroys (`target.leaderstats.Coins.Value = ...`, `Stats[att].Value += ...`, `obj:Destroy()`), with no check before it.
- Remote handlers are followed when passed by name (`remote.OnServerEvent:Connect(onBuy)`), through `SetAttribute` writes to stats, and into functions in other modules (`Economy.add(player, amount)` is traced to the module that writes the value). A project's own validators (`if not isValidAmount(x)`) count as checks.
- The adversarial and session-flow journeys can now pass at level A when the server code shows the whole contract: every handler checks its client arguments, or data is loaded, saved on leave and shutdown and protected. 27% of journeys now get a pass or fail without playing, up from 21%.
- Economy rewards are read from named constants, table fields (`data.Coins += REWARD`) and helper calls (`AddCoins(player, 10)`), ignoring purchase grants.
- Rojo JSON/TOML modules and `.rbxm`/`.rbxmx` models count as instances, so `require(script.Parent.Config)` pointing at `Config.json` isn't reported as missing.
- Routers like `function(player, ...)` no longer count as checked handlers.
- `scripts/inject.mjs` has 17 harder cases modelled on real games (9 bugs, 8 controls), 29 in total.
- 5 new tests (64 total).

## 0.3.0 (17 December 2026)

Measured on 37 real open-source Roblox games. Results and method are in BENCHMARKS.md.

- Far fewer false alarms on real projects. Requires into Wally `Packages`, git submodules and `ObjectValue` targets count as external instead of missing. Missing modules are reported once per target. Aliases like `local Modules = script.Parent` resolve correctly. Projects with several Rojo files (lobby and game places) are merged.
- Remotes fired through wrapper modules, or named in server-side strings, no longer show up as unhandled.
- DataStore checks understand pcall around the calling function, ignore `HttpService:GetAsync` and vendored session libraries (ProfileStore, ProfileService, DataStore2 and others), and treat MemoryStore separately. Calls that may be protected by a caller are reported as inferred and medium.
- `no-bindtoclose` only fires when the game saves on leave.
- Game type is weighted by how much of the code uses each mechanic, so a single "egg" no longer makes a game a simulator.
- Fixed: a crash on projects near 25,000 scripts (cache too big to reload), quadratic slowdowns in large projects (a warm run on 5,000 scripts went from 7.9 s to 0.7 s), and a stack overflow on cyclic Luau tables that silently skipped the economy.
- The secret rule no longer mistakes asset ids for keys.
- New scripts: `scripts/simulate.mjs` (a full MCP session against a game), `scripts/inject.mjs` (planted bugs and controls) and `scripts/scale.mjs` (1,000 to 25,000 scripts).
- 11 new tests (59 total).

## 0.2.0 (17 December 2026)

A security pass. It assumes the project being analysed may have been written by someone else.

- Test commands from `.playermind/config.json` now run only after you approve the exact commands (`/playermind:verify` asks, or `playermind trust-tests`). Approval is stored outside the project and resets when the commands change. Test commands get a minimal environment with no API keys or tokens, and a timeout now also stops their child processes.
- Git is used in a way a hostile `.git/config` can't hijack: no fsmonitor, hooks, filters, pagers or external diff tools, and the working-tree check no longer uses `git status`.
- Gitignore matching was rewritten without regular expressions. A crafted `.gitignore` could previously freeze the scanner or crash it with an invalid pattern.
- `.playermind/` or its sub-folders being a symlink is refused, playermind's JSON files are never read through symlinks, and JSON errors don't echo file contents.
- The MCP server answers malformed messages with an error instead of getting stuck, and schema checks no longer accept inherited names like `constructor`.
- HTML reports allow only their own script, by hash. Inline scripts and event handlers are blocked.
- Redaction is linear-time and works field by field, so it can't corrupt structured observations.
- The scanner caps ignore-file size, source-file count (25,000) and folder depth (64), and opens files without following symlinks.
- New rule `integrity/hardcoded-secret`: Discord webhooks, `.ROBLOSECURITY` cookies, API keys and similar in scripts. It's critical when the script replicates to players. The value itself is never copied.
- 9 new tests (48 total).

## 0.1.0 (16 December 2026)

The first release.

- Claude Code plugin `playermind` with the commands init, analyze, journeys, experiment, compare, friction, verify, status and doctor, plus a background lab-rules skill.
- A local MCP server with 14 tools (no network, no dependencies) and a matching `playermind` CLI.
- Scans Luau and Rojo projects while respecting `.gitignore`, `.playermindignore` and secret-file rules. Results are cached by file hash.
- Detects currencies, leaderstats, remotes, DataStores, shops, upgrades, pets, eggs, checkpoints, hazards, rounds, teams, tutorials, UI entry points and monetization, each with `file:line` evidence.
- Static checks for remote trust, reward cooldowns, DataStore safety, saving on leave and shutdown, receipt handling, unresolved requires, unhandled remotes, onboarding and feedback.
- Eight built-in player profiles, which you can edit or extend.
- Journeys built from the code, with experiments at level A (static), B (economy model or your own test commands) and C (live Studio playtest recorded through the Studio MCP).
- Baseline-vs-variant comparison over git revisions, the working tree, worktrees or value overrides, with confounders listed.
- A friction map as Markdown and an offline HTML report.
- Result validity tracking: results go stale when the files, profile, engine or economy they depend on change.
- Five test fixtures, 39 offline tests and an offline benchmark.
