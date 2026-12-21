# Checking the evidence

Start with `/playermind:autopilot` in a local project, then open `/playermind:security` for the sources behind an uncertain result. The brief view counts followed handlers, dynamic connections and resolved imports. See `.playermind/index.json` for structured evidence. A dynamic signal might be unrelated to a server remote. It contributes a coverage gap, never a confirmed write.

## Release decisions

The default gate holds on unresolved callbacks and dependencies in critical code, including transitive imports. It also checks unresolved receipt handling, missing shutdown paths for saves and detached or unknown persistence callbacks. An import may be unrelated to a particular write. Follow the file and line before changing anything. Coverage details are capped at 40 reasons. A partial scan remains separate and keeps the previous Autopilot baseline.

`node dist/cli.js gate --root /path/to/game --require-critical` requires a current passing Studio record for each detected adversarial and session-flow journey. Missing critical journeys, stale records, overrides and inconclusive attempts cannot satisfy this option. Use `--require-all-profiles` to cover every recommended pairing. A visible call to a save function leaves completion **NOT_VERIFIED**. Test shutdown, rejoin and stored state in a separate test place. Neither a gate nor a hook authorizes a game change or publication.

## Review a cost

Run `/playermind:economy`. Each row gives the source path, unit, effect when known, unlock condition and inclusion in the timeline. A direct debit such as `player.Energy.Value -= Config.Sprint.Cost` can link a resolved module to a balance. Conflicting units produce an ambiguous row. The scanner also infers categories from config names and neighboring identifiers. These heuristics miss indirect aliases, custom inventories and runtime currency conversions.

To correct a classification or select a wallet, merge the following object into the local `.playermind/config.json`. Use the exact source file and config path shown in the report.

```json
{
  "economyReview": {
    "currency": "Coins",
    "costs": [
      {"file":"src/shared/Config.luau","path":"Forge.Axe.Cost","kind":"craft","currency":"Iron"},
      {"file":"src/shared/Config.luau","path":"Shop.Hat.Price","kind":"shop","currency":"Coins"}
    ]
  }
}
```

Kinds are `shop`, `craft`, `rebirth`, `energy`, `gamepass`, `product`, `paid` and `unknown`. Paid entries use Robux. Only compatible shop prices without recognized locks enter the initial purchase schedule. A missing currency can be inferred in a single-wallet model. An override changes the local model only. Verify earnings, starting balance, purchase effects and locks before choosing a price.

## Calibrate a scenario from aggregates

Store an aggregate export under `.playermind/imports/` and run `/playermind:metrics sample.csv --report`. The optional columns below extend the regular cohort export. The example is synthetic.

```csv
cohort,players,buyers,first_purchase_seconds,tutorial_completions,apm_p25,apm_p50,apm_p75,sessions,session_seconds
2026-01-01,10,5,200,7,10,20,30,10,450
```

Use whole nonnegative counts. Supply buyers and the **sum** of their first-purchase times together. Use the same first item, wallet, start event and cohort definition across exports. Players who never bought have no first-purchase time. Tutorial completion uses all players as its denominator. Session length is total seconds divided by sessions. Supply all three quartiles of actions per minute together or omit them. The preview uses player-weighted means of daily quartiles as scenario inputs. The raw distribution and pooled percentiles cannot be recovered.

For a zero balance, a price of 20 and a reward of 2 per action, ten actions at 20/min take 30 seconds. Buyers here averaged 40 seconds. The 10-second gap could include navigation, an unlock or a choice to wait. The preview also checks 10 and 30 actions/min against the 45-second mean session. It changes no profiles and predicts no retention gain. Use live observations to test the explanation.

## Independent evaluation

Freeze the analyzer commit before choosing new games. Keep project revisions, permission to use them and reviewer notes outside the plugin. Have a separate reviewer label positive, negative and ambiguous sites for each declared rule and file scope before looking at findings. Review unmatched alerts and omissions. Keep both raw exports unchanged when comparing another frozen build.

Run `node scripts/score-holdout.mjs reference.json observations.json` on two local files. Both documents have a `projects` array. Each entry has `project` in owner/repository form and a full hexadecimal `sha`. Reference entries carry `complete` and `labels`. Each label contains `file`, `line`, `rule` and `label`. Observations carry the full analyzer commit in top-level `analyzer`. Each project has `partial` and `findings` with the same site fields minus the label. Normalize locations to the first evidence source and deduplicate exact sites in the declared scope before scoring.

Only fully labeled, fully scanned projects enter the combined precision and recall numbers. Unlabeled alerts on those projects count as false positives. Ambiguous sites are counted separately. Empty denominators are unknown. This utility checks file structure and revision agreement. Reviewer independence, completeness and provenance require external verification.
