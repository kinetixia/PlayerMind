# Privacy policy

_Last updated: 16 December 2026_

PlayerMind is local software. This policy explains what it touches and where data goes.

## Short version

- PlayerMind sends nothing anywhere. It has no telemetry, analytics, crash reporting, accounts or update checks, and it makes no network requests.
- Its data stays in your project's `.playermind/` folder, which is git-ignored by default.
- Like any Claude Code tool, what PlayerMind returns to Claude becomes part of your Claude conversation. That's covered by your agreement with Anthropic, not by this policy.

## What PlayerMind reads

- Files in the project folder you run it in: Luau scripts, Rojo project files, a few tool configs (`wally.toml`, `selene.toml` and similar), and docs.
- It skips anything ignored by `.gitignore`, anything matched by your `exclude` patterns or `.playermindignore`, third-party package folders, symlinks, and binary or XML place files.
- It never reads files that look like secrets: `.env*`, `*.pem`, `*.key`, `*.p12`, `*.pfx`, SSH keys, `*credential*`, `*secret*.json`, `.npmrc`, `.netrc`, `.git-credentials`, cookies and similar. These are listed as "excluded" by name only.
- For comparisons against git revisions it reads blobs through `git`. It never checks out, commits, or changes your repository.

## What PlayerMind stores

Inside `.playermind/` in your project: the index, findings, experiment runs, comparisons, memory facts and reports. It stores file paths, line numbers, content hashes and extracted facts (such as "Price = 50 at Config.luau:10"). It doesn't store copies of your scripts. Output from your own test commands is kept as a short tail, after credential-looking values have been redacted.

There's one exception, outside the project: when you approve your own test commands, PlayerMind saves the project's folder path and a short hash of those commands in `trusted-tests.json` in your user config folder (`~/.config/playermind/` on macOS and Linux, `%APPDATA%\playermind\` on Windows). It contains nothing else.

To delete everything, delete the `.playermind/` folder and, if you approved test commands, that file.

## What goes to Claude

When Claude calls a PlayerMind tool, the tool's text result (summaries, `file:line` pointers, findings) is sent to Claude as part of the conversation, the same as any other Claude Code tool output. PlayerMind keeps those results small and redacts credential-looking values in observations and test output.

## Live playtests

Live runs use Roblox's own Studio MCP server, which is covered by Roblox's privacy policy. The read-only probes PlayerMind gives Claude return leaderstat values and remote names. They don't collect player names or user ids.

## Real player analytics

PlayerMind doesn't connect to any analytics source. If such a connector is added in future, it will be off by default, need explicit configuration, prefer aggregated and anonymised data, and come with documented retention and deletion. It will never infer sensitive personal traits.

## Children's data

PlayerMind doesn't collect personal data from anyone, including players of your game.

## Contact

Questions about this policy: kinetixia@proton.me
