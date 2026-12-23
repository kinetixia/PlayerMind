# Privacy policy

_Applies to version 0.25.0_

playermind is local software. This policy explains what it touches and where data goes.

## Short version

- Project analysis runs locally. The engine has no telemetry, crash reporting or accounts. Standalone update checks are optional. Commands you explicitly approve run with your own permissions and can access the network.
- Reports and analysis data stay in your project's `.playermind/` folder, which is git-ignored by default. Command approvals and managed updates use separate locations.
- Like any Claude Code tool, what playermind returns to Claude becomes part of your Claude conversation. That's covered by your agreement with Anthropic, not by this policy.

## What playermind reads

- Files in the project folder you run it in: Luau scripts, Rojo project files, a few tool configs (`wally.toml`, `selene.toml` and similar), and docs.
- It skips anything ignored by `.gitignore`, anything matched by your `exclude` patterns or `.playermindignore`, third-party package folders, and symlinks. The rehearsal also reads saved places (`.rbxl`, `.rbxlx`, `.rbxm`, `.rbxmx`) in the project folder or one folder down.
- With `readXml` enabled, it reads local `.rbxlx` and `.rbxmx` exports. Relevant instance names, paths, line numbers and counts can enter the index or a report. Embedded script text is skipped. Use non-sensitive instance names.
- It never reads files that look like secrets: `.env*`, `*.pem`, `*.key`, `*.p12`, `*.pfx`, SSH keys, `*credential*`, `*secret*.json`, `.npmrc`, `.netrc`, `.git-credentials`, cookies and similar. These are listed as "excluded" by name only.
- For comparisons against git revisions it reads blobs through `git`. It never checks out, commits, or changes your repository.

## What playermind stores

Inside `.playermind/` in your project: the index, incremental cache, findings, scan history, the rules you keep for your game, experiment runs, comparisons, memory facts and reports. It stores file paths, line numbers, content hashes and extracted facts (such as "Price = 50 at Config.luau:10"). It doesn't store copies of your scripts. `rehearsal.json` holds the result of the last simulated run: error messages, instance paths, script paths with line numbers, counts and saved test values. `watch-<session>.json` holds hashes of its problems, one file for each Claude session. The session is stored as a hash, and files older than a week are removed at the start of a new one. Both come from invented players, and nothing leaves your computer. Output from your own test commands is kept as a short tail, after credential-looking values have been redacted.

When you approve your own test commands, playermind saves the project's folder path and a short hash of those commands in `trusted-tests.json` in your user config folder (`~/.config/playermind/` on macOS and Linux, `%APPDATA%\playermind\` on Windows). It contains nothing else.

Use `playermind trust-tests --revoke` to remove the current project's approval. To erase local project data, also remove its `.playermind/` folder. Save any original imports or custom profiles you wish to keep first.

The matrix uses the same local analysis and history as a scan. It creates no experiment or memory records. The optional report stores profile IDs, model outcomes, brief evidence and test statuses under `.playermind/reports/`. Review a report before sharing. Live observation text is excluded from that table.

## Autopilot

The local hooks receive the Claude Code event on standard input. For edits made with Studio's own tool, the hook only checks whether the text mentions interface classes. It uses the event type, tool name and file path to decide whether to scan the initialized project. It does not persist the event or copy edit text into its reply. The hook returns fixed labels and counts to the conversation. Explicit reviews can also return finding titles, source locations and suggested fixes.

The normal scan retains its usual index and history. The extra `.playermind/autopilot.json` stores engine version, checksums, journey/profile keys and pending area labels. It contains no scripts or captures. Delete it to start a new baseline. Adaptive tool choices stay in the current MCP process. There is no daemon. After an edit the rehearsal can go on in a process of its own for up to about a minute, and it ends by itself. That process gets the scripts through its input, not through a file. `.playermind/background/` holds a checksum of the code being run, the process number, the paths of edited files that wait for a result, and the short text about it.

## Optional update checks

Standalone automatic checks start disabled. Enabling them authorises a request when you launch the CLI or MCP server, normally at most once every 24 hours. Manual `updates check` and `updates apply` requests are immediate. The updater reads the public release manifest and any needed release files from `raw.githubusercontent.com` over HTTPS. The host can see the IP address, request time and requested paths. The updater sends no game files, project paths, analytics, credentials or installation identifiers. `updates status` reads only local state.

