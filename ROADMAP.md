# Roadmap

Version 0.11.0 adds Autopilot and adaptive tool selection. Version 0.10.0 adds Client UI and sound checks, capture comparisons and a reduced Studio catalog. Version 0.9.0 adds a journey matrix, stricter Studio coverage and compact MCP responses. Version 0.8.0 adds an offline release gate, cohort comparisons, opt-in standalone updates and rollback. See [the changelog](CHANGELOG.md) for what shipped since the original plan below and [benchmarks](BENCHMARKS.md) for the limits of the current measurements.

Written on 18 December 2026 after a full read of the code base at 0.4.0 plus unreleased work (commit d42875d). It is ordered by what makes PlayerMind more trustworthy for a creator, not by what sounds most impressive. Each item says what exists, what's missing and how it will be measured.

## Where PlayerMind stands

**Solid and worth keeping**

- The evidence model: every mechanic and finding carries `file:line`, a method, a confidence and an epistemic status (observed / confirmed / inferred / hypothetical), and reports turn that into plain verdicts. Nothing below changes that contract.
- A real Luau lexer and a constant-table reader that never executes project code. Hostile-input hardening (ANSI/OSC stripping, size and depth caps, symlink refusal, git without hooks or filters) is already in place.
- Incremental analysis with a content-hash cache: 0.25 s median on 61 real games, 8.7 s warm at 25,000 scripts.
- Remote-handler checks with low noise: 14 of 14 security findings correct on 61 games, 830 of 830 planted bugs found with 0 of 774 false alarms.
- Honest benchmarks with held-out sets, and the A/B harness for Claude with and without the plugin.

**Incomplete**

| Area | What the code does today | Gap found in the audit |
|---|---|---|
| Server state | A write counts when it hits `.Value`, `Health`/`WalkSpeed` or a stat attribute | Writes into data tables (`profile.Data.Coins += amount`, `data.Items[id] = ... + count`) are invisible. Most modern games keep state there (ProfileStore, custom data modules), so a client amount written into a profile isn't reported. Reproduced on a 3-file project. |
| Cross-module flow | One hop from a handler into a function that writes, matched by a name that must be unique in the project | Two hops (`Remote -> Inventory.add -> Inventory.store -> write`) are missed, and common names (`add`, `give`) defined twice are skipped. The chain is not shown in findings. |
| Frameworks | `OnServerEvent`, `OnServerInvoke` | Knit `Service.Client` methods are remotes but aren't read as such. |
| Security findings | Severity, evidence, fix, retest, limits | No explicit attack preconditions or impact, and no separate "confirmed in code" vs "possible" view of security. |
| Security coverage | Unchecked writes, ranges, NaN, client-chosen targets, check-then-spend race, missing cooldown, secrets | Nothing on purchase receipts (granting when the player left, no `PurchaseId` tracking), `InvokeClient` on the server, client-sent prices or permissions, admin remotes without a permission check. |
| Logic bugs | Missing requires, unhandled remotes | Common Roblox mistakes that break mechanics: a handler whose first parameter isn't the player, `FireServer(LocalPlayer, ...)`, a LocalScript writing leaderstats (never reaches the server). |
| Economy | One timeline, cheapest item first, multipliers applied | No payback per upgrade, no detection of useless or dominated upgrades, no strategy comparison, no sell-back loops, no egg/drop odds, and Robux prices (`RobuxPrice`) are read as in-game prices. |
| Architecture view | `require` edges and mechanics in the index | No tool answers "what does this remote reach?" or "what depends on this module?". |
| Update impact | `compare` (metrics between two snapshots) and `verify` (findings resolved/new) | No list of systems an update touches through dependencies, and no single before/after report of security, economy and broken references. |
| Player profiles | 8 editable profiles driving the economy model and journeys | No free-to-play or advanced profile, and no way to ask all profiles at once what they would run into, each with its own strategy and evidence. |
| Retention | Nothing (deliberately) | No import of real metrics. |

**Unreliable today**

- `data/unprotected-datastore-call` is still the weakest rule (calls through callbacks stay `inferred`).
- Mechanic detection beyond the parsed APIs is keyword based and labelled `inferred`; first-contact precision on unseen games was 50% (14 of 28), carried mostly by the experience hypotheses.
- Live (level C) runs depend on Roblox's Studio MCP and on someone with Studio; none have been recorded by the maintainers.

## Priorities

Status: **done** = in this release with tests, **next** = planned, **later** = needs data or an environment PlayerMind doesn't have yet.

### P0: core reliability

