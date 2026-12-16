---
name: friction
description: Generate the player friction map (Markdown + offline HTML report) with severity, affected profiles, evidence, confidence, fixes and retest steps.
argument-hint: ""
allowed-tools: [mcp__plugin_playermind_playermind__playermind_friction]
---

# Player friction map

1. Call `playermind_friction`.
2. Tell the creator where the report was written (`.playermind/reports/latest.html` opens offline in any browser).
3. Summarise the top findings in the order returned. For each: severity, one-line evidence with `file:line`, status (confirmed / inferred / hypothesis / observed), and the fix.
4. Keep hypotheses clearly separate from confirmed problems. Do not invent fun scores, retention numbers or player percentages.
5. Offer to turn approved findings into concrete code changes. Make changes only after the creator approves, then suggest `/playermind:verify`.
