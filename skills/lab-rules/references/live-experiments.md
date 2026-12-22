# Live (level C) experiments through Roblox Studio MCP

playermind does not control Studio. You do, through Roblox's own Studio MCP server, while playermind supplies the protocol and stores what you observe.

## Before starting
1. Look in your tool list for the Studio MCP tools (for example `list_roblox_studios`). Tool names come from Roblox's documentation and can change: use the names you actually have. If they are missing, stop and point the creator to `/playermind:start doctor`.
2. Call `playermind_studio`. It finds the open place that belongs to this project and lists scripts that differ from the analysed code. Ask the creator only when it reports several candidates. Sync differences first. A run on other code can't pass.
3. Ask the creator to save their place first. The experiment only reads, but playtests can still trigger the game's own scripts.

## Running
1. `playermind_experiment` with `level: "C"` returns a run id and a step list. Pass `device` (`phone`, `tablet`, `gamepad`) or `players` for a mobile or multiplayer run. Each step names a capability, suggested tools and what to observe.
2. Pass the plan's `studio_id` in every Studio call. Do the steps in order. `playermind_studio` with `action: "observe"` and the run id records players, device, balances, Tool counts and screen checks by itself. Call it after the playtest starts and after the main action. Use `execute_luau` only for the plan's read-only probes. Run inventory, leaderstats and remotes probes on Server. For screen and sound checks use `references/senses.md` in the lab-rules skill and run the `playermind_senses` probe on Client only. Do not edit scripts, insert assets, change properties or publish during an experiment.
3. After each step call `playermind_record_observation` with the run id, the tool you used as `source`, and a short factual `summary` of what the tool returned. Put parsed numbers in `data`. Mark your own interpretation as `status: "inferred"`.
4. If a step can't be done (tool missing, character can't reach something, timeout), mark the limitation as `inferred` and continue or stop. A step you could not perform is not a pass.
5. If rocore is installed, call `rocore_studio` with `action: "measure"` for client, then server, while the main action repeats. It finds the active run by itself. playermind adds the timing to the run on the next observe or finish. Don't copy the numbers by hand.
6. Stop the playtest (`start_stop_play`) at the end.
7. Call `playermind_finish_run` with `pass`, `fail`, `inconclusive` or `not-run`, short notes, and any measured numbers as `metrics`.

Roblox also offers a playtest subagent (`subagent` with type `playtest`, a Studio beta). If you use it, record its reported result as one observation with `source: "studio playtest subagent"`, and note that its pass/fail comes from Roblox's agent, which can give false passes.

## Multiplayer
Multi-client tests need Studio's Clients and Servers test mode. Ask the creator to start it with the planned number of players if your tools can't. A pass needs an observation that shows that many players. If only a solo session is available, mark multiplayer steps as not run.

## Mobile and gamepad
Use Roblox's device simulation skill if your Studio tools offer it, or ask the creator to pick a device in Studio. A pass needs an observation from a client with that kind of input. Simulation checks layout and touch input. It says nothing about speed, heat or memory on a real phone, so recommend one check on a real device before release.
