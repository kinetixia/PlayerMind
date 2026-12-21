<h1 align="center">PlayerMind</h1>

<p align="center">
  <strong>Find out where players might get stuck in your Roblox game.</strong><br>
  A Claude Code plugin and local CLI for playtesting, game balance and UI checks.
</p>

<p align="center">
  <a href="#install"><strong>Install</strong></a> &nbsp;·&nbsp;
  <a href="#example">Example</a> &nbsp;·&nbsp;
  <a href="#commands">Commands</a> &nbsp;·&nbsp;
  <a href="BENCHMARKS.md">Benchmarks</a> &nbsp;·&nbsp;
  <a href="CHANGELOG.md">Changelog</a> &nbsp;·&nbsp;
  <a href="docs/START-PL.md" lang="pl">Po polsku</a>
</p>

## Install

With **Node.js 20+** installed, open **Claude Code** in your Roblox project. If your scripts exist only in Roblox Studio, open the place and [turn on its MCP server](INSTALLATION.md#connect-roblox-studio). PlayerMind reads them from there.

```text
/plugin marketplace add kinetixia/PlayerMind
/plugin install playermind@playermind
```

Restart Claude Code and run **`/playermind:start`**. You'll get up to three findings with source locations and suggested fixes. Open `.playermind/reports/latest.html` for the full offline report.

[Local installation](INSTALLATION.md#from-a-local-folder) · [Studio setup](INSTALLATION.md#connect-roblox-studio) · [Automatic updates](INSTALLATION.md#automatic-updates)

## Example

**Can a new player afford the first upgrade in under two minutes?**

In the [sample simulator](test/fixtures/simulator), a player starts with zero coins and earns one per click. The first upgrade, [Double Click](test/fixtures/simulator/src/shared/Config.luau#L10), costs 50 coins. Try a lower price without editing the game.

```text
/playermind:compare --set "Upgrades[1].Price=30" --metric secondsToFirstItem --expect decrease
```

```text
First purchase  ·  First-time profile

50 coins   ███████████████   2m 30s
30 coins   █████████         1m 30s
```

**The model puts the first purchase one minute earlier.** The next playtest should check whether a new player finds the shop and understands what the upgrade does.

<details>
<summary><strong>Run this comparison locally without Claude</strong></summary>

From the PlayerMind directory, use a temporary copy of the sample in a POSIX shell. The CLI runs directly from the repository.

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

## Commands

| What you want to check | Start with |
| --- | --- |
| Which player journeys did my edit affect? | [`/playermind:autopilot`](USAGE.md#19-autopilot) |
| Which open place is this, and does it run my latest code? | [`/playermind:studio`](USAGE.md#20-open-studio-project) |
| Where does progression slow down for different players? | [`/playermind:matrix`](USAGE.md#16-journey-matrix) |
| Which wallet pays for an upgrade? | [`/playermind:economy`](docs/EVIDENCE.md#review-a-cost) |
| Can a player see the button and hear the reward cue? | [`/playermind:senses`](USAGE.md#18-player-senses) |
| Does the server decide how many coins to grant? | [`/playermind:security`](docs/EVIDENCE.md#read-authorization-evidence) |
| Can an agent finish my tutorial, buy the first item or break a remote? | [`/playermind:play`](USAGE.md#21-gameplay-agents) |
| What still needs testing before release? | [`/playermind:gate`](docs/EVIDENCE.md#release-decisions) |

<details>
<summary><strong>Browse all commands</strong></summary>

Use these names after `/playermind:` in Claude Code.

| Task | Commands |
| --- | --- |
| Set up a project or check the installation | `start` · `init` · `status` · `studio` · `doctor` · `updates` |
| Trace mechanics, remotes and dependencies | `analyze` · `map` · `impact` · `history` |
| Plan journeys, run tests and inspect feedback | `journeys` · `experiment` · `play` · `matrix` · `senses` · `friction` |
| Compare prices, player profiles and cohort exports | `economy` · `compare` · `forecast` · `agents` · `swarm` · `metrics` |
| Investigate risks and verify changes | `autopilot` · `security` · `hunt` · `verify` · `gate` |

[Full walkthrough](USAGE.md) · [Profiles and formulas](EXPERIMENTS.md) · [Luau coverage](docs/LUAU_SUPPORT.md)

</details>

## Reading a result

- **Source** findings point to files and lines. Follow the evidence to see which paths PlayerMind could trace.
- **Model** estimates use your configuration and an editable player profile. They cannot predict retention or how real people will behave.
- **Playtest** results require a recorded run. For live checks, connect Roblox Studio through MCP and let Claude or a [gameplay agent](USAGE.md#21-gameplay-agents) drive the test in a separate test place.

> [!TIP]
> You don't need commands. Ask Claude to improve your shop. After the edit the [Autopilot](USAGE.md#19-autopilot) starts the game, looks at the screen as a casual player and checks the repair.
>
> After changing a price, run `/playermind:senses live` in Studio, or `/playermind:senses look` for one quick check. Check that the player can reach the buy button, see the balance change and recognize a successful purchase.

## Together with RoCore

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
  <strong>PlayerMind</strong> &nbsp;·&nbsp; Player journeys &nbsp;&nbsp; / &nbsp;&nbsp;
  <a href="https://github.com/kinetixia/RoCore">RoCore</a> &nbsp;·&nbsp; Game performance<br>
  <sub>Roblox tools by <a href="https://github.com/kinetixia">Kinetixia</a> &nbsp;·&nbsp; <a href="LICENSE">MIT license</a></sub>
</p>
