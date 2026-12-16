---
name: compare
description: Compare a baseline with a proposed design change (git revision, working tree, another folder, or economy parameter overrides) on the same journeys and judge a stated hypothesis.
argument-hint: "--metric M --expect increase|decrease|change|no-change [--baseline REV] [--variant REV] [--set key=value]"
---

# Compare baseline and variant

Arguments: $ARGUMENTS

1. Make the hypothesis explicit before running: which metric, which direction, why. Metrics: `secondsToFirstItem`, `actionsToFirstItem`, `secondsToFirstReward`, `itemsAffordableInSession`, `maxGapRatio`, `findingsHigh`, `findingsTotal`, `mechanicsCount`.
2. Pick the variant source, preferring the least invasive:
   - parameter what-if: `set` overrides only (no files change);
   - uncommitted edits: baseline `HEAD`, variant `WORKTREE`;
   - a branch or commit: pass the revision; PlayerMind reads it with git and never checks it out;
   - a separate worktree: `dir:<path>`.
   Never create, switch or modify branches or files to make a variant without the creator's approval.
3. Call `playermind_compare`.
4. Report the verdict exactly as returned (supports / rejects / cannot-determine), the per-profile table, and every confounder. If more than one file changed, say the effect cannot be attributed to a single change. This is evidence about the model and the code, not proof of how real players will react.