An installation-specific directory under `~/.playermind-updates/` contains update state, including the last check time and result, and downloaded plugin versions. Close the program before removing this directory to clear all managed installations. The original copies remain intact. `updates disable` pauses automatic checks and `PLAYERMIND_OFFLINE=1` blocks even manual requests. Claude Code Marketplace updates and services used by approved commands are controlled separately. See [installation](INSTALLATION.md#automatic-updates).

## What goes to Claude

When Claude calls a playermind tool, the tool's text result (summaries, `file:line` pointers, findings) is sent to Claude as part of the conversation, the same as any other Claude Code tool output. playermind keeps those results small and redacts credential-looking values in observations and test output.

## Reading from Roblox Studio

- playermind can connect to Roblox's Studio MCP server on your computer. It does this when you use a Studio action, start a live run, or analyse a project folder without Luau scripts. Set `PLAYERMIND_STUDIO=off` to prevent it, or `"source": "folder"` in `.playermind/config.json` to always use files.
- It lists the names and place IDs of open windows and reads the scripts in the chosen place. With several windows open it can also list scripts and checksums in the others to find the right one. Plugins, CoreGui and Studio settings are not read.
- Script text stays in the memory of the running process. playermind saves the same extracted facts as for files on disk, plus the place name, place ID and one hash of the code. It never writes the scripts to your project and doesn't cache them.
- During a playtest it reads the number of players, screen size, input types, graphics quality, leaderstat values and Tool counts. It doesn't read player names or IDs.
- If you also use rocore, the two plugins exchange run IDs, device and player counts, a code hash, timing numbers and the file and line of a suspected loop through `.playermind/playtest.json` and `.rocore/playtests/`.

## Live playtests

Live runs use Roblox's own Studio MCP server, which is covered by Roblox's privacy policy. The read-only probes can return numeric leaderstat values with stat labels, Tool counts and remote paths. They don't collect player names or user ids.

The Autopilot can start and stop a short solo playtest without a preview. In a published place it needs your yes once, because joining can save data. When Studio doesn't say which place is open, it asks every time. It presses at most four buttons, and only those whose code stays on the screen and never calls the server. Gameplay agents start only after you approve a preview. They walk, press keys and click in the playtest, and the game may save what they do, like for any player. A session file in `.playermind/play/` holds the goal, actions, positions, leaderstats and player attributes that changed, Tool names, instance paths, button texts, error lines and the place name. The test player's name is needed to click its buttons. It stays in memory and is replaced in error lines. If your game writes personal data into attributes or button texts, those can end up in a session, so use a test account. playermind keeps the last 200 sessions. `playermind play clear` deletes them.

## Screens and sound

- In a live session, Claude can use Studio MCP to request game viewport images. They can contain usernames, chat, purchase details or private content. Use a test place with synthetic accounts and no personal information. Studio images and Client tool outputs may enter the conversation independently of playermind imports.
- The playermind Client probe reads local UI properties and sound playback state. It returns numeric rows, colours, viewport size, sampling flags and short instance names of controls and sounds. Player names become `(player)` and long digit runs become `#` before the result leaves Studio. It omits displayed text, asset and user IDs, full paths and audio samples. The probe creates no listeners and records no microphone, system audio or desktop video.
- `senses look` asks Studio for one game viewport image and reads it in memory. The image is not saved and enters the conversation only with `include_image: true`. A live run keeps the names of controls that can't be pressed, the object that covers them and the source line.
- After an interface edit the Autopilot takes up to five such images in a short playtest and sends smaller copies to Claude, so that it can judge the screen. They aren't saved. Set `"view": {"mode": "numbers"}` in `.playermind/config.json` to keep them on your computer or `"off"` to stop looking. `.playermind/view.json` keeps control names, the kind of problem and names of edited interface files. `.playermind/feedback.json` keeps your verdicts and reasons.
- The Senses importer reads only the one or two files you name inside `.playermind/imports/`. Its default response contains measurements. The optional report contains derived diagrams and measurements. Raw capture files stay where you put them. Delete the inputs and reports separately when done.
- With `include_image: true` (the `--image` slash command option), the MCP reply includes regenerated PNG previews for Claude. A specified region crops the preview. Metadata is removed. Visible pixels can still contain personal information or secrets. Check the image before sharing. WAV bytes never enter the response.

## Real player analytics

The `metrics` command reads only the one or two aggregate CSV files you explicitly supply under `.playermind/imports/`. Use sufficiently large anonymous cohorts. Never include player identifiers or free text. The tool accepts dates and counts for retention, sessions and supported journey steps. It cannot verify that a number represents the intended count.

Original files remain where you placed them. Remove them there. The optional `--report` flag saves an aggregate HTML summary in `.playermind/reports/`. Remove reports separately. playermind does not copy CSV rows into its cache, runs or history. The CLI can show per-cohort rates with `--json`. The MCP text response includes the date range, totals, rates and funnel results. As with other tool responses, this summary enters the conversation.

## Children's data

playermind doesn't collect personal data from anyone, including players of your game.

## Contact

Questions about this policy: kinetixia@proton.me
