# Security

## Reporting a vulnerability

Email kinetixia@proton.me with steps to reproduce. Please don't open a public issue for security problems.

## Threat model

PlayerMind reads untrusted content (game source, Rojo files, git objects, other people's projects) and exposes tools to an AI agent. The main risks and how they're handled:

| Risk | Mitigation |
|---|---|
| Path traversal through tool arguments (`../`, absolute paths, drive letters, UNC) | `resolveInside` rejects them; ids (runs, profiles, journeys) must match a strict pattern; tests cover Windows and POSIX forms |
| Symlinks pointing outside the project | The scanner doesn't follow symlinks; direct reads check the real path is inside the project |
| Executing project code during indexing | Never happens: Luau is tokenised and constant tables are parsed without evaluation |
| Running commands | Only test commands the creator wrote in `.playermind/config.json`, only as argv arrays (no shell), only inside the project, with a timeout, and only when `allow_exec` is passed after the creator agrees. The plugin doesn't pre-approve the tools that can run them |
| Git argument injection | Revisions are validated (no leading `-`, restricted characters) and `--end-of-options` is used |
| Reading arbitrary folders through comparisons | `dir:` variants must be inside the project or a registered git worktree of it |
| Leaking secrets into Claude's context | Secret-looking files are never read; credential-looking values are redacted from observations and test output |
| HTML report injection | All content is escaped; the page has a restrictive Content-Security-Policy and loads nothing external |
| Oversized inputs | File size limit (`maxFileBytes`), observation size limit (20 KB), string length limits in tool schemas |
| Tool argument abuse | Every MCP tool has a strict schema (`additionalProperties: false`) validated before the handler runs |
| Supply chain | No runtime dependencies. Dev dependencies are TypeScript and Node type definitions only |

## Game-integrity checks are not a security audit

The adversarial profile and integrity rules look for common Roblox mistakes, such as trusting client values in RemoteEvents, missing rate limits, or missing receipt handling. They're heuristics labelled `inferred`, they can miss things, and they don't replace a review of your game's server code.
