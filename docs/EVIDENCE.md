# Checking the evidence

Start with `/playermind:autopilot` in a local project, then open `/playermind:security` for the sources behind an uncertain result. The brief view counts followed handlers, dynamic connections and resolved imports. See `.playermind/index.json` for structured evidence. A dynamic signal might be unrelated to a server remote. It contributes a coverage gap, never a confirmed write.

## Release decisions

The default gate holds on unresolved callbacks and dependencies in critical code, including transitive imports. It also checks unresolved receipt handling, missing shutdown paths for saves and detached or unknown persistence callbacks. An import may be unrelated to a particular write. Follow the file and line before changing anything. Coverage details are capped at 40 reasons. A partial scan remains separate and keeps the previous Autopilot baseline.

`node dist/cli.js gate --root /path/to/game --require-critical` requires a current passing Studio record for each detected adversarial and session-flow journey. Missing critical journeys, stale records, overrides and inconclusive attempts cannot satisfy this option. Use `--require-all-profiles` to cover every recommended pairing. A visible call to a save function leaves completion **NOT_VERIFIED**. Test shutdown, rejoin and stored state in a separate test place. Neither a gate nor a hook authorizes a game change or publication.

## Read authorization evidence

Each recognized sensitive write records the location and applicable facts under `contracts.writes`. A type test in a branch applies inside that branch. A rejection that immediately returns can also protect subsequent code. A diagnostic, a later check or a condition in an unrelated branch contributes no such proof. Unknown validators require inspection. A positive two-sided finite numeric range rules out NaN. Merely returning when a number exceeds a bound can leave NaN unchecked.

For a client-supplied amount, type and bounds do not establish the entitlement to change a balance. `authorized` describes a recognized local target check. A literal assigned by the server can be `serverDerived` and still need gameplay review. `allChecked` summarizes recognized argument checks only. The default gate holds unresolved sensitive decisions independently of the finding severity threshold. The report retains up to 100 write details with unresolved rows first.

The analysis handles common early returns, negation, conjunction and disjunction with bounded condition depth. Dynamic dispatch, shadowing, generated code, helper contracts and complex control flow can require manual verification. Inspect the server rule and recheck in an isolated place before changing live logic.

## Payments and saves

Use `/playermind:security` to review `contracts.receipts`. Reading a purchase ID, marking it in memory and referencing it in `UpdateAsync` have different implications. An ID in a log alone cannot prevent duplicate rewards. playermind follows direct calls up to six levels within a file. Dynamic dispatch, cross-module handlers and synchronization may need manual review.

`contracts.persistence.shutdown` distinguishes a missing handler, a handler without a recognized write, detached work, a visible write and unknown code. In an isolated test place with a separate store, shut down a server while a player is connected. Rejoin and inspect the saved fields. Replay a test receipt after an interrupted save and check that the balance changed exactly once.

## First purchase timing

`secondsToFirstItem` smooths income over time. `discreteSecondsToFirstItem` awards the first action after one interval, then repeats it at the profile pace. Both count passive income continuously. The schedule and forecast use the continuous assumption.

Record `secondsToFirstItem` on a successful Studio first-upgrade run. Autopilot compares a current, unmodified run with the discrete model. If the gap exceeds the largest of two seconds, one action interval and 20% of model time, review the inputs and unlock conditions. This check leaves prices, assumptions and the release gate unchanged.

The CLI JSON fields `decision`, `pace` and `timing` show the next check, alternatives, profile changes and discrepancies. Local Autopilot state stores the earlier estimate against the hashed item and profile identity until the next manual check. A new identity starts a fresh comparison. A current failure takes precedence over an estimate.

## Review a cost

Run `/playermind:economy`. Each row gives the source path, unit, effect when known, unlock condition and inclusion in the timeline. A direct debit such as `player.Energy.Value -= Config.Sprint.Cost` can link a resolved module to a balance. Conflicting units produce an ambiguous row. A stable local holding the config field can be passed directly to the debit. The scanner also infers categories from config names and neighboring identifiers. These heuristics miss indirect aliases, custom inventories and runtime currency conversions.

To correct a classification or select a wallet, merge the following object into the local `.playermind/config.json`. Use the exact source file and config path shown in the report.

```json
{
  "economyReview": {
    "currency": "Coins",
    "costs": [
      {"file":"src/shared/Config.luau","path":"Forge.Axe.Cost","kind":"craft","currency":"Iron"},
      {"file":"src/shared/Config.luau","path":"Shop.Hat.Price","kind":"shop","currency":"Coins","expectedAmount":50}
    ]
  }
}
```

The optional `expectedAmount` pins a correction to the observed price. If that amount changes, or a correction conflicts with a direct debit or a paid identifier, the row is marked ambiguous and excluded. Correct the local configuration before relying on estimates.

Kinds are `shop`, `craft`, `rebirth`, `energy`, `gamepass`, `product`, `paid` and `unknown`. Paid entries use Robux. Only compatible shop prices without recognized locks enter the initial purchase schedule. A missing currency can be inferred in a single-wallet model. An override changes the local model only. Verify earnings, starting balance, purchase effects and locks before choosing a price.

## Calibrate a scenario from aggregates

Store an aggregate export under `.playermind/imports/` and run `/playermind:economy metrics sample.csv --report`. The optional columns below extend the regular cohort export. The example is synthetic.

```csv
cohort,players,buyers,first_purchase_seconds,tutorial_completions,apm_p25,apm_p50,apm_p75,sessions,session_seconds
2026-01-01,10,5,200,7,10,20,30,10,450
```

Use whole nonnegative counts. Supply buyers and the **sum** of their first-purchase times together. Use the same first item, wallet, start event and cohort definition across exports. Players who never bought have no first-purchase time. Tutorial completion uses all players as its denominator. Session length is total seconds divided by sessions. Supply all three quartiles of actions per minute together or omit them. The preview uses player-weighted means of daily quartiles as scenario inputs. The raw distribution and pooled percentiles cannot be recovered.

For a zero balance, a price of 20 and a reward of 2 per action, ten actions at 20/min take 30 seconds. Buyers here averaged 40 seconds. The 10-second gap could include navigation, an unlock or a choice to wait. The preview also checks 10 and 30 actions/min against the 45-second mean session. It changes no profiles and predicts no retention gain. Use live observations to test the explanation.

## Independent evaluation

Freeze the analyzer commit before choosing new games. Keep project revisions, permission to use them and reviewer notes outside the plugin. Have a separate reviewer label positive, negative and ambiguous sites for each declared rule and file scope before looking at findings. Review unmatched alerts and omissions. Keep both raw exports unchanged when comparing another frozen build.

Run `node scripts/score-holdout.mjs reference.json observations.json` on two local files. Both documents have a `projects` array. Each entry has `project` in owner/repository form and a full hexadecimal `sha`. Reference entries carry `complete` and `labels`. Each label contains `file`, `line`, `rule` and `label`. Observations carry the full analyzer commit in top-level `analyzer`. Each project has `partial` and `findings` with the same site fields minus the label. Normalize locations to the first evidence source and deduplicate exact sites in the declared scope before scoring.

An observation may include `unknown` as an array of unresolved sites with the same location fields, plus `skipped` as a count. The report counts unresolved sites separately. A known positive that was unresolved still counts as missed. A nonzero skipped count suppresses the score for that project.

Only fully labeled, fully scanned projects enter the combined precision and recall numbers. Unlabeled alerts on those projects count as false positives. Ambiguous sites are counted separately. Empty denominators are unknown. This utility checks file structure and revision agreement. Reviewer independence, completeness and provenance require external verification.
