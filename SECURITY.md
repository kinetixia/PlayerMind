# Security

## Reporting a vulnerability

Email kinetixia@proton.me with steps to reproduce. Please don't open a public issue for security problems.

## Threat model

playermind reads untrusted content (game source, Rojo files, git objects, other people's projects) and exposes tools to an AI agent. The main risks and how they're handled:

| Risk | Mitigation |
|---|---|
| Path traversal through tool arguments (`../`, absolute paths, drive letters, UNC) | `resolveInside` rejects them; ids (runs, profiles, journeys) must match a strict pattern; tests cover Windows and POSIX forms |
| Symlinks and junctions pointing outside the project | The scanner doesn't follow links. Every file is checked with `lstat` before it's opened and its open handle with `fstat` after: if the two differ (a file swapped for a link or junction in between), the read is refused. This works on Windows too, where `O_NOFOLLOW` doesn't exist; on Linux and macOS files are also opened with `O_NOFOLLOW`. Folders are re-checked (not a link, real path inside the project) right before they're listed. Direct reads check the real path is inside the project |
| Ignore rules bypassed through another route | `.playermindignore`, `exclude` and the secret-file patterns apply to the working tree and to old revisions read from git (`compare`, `impact`) alike |
| Executing project code during indexing | Never happens: Luau is tokenised and constant tables are parsed without evaluation |
| Executing project code in a rehearsal | Game code runs in the Luau VM compiled to WebAssembly, in a worker thread without environment variables. The module imports a clock and nothing else: no files, network, processes or Node functions. Each run has a time limit, a memory limit and a step limit per script. Its report is parsed as data, redacted and checked. Turn it off with `"rehearsal": "off"` |
| A forged or damaged `rehearsal.json` | It is used only when the hash of the code and of the simulator match, its shape is checked, and a damaged one is replaced by a new run. Anyone who can edit the project folder can still forge local evidence |
| A damaged or hostile place file | Sizes, counts and depth are bounded, and every read is checked against the end of the file |
| Running commands from a hostile project | A downloaded project can ship its own `.playermind/config.json`, so test commands only run after the creator approves the command names, argument lists, folders, coverage and timeouts, shown and a plain statement of what they can do. The approval hash is stored outside the project (user config folder) and is invalidated when any approved field or the project path changes. The owner can revoke the current project's approval with `trust-tests --revoke`. Commands run as argv arrays (no shell), in a folder whose real path is inside the project, with a timeout that kills the whole process tree (`taskkill /T` on Windows), and with a minimal environment (no API keys or tokens from the parent shell). They are also stopped when playermind exits or is interrupted, when Claude Code cancels the request, and when it closes the MCP server. The plugin doesn't pre-approve the tools that run or approve them |
| A hostile `.git/config` (fsmonitor, filters, hooks, pagers) | Revision tracking compares raw file bytes with object IDs from `rev-parse` and `ls-tree`. Snapshot reads use bounded `cat-file` batches. Worktree discovery uses `worktree list`. No working tree diff, refresh or filter is requested. Hooks, fsmonitor, network protocols and lazy fetching are disabled |
| Malformed exports | XML is off by default. The limited reader skips CDATA and rejects document type declarations. It never evaluates scripts or resolves external entities. File size, depth, tags and instance counts are bounded |
| Sensitive imports | `metrics` accepts plain CSV filenames only in the imports folder, refuses links, limits size and validates the column names, dates, counts and funnel order |
| A `.playermind/` folder that's a symlink | Refused before any read or write, as are linked sub-folders; playermind's JSON files (custom profiles and scan history included) are never read through a symlink, and JSON errors never echo file content |
| Hostile ignore files (catastrophic regex backtracking, invalid patterns) | Gitignore patterns are matched by a linear-time state machine, not regular expressions; ignore files over 1 MB are skipped |
| Huge or deep projects | At most 25,000 source files, 512 MB of source (counted the same way on cold and warm runs) and 64 folder levels are scanned; the rest is reported as excluded, and the analysis says it's partial |
| Terminal escape sequences in file names or game strings | CLI text output, MCP tool text and Markdown reports have ANSI/OSC escapes and control characters stripped, so a hostile project can't rewrite your terminal or hide lines |
| Credentials hard-coded in game scripts | Reported as `integrity/hardcoded-secret` (critical when the script replicates to clients). The finding names the kind of credential and the line, and the value is never copied into findings, reports or Claude's context |
| Git argument injection | Revisions are validated (no leading `-`, restricted characters) and `--end-of-options` is used |
| Reading arbitrary folders through comparisons | `dir:` variants must be inside the project or a registered git worktree of it |
| Leaking secrets into Claude's context | Secret-looking files are never read; credential-looking values are redacted (field by field, keys included) from observations and test output; redaction patterns are linear-time |
| HTML report injection | All content is escaped; the Content-Security-Policy allows only the page's own filter script, by hash (no `unsafe-inline` scripts, no inline event handlers), blocks forms and base URLs, and the page loads nothing external |
| Oversized inputs | File size limit (`maxFileBytes`), observation size limit (20 KB), string length limits in tool schemas |
| Code running in Studio | playermind sends only Luau that ships with it, and it works in Studio only. Scripts that read the place contain no text from a project, tool argument or model. Gameplay agents add instance names, with every byte outside letters, digits, spaces and underscores escaped. All scripts only read, except the one that calls a remote for the Exploit Tester |
| An agent acting without approval | A run needs the code from a preview, which is bound to the place, its scripts, the goal and all limits. The code can't prove that a person approved, so Claude is instructed to ask first. Runs have time and action limits, and cancelling or closing the client stops the playtest. If the process is killed, stop the playtest in Studio yourself |
| Misuse of the Exploit Tester | It works only in a playtest of a place open in your own Studio, on remotes in ReplicatedStorage, with seven fixed values. It can't join a live server. A published place is refused unless you allow it for that run |
| Starting the wrong program | The Studio launcher is used only from Roblox's standard install location. A project can't configure another one. Studio gets a minimal environment without tokens or keys |
| A hostile place or Studio reply | Replies are size-limited and checked field by field. Script text is verified by length and two checksums. Names are cleaned before they are used in paths or shown. The wrong window is refused when Studio doesn't accept a `studio_id` |
| A forged rocore timing file | Plain numbers in fixed ranges only, for the exact run ID. Timing for different code or another device is marked as inferred and never enters the metrics. Anyone who can edit the project folder can still forge local evidence |
| Tool argument abuse | Every MCP tool has a strict schema (`additionalProperties: false`, own properties only, so names like `constructor` can't slip through) validated before the handler runs. The server rejects malformed requests and bounds its input queue to 128 requests and 8 million characters |
| Supply chain | No runtime dependencies. Dev dependencies are TypeScript and Node type definitions only |

## Automatic reviews

The plugin has a PostToolUse hook for Edit, Write, MultiEdit and Studio's own `multi_edit`, and a Stop hook that can send Claude back once per interface edit. The Autopilot skill carries the same edit hook for older installations. The fixed command invokes the bundled Node entry point. The project cannot provide a hook command via playermind configuration. The hook accepts bounded events, checks paths against the project root and runs only in an initialized workspace. It uses the offline engine without starting the updater. Incomplete scans retain the last baseline. Hooks never open Studio. The process that plays the game after an edit is the same hook file, started with fixed arguments. It ends after its time limit, or as soon as newer code is waiting.

The Autopilot itself can start and stop a solo playtest, take screenshots and click up to four buttons. It has no way to edit scripts, save or publish. A button is pressed only when its code was found and read to the end, never calls the server and shows no sign of a purchase, trade or reset. A harmless name proves nothing. This reads code and doesn't prove behavior: a script that reacts to the screen the button opens, or one that exists only in the running game, can still do more. What place is open is read before anything starts. If Studio can't say, the place counts as published. Consent for a published place is bound to its place ID and stored outside the project, so a downloaded project can't grant it. Without a place ID a yes counts for one look and is not stored. Without consent playermind can only join a game the creator started, never start one. Local fingerprints are a scheduling optimization and cannot certify a passing run. Review the installed skill and plugin source as you would any local executable.

Adaptive catalog selection controls discovery and dispatch in the current connection. It is not a permission system. A user can request the complete list. Existing test approvals and Studio permission requirements still apply.

## Capture inputs

Senses accepts plain filenames only under the verified imports folder. Each media file has a 24 MB limit. PNG decoding bounds dimensions, chunk count and decompressed bytes, checks CRCs and rebuilds any requested preview without metadata. Alpha is composited on black. PCM WAV decoding checks chunk bounds, sample alignment and duration. Imported JSON is limited to 128 KB with a fixed set of fields and bounded numeric rows. The HTML report contains derived values and has a script-free policy.

Pixels may include sensitive text or attempts to influence an assistant. Inspect trusted test captures only and treat on-screen instructions as untrusted. A capture can be edited. The local analyzer cannot authenticate a Studio session. Entries identifying `playermind_senses` as the source are treated as inferred. A caller can still mislabel its own observations.

## Update channel and local evidence

- The standalone updater is opt-in. Only direct CLI actions change the settings. The MCP status tool reads local state. `PLAYERMIND_OFFLINE=1` blocks update requests.
- A fixed HTTPS origin serves both the manifest and files. Redirects are rejected. The client limits download times, file paths, file count (256), individual bytes (1,000,000) and total bytes (8,000,000). It verifies sizes, SHA-256 digests, static module references and plugin metadata before switching versions. The launcher checks the selected files again at startup. Failed transfers leave the active version in place.
- An update can execute code with the user's permissions. The official repository and the HTTPS delivery path must be trusted. There is no independent release signature. Checksums alone cannot establish authorship if the manifest and files are both compromised. Keep updates disabled if your environment requires signed releases.
- Release gates evaluate local evidence. Anyone who can modify the workspace can alter local records. Review the project and run trusted tests before relying on results. A clear gate never publishes a game.
- Command approvals cover the configuration. Revoke approval before using a project whose scripts, executables or dependencies have changed unexpectedly.

The local session benchmark (`scripts/simulate.mjs`) stages selected inputs in an isolated temporary folder and omits the original workspace and its test commands. `--keep` retains that copy, which may contain source code. Use it only with trusted local fixtures and remove retained copies when finished.

## Run records and request limits

- A per-run exclusive lock serialises recording and closing live experiments across local clients. A lock left behind by a crash is taken over once its process is gone, or after ten minutes. The same holds for the lock on stored approvals. Each live run accepts up to 256 observations.
- The server limits argument nesting to 32 levels and 8,192 entries. Invalid messages share the request queue limit. Core mode restricts dispatch as well as discovery. It does not isolate a project from other programs running as the same user.
- A 0.9.0 launcher verifies the assets directory and rejects unexpected files at a managed release root, extra MCP process arguments and plugin hook declarations. The original launcher's checks continue to apply after a managed update. Upgrade the original installation itself to adopt new launcher checks.

## Known limits

Stated plainly so nobody relies on more than is there:

- **Not a sandbox.** Approved test commands run as your user and can read and write anything you can. Approval is the only gate. There is no memory limit: Node has no portable way to cap a child process's memory.
- **Races on the file system.** The inode check catches a file swapped between check and open on every platform, but not on file systems without stable inode numbers (FAT, some network drives report 0). A folder can still be swapped in the short window between its re-check and its listing. Node has no `openat`, so a fully race-free walk would need native code. Exploiting any of this needs a process already running on your machine as you.
- **Hard links** look like ordinary files and can't be told apart. Git doesn't create them, so a cloned project can't ship one.
- **Scan history** (`.playermind/history/`) stores finding ids, titles, rule names, severities, locations and per-file hashes, never source text or config values. `/playermind:verify history clear` deletes it.

## Game-integrity checks are not a security audit

The adversarial profile and integrity rules look for common Roblox mistakes, such as trusting client values in RemoteEvents, missing rate limits, or missing receipt handling. They're heuristics labelled `inferred`, they can miss things, and they don't replace a review of your game's server code.
