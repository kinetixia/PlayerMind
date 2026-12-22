<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/banner-still.webp">
    <img src="docs/images/banner.webp" width="100%" alt="PlayerMind spelled in white bricks on a pink plate. A small player hops across the letters, gets stuck inside the L, and gets out once a green step appears">
  </picture>
</p>

<h1 align="center">Find out where players get stuck in your Roblox game</h1>

The player in the picture can't get out of the L until someone adds a step. PlayerMind is a Claude Code plugin that looks for places like that in your game: a price nobody can reach, a button nobody sees, a tutorial that goes quiet. It shows you the file and line, suggests a fix and checks whether the fix worked.

<p align="center">
  <a href="#install"><strong>Install</strong></a> &nbsp;&nbsp;
  <a href="#example">Example</a> &nbsp;&nbsp;
  <a href="#commands">Commands</a> &nbsp;&nbsp;
  <a href="BENCHMARKS.md">Benchmarks</a> &nbsp;&nbsp;
  <a href="CHANGELOG.md">Changelog</a> &nbsp;&nbsp;
  <a href="docs/START-PL.md" lang="pl">Po polsku</a>
</p>

## Install

You need **Node.js 20+** and **Claude Code**. Open your Roblox project in Claude Code and run these two commands, one at a time.

```text
/plugin marketplace add kinetixia/PlayerMind
/plugin install playermind@playermind
```

Restart Claude Code and run **`/playermind:start`**. It shows up to three problems, each with a place in the code and a fix. The full report is saved to `.playermind/reports/latest.html` and works offline.

