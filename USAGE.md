# Usage

A typical session, run inside a Roblox project. Commands are slash commands in Claude Code; the same operations exist in the CLI (`playermind <command>`).

## 1. Set up

```
/playermind:start
```

This creates `.playermind/` with its own `.gitignore` (so nothing gets committed by accident) and builds the first index. No existing file is changed.

## 2. Understand the game

```
/playermind:start analyze
```

You get the game type and confidence, mechanics grouped by kind with `file:line`, the economy model (starting balance, reward per action, cheapest items), broken `require()` targets, proposed journeys, the top findings, and an **Unknowns** list of things that couldn't be determined from files.

To ask about one system without re-reading source, Claude uses `playermind_query`, for example "which scripts touch the shop?".

## 3. Pick journeys

```
/playermind:experiment journeys
```

Each journey says which profiles it suits and which levels it can run at here (A, B, C). Claude recommends a few and waits for you to choose.

## 4. Run experiments

```
/playermind:experiment J-first-upgrade first-time
/playermind:experiment J-progression progression
/playermind:experiment J-first-upgrade first-time --set "Upgrades[1].Price=30"
/playermind:experiment J-first-reward first-time --level C  # live, needs Studio
```

- With no `--level`, the best offline level is used. Level B uses the economy model when the journey is about rewards and prices, or your own test commands if you allow them (see below).
- Results are saved in `.playermind/runs/`. Asking again for the same run reuses the old result as long as the files it depended on haven't changed. Add `--fresh` to force a rerun.

### Your own test commands (level B)

Declare them in `.playermind/config.json`. Each command is an argument list, never a shell string:

```json
{
  "version": 1,
  "exclude": [],
  "maxFileBytes": 1000000,
  "tests": [
    { "name": "economy specs", "command": ["lune", "run", "tests/economy"], "covers": ["first-upgrade", "shop"], "timeoutSec": 120 }
  ]
}
```

They never run just because they're in the config, since a project you downloaded could ship its own. The first time, Claude shows you the exact commands and asks. When you agree, the approval is saved outside the project (in your user config folder) and covers exactly those commands. If anyone changes them, you're asked again. From a terminal:

```
playermind trust-tests          # list the commands and whether they're approved
playermind trust-tests <hash>   # approve exactly these commands
playermind experiment J-shop collector --allow-exec
playermind trust-tests --revoke # remove this project's approval afterwards
```

Use `--revoke` when you want to stop future executions. In MCP, call `playermind_trust_tests` with `{"revoke":true}`. Previously saved approvals need a fresh review after upgrading to 0.8.0. Approval now covers the project path, names, arguments, working directories, journey coverage and timeouts. Review the scripts themselves when the project changes. They run as your user, without a shell and with a reduced environment.

### Live runs (level C)

Claude follows a step list with Roblox's Studio MCP tools (start the playtest, move the character, click, read output). Only read-only Luau probes are run, for example reading leaderstats. Each observation is recorded with the tool that produced it. If no observation was recorded, the outcome is inconclusive.

## 5. See the friction map

```
/playermind:start friction
```

This writes `.playermind/reports/friction-<time>.md` and `.html`, and `latest.html`. The HTML page works offline: findings are bricks on a baseplate. Brick length shows how far a finding was tested (1 stud: read the code, 2: numbers or tests, 3: Studio playtest), and dashed "ghost" bricks are hypotheses, not facts. You can filter by profile, by level, or hide hypotheses.

## 6. Try a change before making it

```
/playermind:experiment compare --set "Upgrades[1].Price=30" --metric secondsToFirstItem --expect decrease
```

Compare your uncommitted edits with the last commit:

```
/playermind:experiment compare --baseline HEAD --variant WORKTREE --metric actionsToFirstItem --expect decrease
```

Or compare a branch you keep in a separate worktree: `--variant dir:../my-game-variant`. That folder must be one of this repository's git worktrees. playermind never checks out, creates or edits branches.

## 7. Fix and verify

Approve a fix, let Claude make it, then:

```
/playermind:verify
```

You'll see resolved findings, new findings, metrics before and after, and live runs that now need repeating in Studio.

## 8. Security, economy, system map, update impact, swarm (0.5.0)

