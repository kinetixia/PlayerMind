---
name: gate
description: Check a local release candidate against severity thresholds and current experiment evidence.
argument-hint: "[--severity critical|high|medium|low] [--require-tests] [--require-live]"
allowed-tools: [mcp__plugin_playermind_playermind__playermind_gate]
---

# Release gate

Call `playermind_gate` with the requested minimum severity and optional requirements. Lead with the decision and what blocked the release. Separate calculated findings from executed tests. Report any gaps and list the most useful retests. A clear gate means the chosen conditions were met on the available evidence. It does not authorise publishing.
