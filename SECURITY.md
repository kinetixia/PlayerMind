# Security

## Reporting a vulnerability

Email kinetixia@proton.me with steps to reproduce. Please don't open a public issue for security problems.

## Threat model

PlayerMind reads untrusted content (game source, Rojo files, git objects, other people's projects) and exposes tools to an AI agent. The main risks and how they're handled:

| Risk | Mitigation |
|---|---|
| Path traversal through tool arguments (`../`, absolute paths, drive letters, UNC) | `resolveInside` rejects them; ids (runs, profiles, journeys) must match a strict pattern; tests cover Windows and POSIX forms |
| Symlinks and junctions pointing outside the project | The scanner doesn't follow links. Every file is checked with `lstat` before it's opened and its open handle with `fstat` after: if the two differ (a file swapped for a link or junction in between), the read is refused. This works on Windows too, where `O_NOFOLLOW` doesn't exist; on Linux and macOS files are also opened with `O_NOFOLLOW`. Folders are re-checked (not a link, real path inside the project) right before they're listed. Direct reads check the real path is inside the project |
| Ignore rules bypassed through another route | `.playermindignore`, `exclude` and the secret-file patterns apply to the working tree and to old revisions read from git (`compare`, `impact`) alike |
| Executing project code during indexing | Never happens: Luau is tokenised and constant tables are parsed without evaluation |
| Running commands from a hostile project | A downloaded project can ship its own `.playermind/config.json`, so test commands only run after the creator approves the exact argv list and folder, shown with their timeout and a plain statement of what they can do. The approval hash is stored outside the project (user config folder) and is invalidated when the commands or folder change. Commands run as argv arrays (no shell), in a folder whose real path is inside the project, with a timeout that kills the whole process tree (`taskkill /T` on Windows), and with a minimal environment (no API keys or tokens from the parent shell). They are also stopped when PlayerMind exits or is interrupted, when Claude Code cancels the request, and when it closes the MCP server. The plugin doesn't pre-approve the tools that run or approve them |
| A hostile `.git/config` (fsmonitor, filters, hooks, pagers) | Revision tracking compares raw file bytes with object IDs from `rev-parse` and `ls-tree`. Snapshot reads use bounded `cat-file` batches. Worktree discovery uses `worktree list`. No working tree diff, refresh or filter is requested. Hooks, fsmonitor, network protocols and lazy fetching are disabled |
| Malformed exports | XML is off by default. The limited reader skips CDATA and rejects document type declarations. It never evaluates scripts or resolves external entities. File size, depth, tags and instance counts are bounded |
| Sensitive imports | `metrics` accepts plain CSV filenames only in the imports folder, refuses links, limits size and validates the column names, dates, counts and funnel order |
| A `.playermind/` folder that's a symlink | Refused before any read or write, as are linked sub-folders; PlayerMind's JSON files (custom profiles and scan history included) are never read through a symlink, and JSON errors never echo file content |
| Hostile ignore files (catastrophic regex backtracking, invalid patterns) | Gitignore patterns are matched by a linear-time state machine, not regular expressions; ignore files over 1 MB are skipped |
| Huge or deep projects | At most 25,000 source files, 512 MB of source (counted the same way on cold and warm runs) and 64 folder levels are scanned; the rest is reported as excluded, and the analysis says it's partial |
| Terminal escape sequences in file names or game strings | CLI text output, MCP tool text and Markdown reports have ANSI/OSC escapes and control characters stripped, so a hostile project can't rewrite your terminal or hide lines |
| Credentials hard-coded in game scripts | Reported as `integrity/hardcoded-secret` (critical when the script replicates to clients). The finding names the kind of credential and the line, and the value is never copied into findings, reports or Claude's context |
| Git argument injection | Revisions are validated (no leading `-`, restricted characters) and `--end-of-options` is used |
| Reading arbitrary folders through comparisons | `dir:` variants must be inside the project or a registered git worktree of it |
| Leaking secrets into Claude's context | Secret-looking files are never read; credential-looking values are redacted (field by field, keys included) from observations and test output; redaction patterns are linear-time |
| HTML report injection | All content is escaped; the Content-Security-Policy allows only the page's own filter script, by hash (no `unsafe-inline` scripts, no inline event handlers), blocks forms and base URLs, and the page loads nothing external |
| Oversized inputs | File size limit (`maxFileBytes`), observation size limit (20 KB), string length limits in tool schemas |
| Tool argument abuse | Every MCP tool has a strict schema (`additionalProperties: false`, own properties only, so names like `constructor` can't slip through) validated before the handler runs. Malformed or oversized messages get an error reply and never stop the server |
| Supply chain | No runtime dependencies. Dev dependencies are TypeScript and Node type definitions only |

The local session benchmark (`scripts/simulate.mjs`) stages selected inputs in an isolated temporary folder and omits the original workspace and its test commands. `--keep` retains that copy, which may contain source code. Use it only with trusted local fixtures and remove retained copies when finished.

## Known limits

Stated plainly so nobody relies on more than is there:

- **Not a sandbox.** Approved test commands run as your user and can read and write anything you can. Approval is the only gate. There is no memory limit: Node has no portable way to cap a child process's memory.
- **Races on the file system.** The inode check catches a file swapped between check and open on every platform, but not on file systems without stable inode numbers (FAT, some network drives report 0). A folder can still be swapped in the short window between its re-check and its listing. Node has no `openat`, so a fully race-free walk would need native code. Exploiting any of this needs a process already running on your machine as you.
- **Hard links** look like ordinary files and can't be told apart. Git doesn't create them, so a cloned project can't ship one.
- **Scan history** (`.playermind/history/`) stores finding ids, titles, rule names, severities, locations and per-file hashes, never source text or config values. `/playermind:history clear` deletes it.

## Game-integrity checks are not a security audit

The adversarial profile and integrity rules look for common Roblox mistakes, such as trusting client values in RemoteEvents, missing rate limits, or missing receipt handling. They're heuristics labelled `inferred`, they can miss things, and they don't replace a review of your game's server code.
