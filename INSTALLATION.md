# Installation

## Requirements

| Need | For | Notes |
|---|---|---|
| Claude Code | everything | CLI, desktop app or IDE extension |
| Node.js 20 or newer | everything | PlayerMind's MCP server is plain Node with no runtime dependencies |
| A Roblox project with scripts on disk | analysis | Rojo projects work best. Studio-only places need their scripts exported (for example with Rojo) |
| Git | `/playermind:compare` against revisions | optional |
| Roblox Studio on Windows or macOS, with its MCP server turned on | live (level C) experiments only | optional |

PlayerMind needs no API keys, accounts or secrets.

## Install the plugin

### From the GitHub repository

```
/plugin marketplace add kinetixia/playermind
/plugin install playermind@playermind
```

On Claude Code 2.1.275 or later this also works in one step:

```
/plugin install playermind --marketplace kinetixia/playermind
```

The repository is private. Claude Code clones it with your normal git credentials, so the GitHub account on that machine needs read access.

### From a local folder

```
git clone https://github.com/kinetixia/playermind.git
claude --plugin-dir ./playermind
```

Or add the folder as a marketplace: `/plugin marketplace add ./playermind`, then `/plugin install playermind@playermind`.

### Check it loaded

- `/plugin` lists **Roblox PlayerMind**.
- `/mcp` lists the `playermind` server as connected.
- `/playermind:doctor` runs a setup check.

## Connect Roblox Studio (optional, for live runs)

PlayerMind doesn't ship its own Studio bridge. It uses Roblox's official Studio MCP server:

1. Install Roblox Studio and open your place.
2. In Studio, open **Assistant**, then **... > Settings > MCP Servers** (**Manage MCP Servers** in older versions), and turn on **Enable Studio as MCP server**.
3. Connect it to Claude Code. The easiest route is Roblox's own Claude Code plugin: run `/plugin`, search for **Roblox Studio** and install it.
4. Ask Claude to "list my open Roblox Studio windows". If it names your place, live runs will work.

Studio's MCP server runs on your own computer, so live runs don't work from Claude on the web.

## Use without the plugin

The engine is also a CLI:

```
node /path/to/playermind/dist/cli.js --help
node /path/to/playermind/dist/cli.js init --root /path/to/your/game
```

To use the MCP server in another MCP client, see `.mcp.json.example`.

## Uninstall

`/plugin uninstall playermind`. PlayerMind's data lives only in each project's `.playermind/` folder. Delete that folder to remove it.
