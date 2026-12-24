<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/banner-still.webp">
    <img src="docs/images/banner.webp" width="100%" alt="playermind spelled in white bricks on a pink plate. A small player hops across the letters, gets stuck inside the L, and gets out once a green step appears">
  </picture>
</p>

<h1 align="center">Find out where players get stuck in your Roblox game</h1>

The player in the picture can't get out of the L until someone adds a step. playermind is a Claude Code plugin that looks for places like that in your game: a price nobody can reach, a button nobody sees, a tutorial that goes quiet. It shows you the file and line, suggests a fix and checks whether the fix worked.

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
/plugin marketplace add kinetixia/playermind
```

```text
/plugin install playermind@playermind
```

Restart Claude Code and run **`/playermind:start`**. It shows up to three problems, each with a place in the code and a fix. The full report is saved to `.playermind/reports/latest.html` and works offline.

Scripts only in Roblox Studio? Turn on Studio's MCP server and playermind reads them straight from the open place.

[Studio setup](INSTALLATION.md#connect-roblox-studio) · [Local installation](INSTALLATION.md#from-a-local-folder) · [Automatic updates](INSTALLATION.md#automatic-updates)

## What you get

playermind found this in a small test game, just by reading its code.

<p>
<picture>
  <source media="(max-width: 600px)" srcset="docs/images/finding-phone.svg">
  <img src="docs/images/finding.svg" width="100%" alt="Players can pay and get nothing, Main.server.luau line 23. Problem: the game sells a product but never hands it out. Who: collectors and players chasing progress, in the shop. Fix: give the item on the server and save before confirming. Retest: buy it in Studio, test purchases are free">
</picture>
</p>

## Example

**Can a new player afford the first upgrade in under two minutes?**

In the sample game a player starts with zero coins and earns one per click. The first upgrade, Double Click, costs 50 coins. You can try another price without touching the game. Just ask Claude.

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

Or without Claude. From the playermind directory, use a temporary copy of the sample in a POSIX shell. The CLI runs directly from the repository.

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

[How the model handles timing](docs/EVIDENCE.md#first-purchase-timing) · [Compare player speeds](USAGE.md#10-session-forecast)

</details>

## It works by itself

You don't need a command. Ask Claude for what you want, for example "make the shop easier to read". Around every edit playermind runs your game's code in a simulated Roblox, with a player who presses what is in reach, dies, leaves and cheats, and tells Claude what the edit broke. The run goes on in the background, so an edit waits two or three seconds at most. The result comes with a later edit, or before Claude finishes. After an interface edit the Autopilot starts the game in Studio, looks at the screen as a casual player and checks the repair with its own screenshot.

## Commands

You only need these when you want to be sure.

| Command | What it checks |
| --- | --- |
| `/playermind:start` | Your biggest problems |
| `/playermind:verify` | Did the fix work |
| `/playermind:economy` | Prices that are off |
| `/playermind:security` | Can a client cheat |
| `/playermind:experiment` | Can a new player finish |
| `/playermind:play rehearse` | What breaks and what every button does, without Studio |
| `/playermind:play` | An agent plays in Studio |
| `/playermind:senses` | Easy to see and hear |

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

- **Source** findings point to files and lines. Follow the evidence to see which paths playermind could trace.
- **Model** estimates use your configuration and an editable player profile. They cannot predict retention or how real people will behave.
- **Simulated run** results come from your own code, which really ran, in a simulated Roblox. Physics, animation and rendering are only roughly there, so a clean run is no proof for the real game.
- **Playtest** results require a recorded run. For live checks, connect Roblox Studio through MCP and let Claude or a gameplay agent drive the test in a separate test place. So far this connection has only been tested against a simulated Studio.

## Together with rocore

<p>
<a href="https://github.com/kinetixia/rocore">
<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/together-still.webp">
  <img src="docs/images/together.webp" width="100%" alt="A blocky player walks from the pink playermind plate, hops over the seam and stops at the frame bars on the yellow rocore plate, where one bar is much taller than the rest">
</picture>
</a>
</p>

rocore checks how fast the game runs. With both plugins installed, a live run measures frame timing while Claude plays the journey, and both results land in one record. Without Studio they share one simulated run after each edit: playermind says what broke, rocore says what got heavier. A slow shop then shows up as a slow shop, next to the step where the player opened it. Each plugin also works alone.

Both also get along with the other Kinetixia plugins. A change taken back with [oops](https://github.com/kinetixia/oops) is checked like an edit, and big maps saved as `.rbxmx` are read as part of the game. In a three.js, Godot, Unity or Unreal project both step aside: they check nothing, write nothing and offer one tool instead of all of them, so [cobblecat](https://github.com/kinetixia/cobblecat), [kimpact](https://github.com/kinetixia/kimpact), [ruckus](https://github.com/kinetixia/ruckus) and [ferret](https://github.com/kinetixia/ferret) work there undisturbed.

**[Open rocore](https://github.com/kinetixia/rocore)**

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
  <sub>Made by Kinetixia for people who build on Roblox. MIT license. Not affiliated with Roblox Corporation.</sub>
</p>
