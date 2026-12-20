# Privacy policy

_Applies to version 0.7.0_

PlayerMind is local software. This policy explains what it touches and where data goes.

## Short version

- PlayerMind sends nothing anywhere. The engine has no telemetry, automatic data collection, crash reporting, accounts or update checks. Commands you explicitly approve run with your own permissions and can access the network.
- Its data stays in your project's `.playermind/` folder, which is git-ignored by default.
- Like any Claude Code tool, what PlayerMind returns to Claude becomes part of your Claude conversation. That's covered by your agreement with Anthropic, not by this policy.

## What PlayerMind reads

- Files in the project folder you run it in: Luau scripts, Rojo project files, a few tool configs (`wally.toml`, `selene.toml` and similar), and docs.
- It skips anything ignored by `.gitignore`, anything matched by your `exclude` patterns or `.playermindignore`, third-party package folders, symlinks, and binary place files.
- With `readXml` enabled, it reads local `.rbxlx` and `.rbxmx` exports. Relevant instance names, paths, line numbers and counts can enter the index or a report. Embedded script text is skipped. Use non-sensitive instance names.
- It never reads files that look like secrets: `.env*`, `*.pem`, `*.key`, `*.p12`, `*.pfx`, SSH keys, `*credential*`, `*secret*.json`, `.npmrc`, `.netrc`, `.git-credentials`, cookies and similar. These are listed as "excluded" by name only.
- For comparisons against git revisions it reads blobs through `git`. It never checks out, commits, or changes your repository.

## What PlayerMind stores

Inside `.playermind/` in your project: the index, incremental cache, findings, scan history, experiment runs, comparisons, memory facts and reports. It stores file paths, line numbers, content hashes and extracted facts (such as "Price = 50 at Config.luau:10"). It doesn't store copies of your scripts. Output from your own test commands is kept as a short tail, after credential-looking values have been redacted.

There's one exception, outside the project: when you approve your own test commands, PlayerMind saves the project's folder path and a short hash of those commands in `trusted-tests.json` in your user config folder (`~/.config/playermind/` on macOS and Linux, `%APPDATA%\playermind\` on Windows). It contains nothing else.

To delete everything, delete the `.playermind/` folder and, if you approved test commands, that file.

## What goes to Claude

When Claude calls a PlayerMind tool, the tool's text result (summaries, `file:line` pointers, findings) is sent to Claude as part of the conversation, the same as any other Claude Code tool output. PlayerMind keeps those results small and redacts credential-looking values in observations and test output.

## Live playtests

Live runs use Roblox's own Studio MCP server, which is covered by Roblox's privacy policy. The read-only probes can return numeric leaderstat values with stat labels, Tool counts and remote paths. They don't collect player names or user ids.

## Real player analytics

The `metrics` command reads only the aggregate CSV filename you explicitly supply under `.playermind/imports/`. Use sufficiently large anonymous cohorts. Never include player identifiers or free text. The tool accepts dates and counts for retention, sessions and supported journey steps. It cannot verify that a number represents the intended count.

The original file remains where you placed it. Delete it there to remove it. PlayerMind does not copy CSV rows into its cache, runs or history. The CLI can show per-cohort rates with `--json`. The MCP text response includes the date range, totals, rates and funnel results. As with other tool responses, this summary enters the conversation.

## Children's data

PlayerMind doesn't collect personal data from anyone, including players of your game.

## Contact

Questions about this policy: kinetixia@proton.me
