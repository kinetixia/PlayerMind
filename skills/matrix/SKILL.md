---
name: matrix
description: Preview many player journeys across profiles in one scan and compare model estimates with saved test and Studio results.
argument-hint: "[--journeys J-first-upgrade,J-shop] [--profiles first-time,casual] [--report]"
allowed-tools: [mcp__plugin_playermind_playermind__playermind_matrix]
---

# Journey matrix

Call `playermind_matrix`. Send journey and profile IDs as arrays if specified. Otherwise use the suggested profiles per journey. Pass `report: true` for a local HTML table.

Show risks and unverified pairs first. Separate A (code) and B (calculation) from recorded tests and observed Studio results. A supported estimate alone never proves a pass. Mention any partial scan, missing data or truncated table. Include the report path and suggest one retest. This command runs no project commands and records no new test evidence.
