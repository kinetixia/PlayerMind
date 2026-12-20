---
name: updates
description: Show the installed runtime, automatic update setting and last known stable version without making a network request.
allowed-tools: [mcp__plugin_playermind_playermind__playermind_update_status]
---

# Updates

Call `playermind_update_status`. Distinguish the running engine from the version selected for the next launch. Mention any last failure.

For Marketplace installs, use Claude Code's Marketplace auto-update setting for the complete plugin. For a standalone installation, the owner can run `node dist/cli.js updates enable` from the original trusted plugin directory once. The stable channel contacts raw.githubusercontent.com at startup when due. It never needs a GitHub token. The commands `updates disable` and `updates rollback` pause automatic checks. Keep installation changes under direct CLI control.