```
/playermind:security                        # confirmed in code / possible / reproduced live, each with file:line, attacker needs, impact, fix
/playermind:economy                         # payback per item, buying strategies per profile, sell-back loops, drop odds, Robux products
/playermind:start map                       # remotes: who fires them, which handler, what it checks, what server state it reaches
/playermind:start map --file src/server/Shop.server.luau  # one file: what it requires, what requires it, its remotes
/playermind:verify impact                   # what your uncommitted changes touch (default base: HEAD)
/playermind:verify impact --base main       # against another revision
/playermind:experiment swarm                # six player types read the same evidence, each with its own strategy
/playermind:security hunt F-1a2b3c          # step-by-step investigation of one finding; stops for approval before sensitive fixes
```

What each one can and can't tell you:

- **Security** separates three things. *Confirmed in code* means the rule matched the code exactly (for example `InvokeClient` on the server). *Possible* means the pattern is there, but a check somewhere playermind didn't follow could still stop it. *Reproduced live* only appears after a level C run recorded the exploit in Studio. Static analysis never reproduces anything by itself.
- **Economy** shows its formulas and assumptions next to every number (see [EXPERIMENTS.md](EXPERIMENTS.md#economy-intelligence-050)). Numbers come from your config, not from players.
- **Impact** compares two revisions without running anything: changed files, files that depend on them through `require` or shared remote names, security findings resolved or new, broken requires, and economy values that moved.
- **Swarm** agents don't play. Every line is tagged *code*, *calculated*, *hypothesis* or *live test needed*.
- **Hunt** only runs destructive tests in a throwaway test place, never in a published game or against real DataStores.

## 9. Player agents and scan history (0.6.0)

```
/playermind:economy agents                  # six rule-based players go through your economy; each decision logged with its reason
/playermind:economy agents 40               # show up to 40 decisions per agent
/playermind:verify history                  # list stored scans and what changed since the previous one
/playermind:verify history 1 -1             # oldest vs latest
/playermind:verify history clear            # delete the stored scans
```

- **Agents** follow fixed rules (the beginner always saves for the cheapest thing and gives up past 3x its patience; the competitive player buys the best income per coin; the explorer tries every shop section; the grinder buys what pays back fastest). They show where a rule leads with your numbers, not what real players do. When the economy was read with low or medium confidence, or the game isn't a simulator or tycoon, problems are withheld and the report says why.
- **History** stores a snapshot only when the result changes. "Came back" means a finding an earlier scan had, a later one didn't, and the latest has again: a fix that was undone.
- **Test status** in every run: PASS / FAIL only when your test commands or a live Studio run executed; BLOCKED when they couldn't; NOT_VERIFIED for a code reading or a calculation, with what it said.
- **`maxCallDepth`** in `.playermind/config.json` (default 6, up to 32): how many function calls deep a client value is followed. When a search stops at the limit, the analysis says so instead of treating the value as checked.

## 10. Session forecast

Use `/playermind:economy` to find item paths. Then compare a change without editing the game.

```sh
playermind forecast --profile first-time --trials 1000 --seed 42 --spread 20 --set 'Upgrades[1].Price=30'
playermind forecast --profile casual --set reward=2 --set passive=1 --json
```

These defaults use a uniform rate within ±20% of the first-time profile's actions per minute. Each trial holds the rate fixed for one session. Baseline and variant use the same pace and random draws. Compare first-purchase time, purchases per session and reach per item. Lowering a price may change which item comes first. The text shows up to eight milestones and eight drop groups. JSON includes up to 50 milestones and all eligible drop groups in the model. The extractor keeps up to 30 groups.

Each priced drop table is a separate experiment that spends the starting balance and base earnings on that table. There is no pity system. See [the calculation](EXPERIMENTS.md#drop-probabilities-and-sampling). Estimates depend on the input model. A partial scan must be completed before forecasting.

The MCP tool `playermind_forecast` accepts `profile`, `trials` (1–10,000), `seed` (0–4294967295), `spread` (0–100 percent) and `overrides` (a map of non-negative numbers). Use whole numbers for trials, seed and spread. The limit is two million item and drop steps across all trials per scenario. Overrides accept `reward`, `passive`, `start`, a unique item name or path, or a qualified path such as `src/shared/Config.luau:Upgrades[1].Price`.

## 11. Aggregate cohort metrics

Run `playermind init` once after upgrading to create `.playermind/imports/`. Save this synthetic example as `.playermind/imports/cohorts.csv`.

```csv
cohort,players,d1,d7,d30,sessions,session_seconds,J-onboarding,J-first-upgrade
2026-01-01,100,30,12,4,150,45000,90,45
2026-01-02,50,10,5,,75,22500,40,20
```

```sh
playermind metrics cohorts.csv
playermind metrics cohorts.csv --json
```

The same call in MCP is `playermind_metrics` with `{"file":"cohorts.csv"}`. Only a filename is accepted. Use aggregate counts, with one unique ISO date and a positive `players` count per cohort. Include one or more of the following groups.

- `d1`, `d7` and `d30` are counts of returning players. Leave an unavailable day empty. Zero means the day was measured and nobody returned. The example gives D1 of 40/150 (26.67%) and D30 of 4/100 (4%).
- Supply both `sessions` and `session_seconds` for a session-weighted mean. Use total duration in seconds. Here 67,500 seconds across 225 sessions gives 300 seconds per session.
- Use journey IDs as headings in funnel order. Each count must stay level or decrease within the row. Here 65 of 130 players who reached onboarding reached the first upgrade. An unavailable journey is flagged. These counts cannot establish why players left.

Use UTF-8 comma-separated scalars, integer counts and up to 5,000 daily cohorts in 1,000,000 bytes. Custom columns, individual records, notes and percentages are unsupported. The file stays in the imports folder until you remove it. Only aggregate summaries reach MCP. The CLI's JSON also contains the daily cohort rates.

## 12. XML exports and multiplier settings

Merge the desired fields into your existing `.playermind/config.json`. Preserve your exclusions and test commands.

```json
{
  "readXml": true,
  "maxFileBytes": 5000000,
  "multiplierMode": "auto"
}
```

Run `playermind analyze` again. XML reading defaults to off. `.rbxmx` and `.rbxlx` can supply buttons, prompts, remotes, spawn locations and named parts. The friction report shows counts and saved visibility. Inherited `Visible`, `Interactable` and `Enabled` flags can exclude controls from the entry points. Studio is needed to see runtime changes. Embedded scripts are counted only. Binary models and places remain unsupported. The per-file limit defaults to 1,000,000 bytes and can be raised to 20,000,000.

The default `auto` multiplier rule looks for explicit assignments in game code. With missing or conflicting evidence it assumes `highest` and explains why. Set `highest` for the strongest owned effect or `stack` to multiply them together. Run `playermind verify` after changing the setting. Offline replays share one scan. When approved project commands can run, each replay checks the files again.

## 13. Check a release candidate

```sh
playermind gate
playermind gate --severity medium --require-tests --require-live --json
```

`gate` analyses the current project and reads existing results without running test commands or publishing. The default blocks high and critical findings except hypotheses. Select `critical`, `high`, `medium` or `low` for the minimum severity. A partial analysis, missing Luau sources, invalid profiles or a current failed or blocked test also cause `HOLD`, regardless of severity.

- `--require-tests` requires configured commands and a current pass for each one.
- `--require-live` requires proposed journeys and a current observed Studio pass for at least one profile on every journey.
- Stale and what-if runs do not count. Model outputs alone cannot prove a test passed. A failed live attempt remains unresolved until a successful retest on the same journey and profile or a change that makes its evidence stale.
- Exit code `0` means `CLEAR` under the selected conditions. Exit code `3` means `HOLD`. Treat any other nonzero code as an error. Coverage is optional by default, so check the evidence table even on a clear result.

The default verdict also appears in the friction reports. For the stricter example in MCP, call `playermind_gate` with `{"severity":"medium","require_tests":true,"require_live":true}`.

## 14. Compare two cohort exports

Save two files in `.playermind/imports/` using the format in section 11. Use comparable populations and matching journey columns.

```sh
playermind metrics before.csv --compare after.csv --report
```

The comparison subtracts the first export from the second. Retention and funnel loss changes use percentage points. A drop in loss means a larger fraction reached that step. Mean session duration changes use seconds. Blank or ineligible rates stay unknown. Matching dates raise an overlap warning. Different funnel steps or ordering suppress the corresponding comparison. Wilson 95% intervals describe individual rates assuming independent players. They do not measure the significance of a difference or show what caused it.

With `--report`, the command prints a path to a standalone HTML file in `.playermind/reports/`. It includes aggregates only. The flag also works for one export. In MCP, call `playermind_metrics` with `{"file":"before.csv","compare":"after.csv","report":true}`.

## 15. Manage updates

`/playermind:start updates` and `playermind_update_status` show local state. For standalone installations, run `node dist/cli.js updates enable` once from the original trusted plugin folder. Launch checks start disabled. Use `updates disable` to pause them or `updates rollback` to go back and pause. See [automatic updates](INSTALLATION.md#automatic-updates) for Marketplace settings, the stable channel, offline mode and recovery.

## 16. Journey matrix

Use one scan for a first review across profiles. These commands assume that you have initialised the workspace.

```sh
playermind matrix
playermind matrix --journeys J-first-upgrade,J-shop --profiles first-time,casual --report
playermind matrix --profiles casual --json
playermind gate --require-all-profiles
```

By default, the matrix uses each proposed journey's recommended profiles. Explicit profile IDs replace those defaults for every selected journey. Choose existing IDs, with up to 128 distinct pairs. For MCP, call `playermind_matrix` with `{"journeys":["J-first-upgrade","J-shop"],"profiles":["first-time","casual"],"report":true}`. The short response displays up to 32 pairs. Use JSON or HTML for the full selection.

- **Estimate** uses source inspection (A) or model calculations (B). A supported estimate still needs a test. Missing information is unknown. Model purchase times depend on the assumed profile pace.
- **Tests and Studio** show current saved test status for that exact pair. Stale and what-if evidence is excluded. The matrix runs no project commands, starts no Studio session and creates no experiment or memory records. The optional HTML report includes reasons and a retest command.
- **Coverage** can be made stricter with `gate --require-all-profiles` or `playermind_gate` with `{"require_all_profiles":true}`. This requires a current observed Studio pass for every recommended pair. The less restrictive `--require-live` requires one passing profile per journey.

## 17. Smaller answers and paging

```sh
playermind analyze --brief
playermind query --kind remote --offset 0 --limit 10 --brief
playermind journeys --brief
```

MCP defaults to compact replies. Use `full: true` in `playermind_analyze`, `playermind_query`, `playermind_journeys` or `playermind_experiment` to expand them. Full experiment details include formulas and limitations. Live plans and command approvals retain their detailed instructions. CLI output stays detailed by default.

Query offsets start at zero. Limits range from 1 to 100. Follow the next offset shown in text, filtering by kind, name or project-relative file. Each page checks the current project, so restart from zero if files change. For an older launcher, see [automatic updates](INSTALLATION.md#automatic-updates).

## 18. Player senses

### One look at the running game

Start a playtest and run `/playermind:senses look`, or `playermind senses look` in a terminal. playermind takes one screenshot through Studio's MCP server and reads the interface and sound state from the Client. It changes nothing and doesn't save the screenshot.

| Result | How it is measured | Limits |
|---|---|---|
| A control takes no press | Studio is asked what lies on top at five points of each control. Roblox's top bar and the jump button count too | One moment. An open window over the HUD is reported as a window, not as an error |
| Text is hard to read | Contrast between the letters and the pixels around them | Compressed screenshots blur thin text. On 120 rendered texts the verdict was right for 119 as PNG and 112 as JPEG |
| Only colour tells two states apart | Colours recalculated for three types of colour blindness | Shapes, icons and text next to the colour are not recognised |
| What draws attention first | Colour, contrast, size and position against the other controls | An estimate, not eye tracking. Movement is not included |
| A sound can't be heard | Distance to the listener against the roll-off of the sound | Sound files are not analysed here |

Use `--expect BuyButton` to ask whether that control stands out. `playermind senses hud.png --client hud.json` does the same with saved files.

### Live checks

Run `/playermind:senses live` or `/playermind:experiment J-first-upgrade first-time --level C` in a test place. The Claude session needs a Studio MCP connection. playermind provides a plan, `look` and a read-only Client probe. For movement and input Claude uses the capabilities actually available in Studio.

1. Capture the game viewport and decide what control the player would try. Check occlusion, focus, contrast and whether the next action is discoverable.
2. Call `playermind_senses` with `{"look":true}`. If playermind can't reach Studio, request `{"probe":true}`. Run the returned code only in the Client datamodel during Play. Send its exact JSON object as `snapshot` and optionally another as `after`. The CLI equivalent `playermind senses probe` prints the code for manual use. Existing inventory and leaderstat probes still run on Server.
3. Trigger the action through normal player input. Look for actual UI feedback, sound activity and the expected state change. Repeat on each requested device size in Studio. Record the viewport and limitations of each run. A PNG resized on disk cannot test a layout.
4. Save brief direct observations under their actual Studio tool names. Label judgments as inferred. Stop the playtest. Make authorized changes outside the test and repeat the same action. Record missing evidence explicitly.

The Client reads PlayerGui ScreenGuis and samples Sound and AudioPlayer objects discovered in PlayerGui, SoundService and Workspace. Traversal caps are 1,200, 400 and 1,600 instances respectively. At most 192 controls and 64 audio sources are sampled. A limit, a failed sound read or a rotated UI subtree makes the review partial. Disabled screens, hidden ancestors and fully scrolled-away rows are skipped. The probe does not cover every surface, 3D obstruction, CoreGui or sound route.

### Interpreting signals

- UI flags include zero dimensions, clipping outside scroll regions, `TextFits=false`, nominal text size below 14, and controls smaller than 44 pixels on either axis. Overlap requires at least 20% of the smaller fully visible sibling target. Numeric IDs are positions in a single capture. Never identify an element across captures by ordinal alone.
- Contrast uses text and its own opaque background, with a threshold of 4.5 to 1 or 3 to 1 for nominal sizes of at least 24. Scaled text has unknown size. Gradients, transparency and rich text skip this calculation. Verify outlines, UI scale, canvas effects, hit testing and draw order with an actual screen and input.
- The probe collects five samples about 50 ms apart when sound sources exist. Sound volume includes up to eight parent sound groups. Review playing sources at zero gain, loading, sustained zero `PlaybackLoudness` or four or more sampled loops. Peak loudness is in engine units. AudioPlayer exposes playback and readiness here, with downstream routing unknown. A short effect may finish before the first sample. Verify audibility and cue identity independently.
- Comparisons show changes in counts. A different viewport or partial scan changes coverage. Fewer flags alone cannot establish that the same button was fixed.

### Import a capture

Place only approved test captures directly in `.playermind/imports/` after initialization. Use plain file names. CLI examples from the game directory follow.

```sh
playermind senses phone.json --compare desktop.json --report
playermind senses before.png --compare after.png --region 120,80,240,64
playermind senses cue.wav --compare fixed.wav --mode sonnet --report
playermind senses cue.wav --json
```

| File | What is measured | Limits |
|---|---|---|
| Client JSON | Version 1 or 2 object returned by the probe | 128 KB. Preserve the exact arrays |
| PNG | Luma span, dark and bright shares, changed pixel count and bounds | Static non-interlaced 8-bit RGB, RGBA or grayscale with optional alpha. Up to 9 MP, 8192 per edge, 24 MB |
| JPEG | Same as PNG | Baseline JPEG. Progressive files are refused. Compression adds small differences to comparisons |
| WAV | Loudness in LUFS, phone speaker loss, peak, RMS, stereo balance, full-scale samples, quiet periods and first active window | Integer PCM, 8/16/24/32 bit, mono/stereo, 8–192 kHz, up to 60 s and 24 MB |

PNG comparisons use a threshold of 16 on any RGB channel. Alpha is composited on black. Dark and bright cutoffs are 12 and 243 on an 8-bit luma scale. A `region` uses integer x,y,width,height from the top left, within both files. Bounds refer to the crop. Whole-frame comparisons skip pixel deltas for different dimensions. Keep the camera and timing fixed.

WAV activity uses approximately 20 ms RMS windows at −60 dBFS. The start of the first active window estimates cue delay only if recording starts with the action and has no competing audio. Digital silence has null dBFS. Full-scale samples suggest a clipping risk. Intentional panning can explain channel differences of 12 dB or more.

`playermind senses cue.wav --against music.wav --volume 0.5 --against-volume 0.3` tells whether the music covers the cue at those Roblox volumes. `--loop` compares the end of a track with its start and reports a click or a gap. Loudness follows ITU-R BS.1770 and matched ffmpeg to 0.1 LUFS on five test signals. The phone speaker is modelled as a loss of low frequencies, so listen on a real phone before changing a sound.

`--report` writes local HTML diagrams under `.playermind/reports/`. Source media is excluded. In Claude Code, `/playermind:senses before.png --compare after.png --image` opts into sharing PNG previews with Claude. The MCP equivalent is `{"file":"before.png","compare":"after.png","include_image":true}`. Omit the image option for measurements alone. File imports create no live verdicts.

Opus mode returns up to 12 priority flags per snapshot and previews up to 1280 pixels on the long edge. Sonnet returns up to 4 and 768 pixels. Each preview is reduced further if it exceeds 1 MB. Measurements use the original pixels or specified region. JSON and reports keep the same counts in both modes. Examples are capped at 24 per category, with up to 100 shown per report panel. Mode selects a response budget and never switches models.

## 19. Autopilot

After setup, ask Claude Code to review a Roblox change or invoke `/playermind:autopilot` explicitly. Natural-language skill selection depends on the client. The workflow checks the whole project first and then refreshes affected estimates. The default focus is `auto`. An explicit focus adds checks to those already required by edits.

```sh
playermind autopilot
playermind autopilot --focus shop --mode sonnet
playermind autopilot --focus all --json
```

| Focus | What it adds |
|---|---|
| `shop`, `economy` | Purchases, affordability, progression and relevant inventory or save paths |
| `ui`, `audio` | First view, reward or menu journeys, plus a Studio feedback follow-up |
| `saves`, `inventory` | Session continuity and ownership checks |
| `multiplayer`, `gameplay`, `remotes` | Related player journeys supported by the project |
| `live` | All supported pairs and a tool set for an authorized Studio session |
| `all` | All supported pairs and the full adaptive catalog |

Every review refreshes static checks and assesses current release evidence. Only affected estimates are repeated. The JSON result includes pairs, change counts, findings, follow-ups and the gate decision. `gate` remains the command to use for a blocking exit code. The optional `sonnet` budget limits top findings to two instead of five. Neither budget changes the active model.

### It looks at the game by itself

Ask for what you want, for example "make the shop easier to read". After the edit the Autopilot

1. waits until Studio has the new code and starts a short solo playtest,
2. takes a screenshot and judges it as one player, casual by default,
3. presses the button that opens the edited screen and looks again,
4. stops the playtest and compares with the last look.

Claude gets the same pictures, repairs what belongs to your request and looks again. STOPPED means that the player can't do what they came for. SLOWED means that something gets in the way. FINE means that nothing was measured as wrong at that moment.

| What you can say or set | Effect |
|---|---|
| "Look as a first-time player" | Another profile. Set a default with `"view": {"profile": "first-time"}` in `.playermind/config.json` |
| "They should notice the daily reward first" | Checks whether that control stands out |
| "That's not a bug, it opens after the intro" | The point stays hidden. `playermind feedback` lists what was learned |
| `"view": {"mode": "numbers"}` or `"off"` | Keeps pictures on your computer, or turns the look off |
| `playermind autopilot --look` | The same look from a terminal, if you want to be sure |

A published place needs your yes once. If Studio can't say whether the place is published, playermind treats it as published and asks each time. A game you started yourself is used as it is and never stopped. If it was running before the edit, playermind asks you to stop it instead of judging old code. Without Studio nobody can look, and Claude says so. Loading screens and intros longer than about 12 seconds hide the interface.

playermind reads in the code what each button does, also through your modules, so it knows which button opens the edited screen, even two presses away. It presses a button only when that code can be followed to the end and never calls the server. Everything else is left alone, also with a harmless name, for example when a UI framework hides the code. Claude then tells you which button it was. Start the game, open that screen yourself and ask again.

### Checks without Studio

**During an edit** the Claude Code hook checks supported project files after Edit, Write or MultiEdit. It runs only in an initialized project. It skips unrelated edits and sends a compact summary. The next explicit review may have zero new pairs because the hook already refreshed them. Edits through a shell, another editor or an unsupported client are picked up on the next review. To suppress the hook set `PLAYERMIND_AUTOPILOT=off`. The skill instructs Claude to verify a suspected cause and retry authorized fixes at most twice, stopping when no progress is made.

**Limits** include dynamic Luau dependencies, Studio-only assets and behavior outside the source model. Changes without a known area cause a broad refresh. Use `all` after a large refactor. Counts of findings that disappear reflect changes to static evidence. Review missing coverage and confirm important fixes with an actual test. Autopilot never executes project commands, even trusted ones, and never records its look as a passed playtest. Use the experiment workflow for a full journey.

## 20. Open Studio project

`/playermind:start studio` finds the open place that belongs to your project. It uses your selection first, then a Rojo place ID, identical scripts, the project name and the active window. If nothing points to a single place, it lists them and stops.

```sh
playermind studio                          # which place is open, and does it match the folder
playermind studio analyze                  # read its scripts into memory and analyse them
playermind studio --studio "My Game"       # choose a place by name, place ID or Studio ID
playermind friction --source studio        # run any command on the code in Studio
playermind experiment J-first-upgrade first-time --level C --device phone --players 2
playermind studio observe run-...          # record players, device, balances and screen checks
```

- **No export needed.** A folder without Luau scripts is analysed straight from Studio. Set `"source"` in `.playermind/config.json` to `"studio"` or `"folder"` to always use one of them. Source paths then start with `studio/` and name instances. Commands that compare Git revisions or worktrees still need files.
- **Same code check.** With scripts on disk, playermind compares each one to its copy in Studio and names the differences. A live run on different code ends as inconclusive, even if it was reported as a pass.
- **Device and players.** A phone, tablet, gamepad or multiplayer run passes only if an observation shows that setup. The gate lists these runs separately from solo desktop runs. Device simulation changes the screen and input, not the hardware.
- **With rocore.** During a live run `rocore_studio` with `measure` saves frame timing for that run. playermind adds it when the run is observed or finished. Slow frames show up as a finding with the journey where they happened. A p95 above twice the budget also holds the release gate.

The connection was tested against a simulated Studio and the official Luau runtime. It still needs a check in Roblox Studio itself. The [test scenarios](docs/STUDIO-TESTS-PL.md) (in Polish) cover solo, multiplayer and mobile.

## 21. Gameplay agents

`/playermind:play` lets an agent play your game in a Studio playtest and checks whether it reached a goal.

```sh
playermind play                                      # scenarios from your code and their status
playermind play run P-buy                            # show what the test would do
playermind play run P-buy --confirm CODE             # start it
playermind play run --goal goal.json --agent casual --repeat 3
playermind play run --session play-...               # the same test again, for example after a fix
playermind play compare                              # latest code version against the one before
playermind play report                               # the last session
```

- **Agents.** Beginner follows guide markers, Casual picks at random with a fixed seed, Competitive repeats what pays the most per second, Explorer uses everything once, Grinder repeats and waits, and the Exploit Tester sends malformed values to remotes. They are test strategies, not models of real players.
- **Goals.** `{"preset":"earn","stat":"Coins","amount":50}` is a complete goal. Presets are `reach`, `visit`, `earn`, `buy`, `item`, `explore`, `remotes` and `custom` with your own `conditions`. The [skill](skills/play/SKILL.md) lists every field.
- **Statuses.** PASS needs the goal to be reached in the running game without errors in its scripts. FAIL means that the test ran and the goal wasn't reached or an error was found. BLOCKED means that it couldn't run. NOT_VERIFIED means that the evidence isn't enough, for example because Studio ran other code than the folder.
- **Approval.** The first call only shows the place, the limits and the actions. Its code fits that test, place and version of the scripts. A session stops after 5 minutes or 40 actions unless you change the limits.
- **Test copy.** An agent can trigger anything a player can, including saves in a published place. Use a copy. The Exploit Tester refuses a published place unless you allow it.
- **Limits.** One player on desktop input. Agents see leaderstats, player attributes, Tools, positions, visible buttons and errors. They use Studio's path finding, so they don't time jumps, fight or ride moving parts. A FAIL with an unclear cause can be the agent's fault. Don't touch the Studio window during a run.

The agents were tested against a simulated game and the official Luau runtime. They still need a check in Roblox Studio itself, which is part 7 of the [test scenarios](docs/STUDIO-TESTS-PL.md).

## 22. Rehearsal without Studio

`/playermind:play rehearse` runs your game's own Luau code in a simulated Roblox and plays it. No Studio, no approval, a few seconds.

```sh
playermind rehearse                       # the Rojo project or saved place in this folder
playermind rehearse actions               # every button, prompt and pad with what it does
playermind rehearse changes               # what the edits of this session altered
playermind rehearse --place Game.rbxl     # another place file
playermind rehearse --full                # also what may only come from missing parts
playermind rehearse --fresh               # run again although nothing changed
```

- **What the player does.** Joins, presses buttons, types, uses prompts, tools and pads, buys products, waits two minutes, does it all again for up to twelve rounds, meets a second player, dies, leaves and comes back. Then the data stores fail for a while, changed remote messages arrive, and guests come and go. If time is left, it collects each reward several times in a row and plays once with a lot of money. At the end the server shuts down.
- **What it finds.** Script errors with their call chain, waits that never end, calls without an answer, saves that wipe or lose progress, purchases that pay twice or never, a save that can never work, remotes that give away money, purchases nobody pays for, rewards without a limit, rewards that pay again for the same thing, things of a player that stay after leaving, saves a closing server cuts off, names that are one letter off, and connections or loops that stay behind.
- **What every action does.** Each button, prompt and pad is used once and then tried again from known states: without money, with exactly its price, with one less, with a full bag, twice in a row, and until something stops it. What comes out is compared with the text on the button. A price, a duration or an amount that differs is reported, and so is a purchase that gives nothing, never ends or is gone at the next visit.
- **How sure it is.** `certain` means that nothing outside the project was involved. `likely` means that the script also uses something the project doesn't contain. `check first` rests on a stand-in for such a thing. It is hidden unless you use `--full` and never becomes a finding in the report.
- **What it reads.** A Rojo project, a saved `.rbxl`, `.rbxlx`, `.rbxm` or `.rbxmx`, or scripts read from the open Studio place. A place next to the project adds the map. In Studio use **File > Save to File**.
- **By itself.** The game is played once before the first edit of a session and again after every edit. Claude hears only what the edits brought in, and is asked once before it finishes when something serious is left. Reports and the release gate use the same run. Turn it off with `"rehearsal": "off"` in `.playermind/config.json`.
- **Limits.** Physics, animation, rendering and path finding are only roughly there. HTTP requests, teleports and other places don't exist. The run lists the lines that never ran. The command exits with 3 when a certain high or critical problem is left.

### Rules of your own game

No tool can know that your sword should cost 100. Tell Claude, for example "the sword always costs 100 coins" or "the potion lasts 30 seconds". Claude keeps it with `playermind_rules`, and every later run checks it. When an edit breaks a rule, Claude is told with the next edit or before it finishes.

```sh
playermind rules                          # the rules and whether the last run kept them
playermind rules keep "Sword: 100 coins"  # hold this action as it works now
playermind rules remove ID
```

A rule that no run could check is called unclear, never kept. The command exits with 3 when a rule is broken.

The game's code runs in the official Luau VM compiled to WebAssembly. It has a clock and its own memory, and no files, network or processes. See [Security](SECURITY.md).

## Profiles

```
playermind profiles                     # list
playermind profiles --add speedrunner.json
```

A profile JSON looks like this. Any field you leave out falls back to defaults, and using a built-in id overrides that built-in.

```json
{
  "id": "speedrunner",
  "name": "Speedrunner",
  "summary": "Optimises every second",
  "goals": ["Reach the last upgrade as fast as possible"],
  "params": { "actionsPerMinute": 120, "patienceSeconds": 600, "sessionMinutes": 30 }
}
```

## Excluding files

playermind honours `.gitignore`, plus `exclude` patterns in `.playermind/config.json` and a `.playermindignore` file (same syntax as `.gitignore`). Secret-looking files (`.env`, keys, credentials, cookies) are always skipped and never read.
