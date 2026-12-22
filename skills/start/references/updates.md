# Updates

Call `playermind_update_status`. Distinguish the running engine from the version selected for the next launch. Mention any last failure.

The result says how this copy was installed. For a marketplace install the creator switches it on once: `/plugin`, **Marketplaces**, **playermind**, **Enable auto-update**. A plugin can't do that for them. For a standalone copy the owner runs `node dist/cli.js updates enable` from the original trusted plugin directory once. The stable channel contacts raw.githubusercontent.com at startup when due. It never needs a GitHub token. The commands `updates disable` and `updates rollback` pause automatic checks. Keep installation changes under direct CLI control.
