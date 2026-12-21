---
name: gate
description: Check a local release candidate against severity thresholds and current experiment evidence.
argument-hint: "[--severity critical|high|medium|low] [--require-tests] [--require-critical] [--require-live|--require-all-profiles]"
allowed-tools: [mcp__plugin_playermind_playermind__playermind_gate]
---

# Release gate

Call `playermind_gate` with the requested minimum severity and optional requirements. For `--require-critical` pass `require_critical: true` to require current Studio passes for security and persistence journeys. Surface unresolved callback locations even if there are no findings. For `--require-all-profiles` use `require_all_profiles: true` to require Studio evidence for every recommended pair. Lead with the decision and what blocked the release. Separate calculated findings from executed tests. Report any gaps and list the most useful retests. A clear gate means the chosen conditions were met on the available evidence. It does not authorise publishing.