| Item | Status | How it's measured |
|---|---|---|
| Data-table writes count as server state (profile/data fields, inventory keys) | done (0.5.0) | catalogue tests (fires + quiet), planted bugs |
| Multi-hop data flow across modules, resolved through `require` aliases, with the chain in the finding | done (0.5.0) | planted 2-hop and 3-hop bugs, quiet when a middle hop validates |
| Knit `Client` methods read as remote handlers | done (0.5.0) | catalogue test |
| Attack preconditions and impact on every security finding; security report split into confirmed in code / possible / reproduced live | done (0.5.0) | tests; "reproduced" only from live observations |
| New precise rules: receipts, `InvokeClient`, client-sent price or permission, admin remotes, handler parameter mistakes, client-side stat writes | done (0.5.0) | fires/quiet pair per rule, planted bugs, first-contact precision on new real games |
| Audit of an outside review: link swaps on Windows, ignore rules through git, orphaned test processes, test folders through links, silent depth cut-off, per-file isolation, honest PASS/FAIL | done (0.6.0) | one regression test per defect ([AUDIT.md](AUDIT.md)) |
| Benchmarks anyone can rerun: pinned commits and expected findings | done (0.6.0) for set 6 | `node scripts/repro.mjs bench/set6.json`; sets 1 to 5 aren't pinned yet |
| Recall on real bugs nobody planted | started (0.19.0) | fixes from the history of 8 public projects, `node scripts/real-bugs.mjs`. See [the result](BENCHMARKS.md#0190-bugs-that-authors-fixed-themselves). Security bugs with a known fix are still missing |

### P1: intelligence

| Item | Status | How it's measured |
|---|---|---|
| Economy intelligence: payback per upgrade, strategy comparison per profile, sell-back loops, egg/drop odds, Robux prices kept apart | done (0.5.0) | unit tests with hand-computed numbers. "Adds nothing" and "dominant strategy" were wrong on real games and are calculations only, not findings |
| Economy findings that hold up on real games: know whether multipliers stack by reading the code that applies them | partial (0.7.0), explicit assignments and override | real-game accuracy still needs remeasurement |
| System map: remote -> handler -> functions -> state written, module dependents | done (0.5.0) | tests on fixtures |
| Update impact: changed files, systems affected through dependencies, security/economy/reference diff against a git revision | done (0.5.0) | tests with a git baseline |
| Reduce `unprotected-datastore-call` noise (follow callbacks registered in tables) | partial (0.7.0), local tables and resolved imports | regression fixtures pass, 61-game re-run pending |
| Read `.rbxmx` and `.rbxlx` place/model XML for UI and parts | done (0.7.0), optional bounded subset | hierarchy, visibility and malformed-input tests |

### P2: advanced

| Item | Status | Notes |
|---|---|---|
| Player swarm: six agents (new, casual, competitive, exploit hunter, free-to-play, advanced), each with its own strategy over the same evidence | done (0.5.0), offline part | Every conclusion links to a finding, a calculation or a journey result. Agents don't "play"; anything that needs a running game is listed as a live test to run |
| Bug hunter workflow: rank suspects, generate scenarios, run live probes when Studio is connected, collect evidence, propose a fix and a regression check, stop for approval before sensitive changes | done (0.5.0) as the `/playermind:security hunt` workflow; no live hunt has been recorded yet | Builds on the live protocol and `verify`. Destructive scenarios only in a throwaway place, never against real DataStores |
| Reusable live test scenarios (shop, inventory, rewards, progression) | partial (0.7.0), numeric leaderstats and inventory count checkpoints | Studio validation pending |
| Gameplay agents that play a Studio playtest, with scenarios from the code, repeats and comparison between versions | done (0.16.0) against a simulated game and the official Luau runtime | No run in Roblox Studio has been recorded yet. Next: jumps, multiplayer and touch input |
| Player agents with written decision rules, measurable goals and decision logs, played through the economy model | done (0.6.0), model only | Problems withheld unless the economy is read with high confidence in a simulator or tycoon: on 25 held-out games every ungated problem came from a misread economy |
| Scan history: snapshots, diff, findings that came back after a fix | done (0.6.0) | tests: identical scans stored once, fixed and returning findings told apart |
| Read the code that applies multipliers and rewards, so agents and economy work on games whose config isn't a plain price table | partial (0.7.0) | the agents' held-out result above is the baseline |

### P3: long term

| Item | Status | Notes |
|---|---|---|
| Retention import: D1/D7/D30, session length, funnel step drop-off from a CSV the creator exports | done (0.7.0) | Opt-in, local only, never invented. Linked to journey milestones by name |
| Analytics connectors | later | Only after the import format is proven |
| Monte Carlo runs for random rewards and variable income | done (0.7.0) for pace variation and independent drop groups | seeded variants compared against exact drop probabilities |

## Results for 0.5.0

Measured on 89 games, see [BENCHMARKS.md](BENCHMARKS.md#050-run-on-18-december-2026-node-v22235-intel-xeon-21-ghz-4-cores). On 25 games held out until the code was frozen, 3 of 6 new findings were correct (security 3 of 4, economy 0 of 2). Planted bugs: 1,486 of 1,486 found on 64 games (596 for the new rules), 0 of 1,546 false alarms. The first run on set 5 showed many false alarms (16 of 41 correct); the fixes are listed in the benchmark, and set 5 can no longer be used as a clean test.

## Measuring it

- Every new rule gets a firing and a quiet project in `test/rules.test.ts`, and planted-bug cases in `scripts/inject.mjs`.
- New rules are scored on first contact against real games that are not in BENCHMARKS.md, and every finding is checked by hand. The numbers go into BENCHMARKS.md whatever they are.
- Speed and summary size are re-measured on the same games.
