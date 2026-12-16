# Usage

A typical session, run inside a Roblox project. Commands are slash commands in Claude Code; the same operations exist in the CLI (`playermind <command>`).

## 1. Set up

```
/playermind:init
```

This creates `.playermind/` with its own `.gitignore` (so nothing gets committed by accident) and builds the first index. No existing file is changed.

## 2. Understand the game

```
/playermind:analyze
```

You get the game type and confidence, mechanics grouped by kind with `file:line`, the economy model (starting balance, reward per action, cheapest items), broken `require()` targets, proposed journeys, the top findings, and an **Unknowns** list of things that couldn't be determined from files.

To ask about one system without re-reading source, Claude uses `playermind_query`, for example "which scripts touch the shop?".

## 3. Pick journeys

```
/playermind:journeys
```

Each journey says which profiles it suits and which levels it can run at here (A, B, C). Claude recommends a few and waits for you to choose.

## 4. Run experiments

```
/playermind:experiment J-first-upgrade first-time
/playermind:experiment J-progression progression
/playermind:experiment J-first-upgrade first-time --set "Upgrades[1].Price=30"
/playermind:experiment J-first-reward first-time --level C   # live, needs Studio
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
```

They run without a shell, inside the project, with a timeout, and with a minimal environment: API keys, tokens and other secrets from your shell aren't passed to them.

### Live runs (level C)

Claude follows a step list with Roblox's Studio MCP tools (start the playtest, move the character, click, read output). Only read-only Luau probes are run, for example reading leaderstats. Each observation is recorded with the tool that produced it. If no observation was recorded, the outcome is inconclusive.

## 5. See the friction map

```
/playermind:friction
```

This writes `.playermind/reports/friction-<time>.md` and `.html`, and `latest.html`. The HTML page works offline: findings are bricks on a baseplate. Brick length shows how far a finding was tested (1 stud: read the code, 2: numbers or tests, 3: Studio playtest), and dashed "ghost" bricks are hypotheses, not facts. You can filter by profile, by level, or hide hypotheses.

## 6. Try a change before making it

```
/playermind:compare --set "Upgrades[1].Price=30" --metric secondsToFirstItem --expect decrease
```

Compare your uncommitted edits with the last commit:

```
/playermind:compare --baseline HEAD --variant WORKTREE --metric actionsToFirstItem --expect decrease
```

Or compare a branch you keep in a separate worktree: `--variant dir:../my-game-variant`. That folder must be one of this repository's git worktrees. PlayerMind never checks out, creates or edits branches.

## 7. Fix and verify

Approve a fix, let Claude make it, then:

```
/playermind:verify
```

You'll see resolved findings, new findings, metrics before and after, and live runs that now need repeating in Studio.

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

PlayerMind honours `.gitignore`, plus `exclude` patterns in `.playermind/config.json` and a `.playermindignore` file (same syntax as `.gitignore`). Secret-looking files (`.env`, keys, credentials, cookies) are always skipped and never read.
