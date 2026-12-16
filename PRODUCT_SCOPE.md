# Product scope

## Who it's for

Solo Roblox creators and small teams who use Claude Code, including people who describe features in plain language rather than writing every script themselves. The common genres the MVP is tuned for are simulators, tycoons, obbies and round-based games.

## The question it answers

Most AI tools help write game code. PlayerMind helps with a different question: will different kinds of players understand, enjoy and get through what I built? And when I change something, did that help?

## In the first release

- Offline project understanding for Luau and Rojo projects, with provenance on every mechanic
- Eight editable test profiles, plus custom profiles
- Nine journey types, proposed only when the code supports them
- Level A (static) and level B (economy model and creator test commands) experiments
- A level C protocol for live runs through Roblox's official Studio MCP, with observation recording
- Baseline/variant comparison with confounder reporting
- A friction map in Markdown and as an offline HTML page
- Experiment memory with automatic invalidation, so results are reused only while they're still valid
- A Claude Code plugin with 9 commands, 1 background skill, and an MCP server with 14 tools
- A CLI exposing the same operations

## Deliberately not in the first release

| Not included | Why |
|---|---|
| Our own Roblox Studio bridge | Roblox ships an official Studio MCP server with playtest, input and Luau tools. Building a competitor would duplicate it and widen the security surface |
| Parsing `.rbxl`/`.rbxlx` place files | Binary format and large XML. UI and parts that live only in a place file are reported as unknowns |
| Real player analytics | Needs explicit opt-in, data agreements and careful anonymisation. The data model leaves room for it, but nothing connects to analytics today |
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
| Studio-only place (no files) | Not supported offline. Use live runs through the Studio MCP |

## Known limitations

- Mechanic detection beyond leaderstats, remotes, DataStores and lifecycle events is keyword-based and labelled `inferred`.
- Remote names are matched by instance name or variable name. Remotes created in a place file are invisible offline.
- Handler analysis follows inline functions. A handler passed by name (`remote.OnServerEvent:Connect(onBuy)`) isn't followed yet.
- The economy model assumes constant income.
