---
name: verify
description: After a change, recheck findings and rerun stale PlayerMind experiments to show what was resolved, what is new, and how metrics moved.
argument-hint: "[--allow-exec]"
---

# Verify after a change

1. If the creator passed `--allow-exec` or wants their tests rerun: Test commands from `.playermind/config.json` never run until the creator approves them on this machine. To get approval: call `playermind_trust_tests` with no arguments, show the creator the exact commands it lists (copy them, don't summarise), and ask whether to run them. Only after an explicit yes, call `playermind_trust_tests` with the `hash` it gave. Never approve on the creator's behalf, and never approve commands that download or run anything from the internet without pointing that out. Then pass `allow_exec: true`.
2. Call `playermind_verify`.
3. Report: resolved findings, new findings, metrics that moved (before -> after), and live runs that went stale and must be repeated in Studio.
4. If a change was meant to fix a finding and the finding is still present, say so directly.
