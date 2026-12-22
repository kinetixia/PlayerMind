# Installation

## Requirements

| Need | For | Notes |
|---|---|---|
| Claude Code | slash commands | CLI, desktop app or IDE extension |
| Node.js 20 or newer | everything | playermind's MCP server is plain Node with no runtime dependencies |
| A Roblox project with scripts on disk | analysis | Rojo projects work best. Studio-only places can be [read straight from Studio](#connect-roblox-studio) |
| Git | `/playermind:experiment compare` against revisions | optional |
| Roblox Studio on Windows or macOS, with its MCP server turned on | live (level C) experiments only | optional |

playermind needs no API keys, accounts or secrets.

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

The repository is public, so no GitHub sign-in is needed to install it.

### From a local folder

```
git clone https://github.com/kinetixia/playermind.git
claude --plugin-dir ./playermind
```

Or add the folder as a marketplace: `/plugin marketplace add ./playermind`, then `/plugin install playermind@playermind`.

### Check it loaded

- `/plugin` lists **Roblox playermind**.
- `/mcp` lists the `playermind` server as connected.
- `/playermind:start doctor` runs a setup check.

## Smaller MCP catalog

The default server exposes all 31 tools. Set `PLAYERMIND_TOOLS=core` in the environment of the process that starts the MCP server to expose seven tools. Restart the server after changing the setting. For example, from a game directory with `PLUGIN` pointing to the plugin folder, use this POSIX shell command.

```sh
PLAYERMIND_TOOLS=core node "$PLUGIN/dist/mcp/server.js"
```

Core mode includes `init`, `analyze`, `query`, `journeys`, `matrix`, `gate` and `status`. The optional `PLAYERMIND_TOOLS=studio` catalog includes those seven plus `profiles`, `doctor`, `experiment`, `memory`, `record_observation`, `finish_run`, `senses`, `friction` and `studio`. Both limited catalogs reject calls outside their list. Unset the variable and restart for all tools, including command approvals. Claude Code may still show skills requiring other tools. The CLI always exposes the full command set.

`PLAYERMIND_MODEL=sonnet` selects the compact Senses budget when a request omits `mode`. The default is `opus`. These settings control output only. Choose the active model in Claude Code. Live playermind Senses checks rely on the connected Studio integration for game viewport captures and Client Luau. If either is missing, Claude can still inspect the data that is available. See [Player senses](USAGE.md#18-player-senses).

### Adaptive selection

Set `PLAYERMIND_TOOLS=auto` on the MCP server to start with `init`, `status` and `autopilot`. After each Autopilot review the server adds or removes tools and emits `notifications/tools/list_changed` when the set changes. This requires a client that refreshes its tool list. Use `focus: "live"` before Studio and `focus: "all"` to expose all tools. For clients without list refresh, keep the default full catalog. Check selection and the edit hook work independently of catalog mode. Core and Studio catalogs omit the Autopilot tool.

Update the plugin with `/plugin` to get the hooks in `hooks/hooks.json`. They check edits and remind Claude to look at a changed interface. The managed runtime updater doesn't deliver that file, so load the original plugin folder with `--plugin-dir` to keep them. They run the newest verified version from there. Skills carry no hooks of their own, because hosted Claude Code sessions refuse to start a skill that does. On a standalone managed upgrade, check which plugin directory Claude loads with `node dist/cli.js updates path`. Restart Claude Code with the updated plugin directory for new skills. The hooks need Node on PATH and Claude's project and plugin root variables. Set `PLAYERMIND_AUTOPILOT=off` to disable all hooks. Explicit reviews remain available.

## Automatic updates

### Claude Code Marketplace

Claude Code turns auto-update off for marketplaces that Anthropic doesn't run, so switch it on once:

1. Type `/plugin` and open **Marketplaces**.
2. Choose **playermind**, then **Enable auto-update**.

From then on Claude Code fetches new versions when it starts. They work after a restart or `/reload-plugins`. A plugin can't flip this switch for you. This keeps the plugin cache, slash commands and engine together. The Marketplace owns its own schedule. playermind never edits Claude settings or a Marketplace checkout.

### Standalone Node CLI and MCP

Use the original trusted installation as your launcher. The updater is available starting with 0.8.0. Older versions require one manual upgrade. Run these commands **from the plugin folder**.

```sh
node dist/cli.js updates enable
node dist/cli.js updates status
```

Enabling is local. On the next project command the CLI checks for a newer stable release and uses a successful installation immediately. The MCP server checks in the background. Restart the server to load a downloaded version. Checks happen on launch, with a 24-hour cooldown after success or failure. No daemon or scheduled job runs while the program is closed. Automatic checks start disabled.

| Command after `node dist/cli.js` | Effect |
|---|---|
| `updates status` | Read local state, selected version, bundled version and previous check result |
| `updates check` | Contact the stable channel immediately without installing |
| `updates apply` | Check and install a newer stable version now, leaving automatic checks on their current setting |
| `updates disable` | Pause checks and keep the selected runtime |
| `updates rollback` | Return to the previous verified version or the original installation and pause checks |
| `updates path` | Perform a due automatic check and print the verified plugin folder for local loading |

Keep the original CLI or server as your launcher. The 0.8.0 CLI parses switches before it selects an updated engine. With that launcher, write new boolean switches as `--brief=true` or `--require-all-profiles=true`. For help on the selected runtime in a POSIX shell, run `node "$(node dist/cli.js updates path)/dist/cli.js" --help` from the original directory. For a full local plugin including updated skills, resolve the folder on every launch. In a POSIX shell, run this from your game directory after setting `PLUGIN` to the absolute path of the original playermind folder.

```sh
claude --plugin-dir "$(node "$PLUGIN/dist/cli.js" updates path)"
```

A folder loaded this way has the newest skills but no edit hooks. With the original folder it is the other way round.

In PowerShell use `claude --plugin-dir (node "$PLUGIN/dist/cli.js" updates path)`. If you use a fixed `--plugin-dir` instead, that folder still supplies the skill text. The standalone engine can update independently. Use `/playermind:start updates` to see which version is running.

Set `PLAYERMIND_OFFLINE=1` to prevent all standalone update requests, including manual checks, while keeping the verified runtime. A failed transfer leaves the prior version selected. If validation of a stored copy fails, the launcher tries the previous copy then the original. If the current stable copy was damaged, `updates apply` can reinstall it. A successful repair moves the damaged copy into a `.damaged-` directory for inspection. You can remove these backups after checking them. If local state itself is damaged, close playermind, move the affected directory under `~/.playermind-updates/` aside and restart the original installation.

### Release channel and trust

The client only reads the official `kinetixia/playermind` repository on `raw.githubusercontent.com` over HTTPS. The manifest `updates/runtime.json` is generated locally by `npm run build`. It covers the compiled runtime, skills, plugin manifests, package metadata and licence. The compatibility index `updates/stable.json` lets launchers through 0.11.0 reuse the icon already present in those installations. If that local file was removed or altered, install a fresh copy from `main`. Current installations use no bundled images. The client verifies SHA-256 digests, sizes, required paths, static imports and version consistency before activating a staged copy. No package manager, Git operation or install script is run on the client.

This design trusts the official repository and the HTTPS connection. Checksums cannot protect against an attacker who controls both the manifest and the code. There is no separate publisher signature. Keep the channel disabled in environments requiring independent signatures. See [privacy](PRIVACY.md#optional-update-checks).

<a id="connect-roblox-studio-optional-for-live-runs"></a>

## Connect Roblox Studio

playermind uses Roblox's official Studio MCP server. You need it for places without exported scripts and for live runs.

1. Install Roblox Studio and open your place.
2. In Studio, open **Assistant**, then **... > Settings > MCP Servers** (**Manage MCP Servers** in older versions), and turn on **Enable Studio as MCP server**.
3. Run `/playermind:start studio`. It names the open place and why it was chosen. This is enough to analyse a game from Studio.
4. For live runs connect the server to Claude Code too. The easiest route is Roblox's own Claude Code plugin: run `/plugin`, search for **Roblox Studio** and install it.
5. Ask Claude to "list my open Roblox Studio windows". If it names your place, live runs will work.

playermind opens its own read-only connection only while a tool needs it. It starts Roblox's launcher from its standard location and runs fixed scripts that ship with the plugin. Set `PLAYERMIND_STUDIO=off` to turn this connection off.

Studio's MCP server runs on your own computer, so none of this works from Claude on the web. Roblox Studio needs Windows or macOS.

## Use without the plugin

The engine is also a CLI:

```
node /path/to/playermind/dist/cli.js --help
node /path/to/playermind/dist/cli.js init --root /path/to/your/game
```

To use the MCP server in another MCP client, see `.mcp.json.example`.

## Uninstall

`/plugin uninstall playermind`. Project data lives in each project’s `.playermind/` folder. Standalone versions live under `~/.playermind-updates/`. Test command approvals are stored separately. See [storage and removal](PRIVACY.md#what-playermind-stores).

## Pin and verify a local build

Choose a trusted full commit ID and use `git checkout --detach <commit>` in a clean clone. Keep the checkout outside the game directory. Leave automatic updates disabled and launch Claude Code with `--plugin-dir` pointing at this checkout. For offline use set `PLAYERMIND_OFFLINE=1`. To roll back, relaunch from the previous pinned checkout.

For maintainers with the locked development dependencies installed, run `npm run verify:release` **before** any build. It compiles into a fresh temporary directory, compares the full file list and every byte with `dist/`, then checks the manifest, plugin, marketplace and runtime versions. Follow with `npm run typecheck` and `npm test`. These checks are local. File hashes detect drift relative to the selected manifest. They cannot establish who published the manifest.
