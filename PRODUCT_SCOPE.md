# Product scope

## Who it's for

Solo Roblox creators and small teams who use Claude Code, including people who describe features in plain language rather than writing every script themselves. The common genres the MVP is tuned for are simulators, tycoons, obbies and round-based games.

## The question it answers

Most AI tools help write game code. PlayerMind helps with a different question: will different kinds of players understand, enjoy and get through what I built? And when I change something, did that help?

## Current features

- Offline project understanding for Luau and Rojo projects, with provenance on every mechanic
- Ten editable test profiles (including free-to-play and advanced since 0.5.0), plus custom profiles
- Nine journey types, proposed only when the code supports them
- Level A (static) and level B (economy model and creator test commands) experiments
- Client UI and sound checks, optional PNG previews, PCM WAV analysis and local comparison diagrams
- A level C protocol for live runs through Roblox's official Studio MCP, with observation recording
- Rule-based gameplay agents that play a Studio playtest, with scenarios from the code, evidence-based statuses and comparison between code versions
- Baseline/variant comparison with confounder reporting
- A friction map in Markdown and as an offline HTML page
- Experiment memory with automatic invalidation, so results are reused only while they're still valid
- A Claude Code plugin with 28 commands, 1 background skill, and an MCP server with 31 tools, 17 in Studio mode, 7 in core mode or an adaptive list starting with 3
- Since 0.5.0: a security report (confirmed in code / possible / reproduced live), economy intelligence (payback, strategies, sell-back loops, drop odds, Robux products), a system map, an update impact report and a six-agent player swarm over the same evidence
- A CLI exposing the same operations
- Local scan history, agent decision logs, seeded economy forecasts and an aggregate CSV reader
- Optional Roblox XML instance summaries
- A configurable release gate, two-export cohort comparisons and local HTML reports
- Autopilot reviews for scoped edits, dependency-aware offline retests and optional adaptive tool discovery
- A single-scan journey and profile matrix with current test evidence and optional offline HTML
- Optional daily updates for standalone installations with rollback and offline mode

## Out of scope

| Not included | Why |
|---|---|
| Our own Roblox Studio bridge | Roblox ships an official Studio MCP server with playtest, input and Luau tools. Building a competitor would duplicate it and widen the security surface |
| Parsing binary `.rbxl` and `.rbxm` files | Use Studio or export the model as XML |
| Automatic analytics collection | Creators supply their own aggregated counts in a local CSV |
| Fun or retention scores | There's no validated data behind such numbers |
| Automatic code changes | Fixes are suggested. Claude makes changes only after the creator approves |
| A dashboard app | The single-file HTML report covers review and sharing without a server |

## Supported, partly supported, not supported

| Project type | Support |
|---|---|
| Rojo project (`*.project.json` + `src/`) | Full: instance paths, require resolution, broken-reference detection |
| `src/server`, `src/client`, `src/shared` without a project file | Paths are guessed from the default Rojo template and flagged as guesses |
| Luau files without any layout | Mechanics and findings work; require resolution doesn't |
| roblox-ts | Analyses the compiled Luau output if it's on disk; TypeScript sources aren't read |
| Roblox XML export (`.rbxlx` or `.rbxmx`) | Selected instances, hierarchy, saved visibility and counts when enabled. No embedded source analysis |
| Studio-only place (no files) | Not supported offline. Use live runs through the Studio MCP |

## Known limitations

- Mechanic detection beyond leaderstats, remotes, DataStores and lifecycle events is keyword-based and labelled `inferred`.
- Remote names are matched by instance name or variable name. An enabled XML export can supply names for saved remotes. Dynamic connections require a live session.
- Handler analysis follows inline functions, named handlers in the same file and module functions up to 6 calls deep. Validation done in middleware, a networking library or a wrapper the chain doesn't pass through isn't seen, and arguments forwarded with `...` across modules aren't followed.
- The economy model uses constant pace within each trial. Multiplier detection recognises a small set of explicit assignments. Verify the rule against your code before interpreting strategy differences.
- The player swarm doesn't play. Each agent reads the same findings, calculations and journey results with its own priorities, and anything that needs a running game is listed as a live test.
- Retention calculations rely entirely on the supplied daily counts. Missing days stay unknown.