Scripts only in Roblox Studio? Open the place and [turn on its MCP server](INSTALLATION.md#connect-roblox-studio). PlayerMind reads them from there.

[Local installation](INSTALLATION.md#from-a-local-folder) · [Automatic updates](INSTALLATION.md#automatic-updates)

## What you get

This is one finding from a real report, made from a [small test game with bugs left in on purpose](test/fixtures/broken/src/server/Main.server.luau#L23).

<p>
<picture>
  <source media="(max-width: 600px)" srcset="docs/images/finding-phone.webp">
  <img src="docs/images/finding.webp" width="100%" alt="A finding from the report: developer products are sold but never granted, in Main.server.luau line 23. Players could pay without receiving the item. Below it are the fix, how to retest it and what the check cannot see">
</picture>
</p>

## Example

**Can a new player afford the first upgrade in under two minutes?**

In the [sample simulator](test/fixtures/simulator), a player starts with zero coins and earns one per click. The first upgrade, [Double Click](test/fixtures/simulator/src/shared/Config.luau#L10), costs 50 coins. You can try another price without touching the game. Just ask Claude.

> What if Double Click cost 30 coins? Compare the time to the first purchase.

<p>
<picture>
  <source media="(max-width: 600px)" srcset="docs/images/first-upgrade-phone.svg">
  <img src="docs/images/first-upgrade.svg" width="100%" alt="Time to the first purchase for a first-time player: 2 minutes 30 seconds at 50 coins, 1 minute 30 seconds at 30 coins">
</picture>
</p>

**The model puts the first purchase one minute earlier.** The next playtest should check whether a new player finds the shop and understands what the upgrade does.

<details>
<summary><strong>Run this comparison yourself</strong></summary>

As a command in Claude Code:

```text
/playermind:experiment compare --set "Upgrades[1].Price=30" --metric secondsToFirstItem --expect decrease
```

Or without Claude. From the PlayerMind directory, use a temporary copy of the sample in a POSIX shell. The CLI runs directly from the repository.

```sh
game=$(mktemp -d)
cp -R test/fixtures/simulator/. "$game/"
node dist/cli.js init --root "$game"
node dist/cli.js compare --root "$game" --set 'Upgrades[1].Price=30' \
  --metric secondsToFirstItem --expect decrease
```

| Profile | 50 coins | 30 coins |
| --- | ---: | ---: |
| First-time | 150 s | 90 s |
| Casual | 120 s | 72 s |
| Progression | 66.67 s | 40 s |

See [how the model handles timing](docs/EVIDENCE.md#first-purchase-timing) or [compare a range of player speeds](USAGE.md#10-session-forecast).

</details>

## It works by itself

You don't need a command. Ask Claude for what you want, for example "make the shop easier to read". After an edit the [Autopilot](USAGE.md#19-autopilot) checks the code, starts the game, looks at the screen as a casual player and checks the repair with its own screenshot.

## Commands

You only need these when you want to be sure.

| What you want to check | Command |
| --- | --- |
| What are my three biggest problems? | [`/playermind:start`](USAGE.md#1-set-up) |
| Did my fix work? Can I release? | [`/playermind:verify`](USAGE.md#7-fix-and-verify) |
| Which prices are off? | [`/playermind:economy`](docs/EVIDENCE.md#review-a-cost) |
| Can a client cheat? | [`/playermind:security`](docs/EVIDENCE.md#read-authorization-evidence) |
| Can a new player finish the tutorial? | [`/playermind:experiment`](USAGE.md#4-run-experiments) |
| Can an agent finish it in Studio? | [`/playermind:play`](USAGE.md#21-gameplay-agents) |
| Is the button easy to see and hear? | [`/playermind:senses`](USAGE.md#18-player-senses) |

<details>
<summary><strong>More detailed topics</strong></summary>

Add a word after the command, or just ask about it.

| Command | Topics |
| --- | --- |
| `/playermind:start` | `friction` · `analyze` · `map` · `studio` · `status` · `updates` · `doctor` |
| `/playermind:verify` | `impact` · `history` · `gate` |
| `/playermind:economy` | `forecast` · `agents` · `metrics` |
| `/playermind:experiment` | `journeys` · `compare` · `matrix` · `swarm` |
| `/playermind:security` | `hunt` |

[Full walkthrough](USAGE.md) · [Profiles and formulas](EXPERIMENTS.md) · [Luau coverage](docs/LUAU_SUPPORT.md)

</details>

## Reading a result

- **Source** findings point to files and lines. Follow the evidence to see which paths PlayerMind could trace.
- **Model** estimates use your configuration and an editable player profile. They cannot predict retention or how real people will behave.
- **Playtest** results require a recorded run. For live checks, connect Roblox Studio through MCP and let Claude or a [gameplay agent](USAGE.md#21-gameplay-agents) drive the test in a separate test place. So far this connection has only been tested against a simulated Studio.

## Together with RoCore

<p><img src="docs/images/together.webp" width="100%" alt="A blocky player walks from a pink plate with the letters PM to a yellow plate with the letters RO, where one frame bar is much taller than the rest"></p>

[RoCore](https://github.com/kinetixia/RoCore) checks how fast the game runs. With both plugins installed, a live run measures frame timing while Claude plays the journey, and both results land in one record. A slow shop then shows up as a slow shop, next to the step where the player opened it. Each plugin also works alone.

## Documentation

[Usage guide](USAGE.md) · [Evidence and limits](docs/EVIDENCE.md) · [MCP settings](INSTALLATION.md#smaller-mcp-catalog) · [Architecture](ARCHITECTURE.md) · [Privacy](PRIVACY.md) · [Security](SECURITY.md)

<details>
<summary>Development and project background</summary>

The repository includes the compiled plugin. To develop locally, run the following from the repository root.

```sh
npm ci
npm test
npm run bench
npm run bench:autopilot
```

[Product scope](PRODUCT_SCOPE.md) · [Design comparisons](COMPETITIVE_ANALYSIS.md) · [Earlier audit](AUDIT.md) · [Measurements and reproduction](BENCHMARKS.md)

</details>

---

<p align="center">
  <sub>Made by <a href="https://github.com/kinetixia">Kinetixia</a> for people who build on Roblox. <a href="LICENSE">MIT license</a>. Not affiliated with Roblox Corporation.</sub>
</p>
