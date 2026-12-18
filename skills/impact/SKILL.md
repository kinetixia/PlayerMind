---
name: impact
description: Before shipping an update, see what it changes. Files and the systems they reach, security and other findings resolved or introduced, broken requires and economy changes, against the last commit or any revision.
argument-hint: "[base revision] [head revision]"
allowed-tools: [mcp__plugin_playermind_playermind__playermind_impact, mcp__plugin_playermind_playermind__playermind_verify, mcp__plugin_playermind_playermind__playermind_map]
---

# Update impact

Arguments: $ARGUMENTS

1. Call `playermind_impact`. With one argument, pass it as `base`; with two, `base` and `head`. With none, it compares the last commit with the current files.
2. Lead with the verdict: did the update fix more than it broke? Then new security findings, other new high-impact findings, broken requires, economy changes, and the systems touched.
3. This is static and calculated. Say what would confirm it: `/playermind:verify` (with the creator's own tests if they have them), then replaying the touched journeys in Studio.
