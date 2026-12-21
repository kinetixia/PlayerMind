---
name: metrics
description: Summarise an aggregate CSV of daily cohorts, retention, session length and journey drop-off.
argument-hint: "FILE.csv [--compare OTHER.csv] [--report]"
allowed-tools: [mcp__plugin_playermind_playermind__playermind_metrics, mcp__plugin_playermind_playermind__playermind_journeys]
---

# Cohort metrics

Use the aggregate filename supplied by the creator in `.playermind/imports/`. Call `playermind_metrics` with `file`. When requested pass `compare` for a second export or `report: true` for a local HTML report. Show changes in percentage points, note differences in eligibility and any overlapping dates. Wilson intervals assume independent players. Keep raw rows and personal information out of the conversation.

Report D1, D7 and D30 with eligible counts, mean session length, and the largest measured loss between adjacent steps. Blank days are unknown. Use `playermind_journeys` to propose a check for that milestone when available. Describe possible causes as hypotheses. If a calibration preview is available, separate observed purchase time among buyers from modeled affordability at each hypothetical pace. Keep profile and game data unchanged.
