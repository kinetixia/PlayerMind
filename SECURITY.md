# Security

## Reporting a vulnerability

Email kinetixia@proton.me with steps to reproduce. Please don't open a public issue for security problems.

## Threat model

PlayerMind reads untrusted content (game source, Rojo files, git objects, other people's projects) and exposes tools to an AI agent. The main risks and how they're handled:

| Risk | Mitigation |
|---|---|
| Path traversal through tool arguments (`../`, absolute paths, drive letters, UNC) | `resolveInside` rejects them; ids (runs, profiles, journeys) must match a strict pattern; tests cover Windows and POSIX forms |
| Symlinks pointing outside the project | The scanner doesn't follow symlinks (files are opened with `O_NOFOLLOW` where the OS supports it); direct reads check the real path is inside the project |
| Executing project code during indexing | Never happens: Luau is tokenised and constant tables are parsed without evaluation |
| Running commands from a hostile project | A downloaded project can ship its own `.playermind/config.json`, so test commands only run after the creator approves the exact argv list. The approval hash is stored outside the project (user config folder) and is invalidated when the commands change. Commands run as argv arrays (no shell), inside the project, with a timeout that kills the whole process group, and with a minimal environment (no API keys or tokens from the parent shell). The plugin doesn't pre-approve the tools that run or approve them |
| A hostile `.git/config` (fsmonitor, filters, hooks, pagers) | Only object-reading git plumbing is used (`rev-parse`, `ls-tree`, `cat-file`, `diff-index` without refresh), always with `core.fsmonitor=false`, hooks pointed at an empty path, no pager, no external diff or textconv, and `GIT_DIR`-style overrides removed from the environment |
| A `.playermind/` folder that's a symlink | Refused before any read or write, as are linked sub-folders; PlayerMind's JSON files are never read through a symlink, and JSON errors never echo file content |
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

## Game-integrity checks are not a security audit

The adversarial profile and integrity rules look for common Roblox mistakes, such as trusting client values in RemoteEvents, missing rate limits, or missing receipt handling. They're heuristics labelled `inferred`, they can miss things, and they don't replace a review of your game's server code.
