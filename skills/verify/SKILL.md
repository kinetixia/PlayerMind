---
name: verify
description: After a change, recheck findings and rerun stale PlayerMind experiments to show what was resolved, what is new, and how metrics moved.
argument-hint: "[--allow-exec]"
---

# Verify after a change

1. If the creator passed `--allow-exec` or agrees when asked, list the configured test commands and get an explicit yes before passing `allow_exec: true`.
2. Call `playermind_verify`.
3. Report: resolved findings, new findings, metrics that moved (before -> after), and live runs that went stale and must be repeated in Studio.
4. If a change was meant to fix a finding and the finding is still present, say so directly.
