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

## 8. Security, economy, system map, update impact, swarm (0.5.0)

```
/playermind:security            # confirmed in code / possible / reproduced live, each with file:line, attacker needs, impact, fix
/playermind:economy             # payback per item, buying strategies per profile, sell-back loops, drop odds, Robux products
/playermind:map                 # remotes: who fires them, which handler, what it checks, what server state it reaches
/playermind:map --file src/server/Shop.server.luau     # one file: what it requires, what requires it, its remotes
/playermind:impact              # what your uncommitted changes touch (default base: HEAD)
/playermind:impact --base main  # against another revision
/playermind:swarm               # six player types read the same evidence, each with its own strategy
/playermind:hunt F-1a2b3c       # step-by-step investigation of one finding; stops for approval before sensitive fixes
```

What each one can and can't tell you:

- **Security** separates three things. *Confirmed in code* means the rule matched the code exactly (for example `InvokeClient` on the server). *Possible* means the pattern is there, but a check somewhere PlayerMind didn't follow could still stop it. *Reproduced live* only appears after a level C run recorded the exploit in Studio. Static analysis never reproduces anything by itself.
- **Economy** shows its formulas and assumptions next to every number (see [EXPERIMENTS.md](EXPERIMENTS.md#economy-intelligence-050)). Numbers come from your config, not from players.
- **Impact** compares two revisions without running anything: changed files, files that depend on them through `require` or shared remote names, security findings resolved or new, broken requires, and economy values that moved.
- **Swarm** agents don't play. Every line is tagged *code*, *calculated*, *hypothesis* or *live test needed*.
- **Hunt** only runs destructive tests in a throwaway test place, never in a published game or against real DataStores.

## 9. Player agents and scan history (0.6.0)

```
/playermind:agents              # six rule-based players go through your economy; each decision logged with its reason
/playermind:agents 40           # show up to 40 decisions per agent
/playermind:history             # list stored scans and what changed since the previous one
/playermind:history 1 -1        # oldest vs latest
/playermind:history clear       # delete the stored scans
```

- **Agents** follow fixed rules (the beginner always saves for the cheapest thing and gives up past 3x its patience; the competitive player buys the best income per coin; the explorer tries every shop section; the grinder buys what pays back fastest). They show where a rule leads with your numbers, not what real players do. When the economy was read with low or medium confidence, or the game isn't a simulator or tycoon, problems are withheld and the report says why.
- **History** stores a snapshot only when the result changes. "Came back" means a finding an earlier scan had, a later one didn't, and the latest has again: a fix that was undone.
- **Test status** in every run: PASS / FAIL only when your test commands or a live Studio run executed; BLOCKED when they couldn't; NOT_VERIFIED for a code reading or a calculation, with what it said.
- **`maxCallDepth`** in `.playermind/config.json` (default 6, up to 32): how many function calls deep a client value is followed. When a search stops at the limit, the analysis says so instead of treating the value as checked.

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
