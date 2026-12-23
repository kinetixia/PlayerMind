# Benchmarks

## 0.25.0 mistakes in games it has never seen

Measured on 23 December 2026. Eleven small games were written for this in four rounds, each with mistakes that were listed before the first run. Every game was measured once before anything was tuned on it, 0.24.0 on the same code. Between the rounds the causes were repaired, so each round met a newer state of 0.25.0. The games are used up and not kept.

| Round | Games | Mistakes | 0.24.0 | 0.25.0 as it was then | New false alarms |
|---|---:|---:|---:|---:|---:|
| 1 | 3 | 32 | 3 | 4 | 3 |
| 2 | 3 | 30 | 7 | 11 | 4 |
| 3 | 3 | 28 | 2 | 5 | 0 |
| 4 | 2 | 19 | 7 | 11 | 1 |
| **Together** | **11** | **109** | **19** | **31** | **8** |

- About two of three mistakes in a new game still go unnoticed. The last round was better than the others, but 19 mistakes in two games are too few to call that a trend.
- One of the 28 mistakes in round 3 can't occur while playing. It stays in the count.
- The false alarms were removed after each round. One more game without mistakes was used as a check while tuning and ends with no report. The finished version has no fair number of its own.
- The author of the games also wrote the rules. Games by other people may contain other kinds of mistakes.
- The new rules for reading code gave no report on 195 files of 4 public projects.

## 0.24.0 mistakes in games it has never seen

Measured on 22 December 2026. Four small games were written for this, each with mistakes that were listed before the first run and some code that only looks wrong. Each game was measured once before anything was tuned on it, 0.23.0 on the same code. The games are used up and not kept.

| New game | Mistakes | 0.23.0 | 0.24.0 as it was then |
|---|---:|---:|---:|
| Pizza shop and arena | 40 | 11 | 18 |
| Pets and an obstacle course | 22 | 3 | 5 |
| Racing | 22 | 6 | 7 |
| **Together** | **84** | **20** | **30** |

So about two of three mistakes in a new game still go unnoticed. After each game the rules that could be written safely were added, which is why later games were measured with more rules than earlier ones, and why the finished version has no fair number of its own. Most of what was missed had to do with what the author meant.

Waiting time around one edit with both plugins, before and after, on 4 cores:

| | 0.23.0 | 0.24.0 |
|---|---:|---:|
| 6 scripts | about 9 s | 0.7 to 2.2 s |
| 600 scripts | about 16 s | about 3 s |

## 0.20.0 rehearsal without Studio

Measured on 22 December 2026, Node 22, 4 cores. The game behind the first table was removed after 0.23.0, because the simulator had been improved on it for too long. The next measurement needs a new game with new mistakes.

| In a well-made game of 10 scripts | |
|---|---:|
| Problems reported in the untouched game | 0 |
| Typical mistakes planted one at a time and found | 25 of 25 |
| Lines of code that ran | 95% |
| Time for one run, about 5 minutes of play | 2.7 s |

**The 25 mistakes are not a hit rate for unknown bugs.** The simulator was improved while using this list. It shows which kinds of mistakes a run can see: misspelled names, missing nil checks, wiped and lost saves, exploits, repeated purchases, endless waits and leaks.

As a check on code we didn't write, 20 public Roblox projects from GitLab ran in the sandbox. 18 contain scripts. Many are plugins, templates or school projects, and in most of them little or nothing starts by itself.

| 20 public projects | |
|---|---:|
| Ran to the end | 18 of 18 |
| Reports marked certain or likely | 6, in 2 projects |
| Confirmed by reading the code | 6 |

One project loses a player's whole progress when a data store request fails at the wrong moment. In the same project one script contains a single word that isn't code, and one client script waits forever for something the server never makes. The first pass over these projects also produced false alarms. They led to fixes in the simulator, so a new set would be a fairer test.

The 158 real bug fixes from the section below were not measured again with a rehearsal.

## 0.19.0 bugs that authors fixed themselves

Earlier benchmarks used bugs that we planted. This one starts from the history of 8 public Roblox projects on GitLab. We took 158 commits whose message says that something was fixed and analysed the project before and after each one.

**Version 0.18.0 noticed none of these bugs.** Two findings disappeared with a fix, and both were unrelated. We read about 50 of the changes. Most repair behaviour that can't be judged from code, such as a wrong animation, a missing feature or a number that felt wrong. The rest are slips that can be seen: a function used before it exists, a check that compares a type name with an object, a class that isn't spelled that way.

Eight new rules look for such slips. They run on 8 real bugs, each read at the commit before the fix and at the fix:

| Bugs | Found before the fix, gone after it |
|---|---:|
| Used to write the rules | 6 of 6 |
| Found by the finished rules on their own | 2 of 2 |

These 8 bugs are a selection of what the rules can see, not a hit rate. Measured against all 158 commits, playermind still misses most real bugs. A playtest remains the way to find them. On the current code of 59 public projects (1,460 files) the rules also found slips that nobody has fixed yet, for example a function called before its `local function` line.

Repeat it with `node scripts/real-bugs.mjs`. It downloads the listed commits from GitLab and compares the findings.

## 0.17.0 sight and hearing

These screens and sounds are synthetic, and each contains one planted problem. We designed them ourselves, so the results show that the instruments work, not how often they are right in real games. The Client probe ran in the official Luau runtime against a simulated interface.

| Planted problem, 20 screens each | 0.16.1 | 0.17.0 |
|---|---:|---:|
| Button under an invisible overlay | 0 | 20 |
| Button under the jump button | 0 | 20 |
| Button under Roblox's top bar | 0 | 20 |
| Tiny scaled text | 0 | 20 |
| Sound out of range | 0 | 20 |
| States alike for colour-blind players | 0 | 20 |
| Cropped text | 20 | 20 |
| Clean screens with a false alarm | 0 of 20 | 0 of 20 |

| Other checks | Result |
|---|---:|
| The one button with another colour ranked first of eight | 100% (12.5% by chance) |
| Text contrast verdict on 120 rendered texts, PNG | 119 |
| Text contrast verdict on 120 rendered texts, JPEG | 112, with 5 false alarms and 3 misses |
| Loudness against ffmpeg on 5 signals | within 0.1 LUFS |
| Cue under noise, loop seam and phone speaker verdicts | 100% |

Repeat the first table with `LUAU_BIN=/path/to/luau node scripts/perception-bench.mjs /path/to/built-0.16.1`. The rendered-text and ffmpeg comparisons were one-off checks and are not in the repository.

## 0.14.0 typed callbacks and server decisions

[Overview inputs](bench/tokens-0140.json) · [Paired scans](bench/speed-0140.json) · [Autopilot edits](bench/autopilot-0140.json) · [Shared Luau cases](test/luau-corpus.json)

The same five small project reviews used the following estimated input sizes. Each observation uses characters divided by four, rounded to the nearest token. The first-use rows include initialization and analysis replies, server instructions and the specified schemas. Skill text, model output, repeat questions, caching and billing are excluded.

| Overview workflow | [0.13.0](bench/tokens-0130.json) | 0.14.0 |
|---|---:|---:|
| Without plugin, read all source files | 3,654 | 3,654 |
| Without plugin, read keyword-selected files | 3,493 | 3,493 |
| Already initialized, analyze reply alone | 1,698 | 1,740 |
| First use, only init and analyze schemas loaded | 2,824 | 2,866 |
| First use, core catalog | 6,123 | 6,165 |
| First use, full catalog | 21,435 | 21,477 |

A full catalog costs more than reading these small projects. The two-schema estimate assumes selective loading by the host. With tool-list updates, `PLAYERMIND_TOOLS=auto` starts with three tools at about 306 tokens before refreshes. On the separate synthetic simulator with 150 extra upgrades, keyword-selected files used 5,925, first use with the full catalog 4,375 and the next analysis 427.

Seven synthetic Autopilot steps refreshed 67 of 133 journey/profile pairs. Summed median replies cost about 1,441 tokens for incremental reviews and 4,090 for the previous full matrix and gate. Gate decisions and all recalculated estimates agreed. Catalog costs appear separately in the raw results.

| Median for 1,000 scripts | 0.13.0 | 0.14.0 |
|---|---:|---:|
| Empty cache | 533.33 ms | 561.78 ms |
| Reused analysis | 138.65 ms | 147.08 ms |

Both times increased in this run on Linux x64 and Node 24.22.3. We alternated order across eleven pairs and excluded a warm-up pair. An [earlier run](bench/speed-0140-initial.json) before the multiline write fix measured 490.32 vs 511.43 ms cold and 141.55 vs 144.34 ms warm. Both versions varied between runs. Reproduce with `PLAYERMIND_BENCH_ROUNDS=11 node scripts/speed-bench.mjs /path/to/built-0.13.0 .`.

The five projects matched all 26 expected mechanics and nine expected rule entries, with five additional findings requiring review. The common corpus now contains 40 cases. Separate regressions check that a type check alone cannot authorize a client-supplied amount and that a diagnostic branch cannot protect a subsequent write. Local type checking, 306 engine tests, three scoring tests and release verification passed. These checks do not measure field precision or recall. The [independent evaluation procedure](docs/EVIDENCE.md#independent-evaluation) requires new labeled projects. No paid sessions or live player data were used.

## 0.13.0 callback coverage and model checks

[Text inputs](bench/tokens-0130.json) · [Paired scans](bench/speed-0130.json) · [Earlier run](bench/speed-0130-initial.json) · [Autopilot edits](bench/autopilot-0130.json) · [Shared cases](test/luau-corpus.json)

Values below sum five separate project reviews using identical sources. Context sizes use character count divided by four, rounded per observation. These estimates exclude model output, follow-up conversations, correction work, host caching and billing. Discovery costs depend on how the client exposes tools.

| Overview workflow | 0.12.0 | 0.13.0 |
|---|---:|---:|
| Without plugin, read all source files | 3,654 | 3,654 |
| Without plugin, read keyword-selected files | 3,493 | 3,493 |
| Already initialized, analyze reply alone | 1,568 | 1,698 |
| First use, only init and analyze schemas loaded | 2,694 | 2,824 |
| First use, core catalog | 5,840 | 6,123 |
| First use, full catalog | 21,151 | 21,435 |

The full catalog costs substantially more on these small inputs. Only the two-schema scenario assumes a host that defers unrelated tools. A client with tool-list updates can select `PLAYERMIND_TOOLS=auto` to start at three tools, about 306 estimated tokens. Later refreshes cost extra. The default stays compatible with clients that require a fixed list. For the larger synthetic upgrade fixture, the keyword-selected files totaled 5,925, first use with all schemas 4,375 and the next overview 427. A targeted line search can be cheaper for a single lookup.

Seven synthetic Autopilot steps refreshed 67 out of 133 journey/profile pairs. The summed median reply estimates were 1,441 for Autopilot against 4,090 for the previous full matrix and gate. Gate decisions and all recalculated estimates agreed. This compares workflows, with tool refreshes shown separately in the raw results.

| Median for 1,000 scripts | 0.12.0 | 0.13.0 |
|---|---:|---:|
| Cold | 466.16 ms | 517.69 ms |
| Reused analysis | 142.64 ms | 153.27 ms |

Linux x64 with Node 24.22.3, eleven alternating pairs after a warm-up. The new analysis took longer in this run. An earlier five-pair run before skipping redundant callback work showed 542.58 vs 780.51 ms cold and 146.98 vs 165.79 ms warm. Timing varied across runs for both versions. Reproduce the final comparison with `PLAYERMIND_BENCH_ROUNDS=11 node scripts/speed-bench.mjs /path/to/built-0.12.0 .`.

The five projects matched all 26 expected mechanics and nine expected rule entries, with five additional findings requiring review. The common Luau corpus covers 24 narrow cases. Dedicated checks cover indexed invokes, transitive dependencies, persistence, wallet separation and hand-calculated purchase times. These fixtures cannot estimate field precision, recall or retention. The [evaluation procedure](docs/EVIDENCE.md#independent-evaluation) requires new, independently labeled projects. No paid sessions or live player data were used.

## 0.12.0 evidence-based selection

[Autopilot edits](bench/autopilot-0120.json) · [Source comparisons](bench/tokens-0120.json) · [Scan timings](bench/speed-0120.json)

Across five alternating rounds of seven simulator reviews, 0.12.0 Autopilot refreshed 67 out of 133 possible journey/profile pairs. The release gate and every recalculated estimate matched a full 0.11.2 matrix and gate on the same fixtures. Sums of median reply sizes were 1,441 and 4,090 estimated tokens respectively. Catalog traffic is reported separately. The comparison measures two workflows. It cannot isolate the effect of this update alone.

| Five small projects, independent sessions | Estimated text tokens |
|---|---:|
| Read all sources without playermind | 3,654 |
| Read selected files without playermind | 3,493 |
| Concise analysis only | 1,568 |
| First use with two tool schemas | 2,694 |
| First use with full catalog each time | 21,151 |

These estimates use text length divided by four. The complete catalog can cost much more than reading small projects directly. No model requests, Studio tests or billing API calls were made.

The scan benchmark replicated eight simulator scripts in 125 groups with one Rojo file. Medians of five paired samples after warm-up were 634.09 and 704.95 ms cold, 135.86 and 144.41 ms warm for 0.11.2 and 0.12.0 respectively. The new medians were higher in this run. Timing varied considerably. This benchmark measures indexing and analysis without the Autopilot decision step.

Reproduce with `node scripts/token-bench.mjs --json`, `node scripts/autopilot-bench.mjs <built-0.11.2-directory>` and `node scripts/speed-bench.mjs <built-0.11.2-directory> .`. The timing scripts use synthetic projects and temporary directories. The decision tests use simulated Studio records to check evidence handling.

## 0.11.0 Autopilot

On the simulator fixture, seven successive reviews refreshed 67 of 133 possible journey/profile pairs. The 0.10.0 comparison ran a complete matrix and gate for each step. The new review returned a shorter summary and used a shared scan. It matched the previous gate decision and the level, modeled outcome and time to first item for every refreshed pair. It caught the missing save handler and reported that the warning disappeared after restoration.

| Step | 0.10.0 matrix + gate | 0.11.0 Autopilot | Pairs refreshed | Reply tokens before / after |
|---|---:|---:|---:|---:|
| Initial scan | 29.32 ms | 18.89 ms | 19 | 586 / 141 |
| No change | 23.17 ms | 12.68 ms | 0 | 586 / 67 |
| Comment in save script | 26.14 ms | 14.70 ms | 5 | 586 / 97 |
| Remove save-on-leave handler | 34.07 ms | 18.38 ms | 8 | 585 / 133 |
| Restore handler | 26.17 ms | 15.46 ms | 8 | 586 / 100 |
| Add sound source | 23.02 ms | 15.40 ms | 8 | 586 / 119 |
| Change shared price | 23.79 ms | 15.00 ms | 19 | 581 / 220 |

Times are medians from five alternating rounds on Linux x64 and Node v24.22.3. The summaries totaled about 877 tokens compared with 4,096 for the more detailed matrix and gate replies. Hook startup, separate schema lists, skill text, model output and client overhead are excluded. [Raw measurements](bench/autopilot-0110.json)

### With and without playermind

| Context estimate across five small projects | No plugin | 0.10.0 | 0.11.0 |
|---|---:|---:|---:|
| Project overviews | 3,492 selected / 3,653 all | 1,521 | 1,521 |
| First use with two deferred schemas | 3,492 selected / 3,653 all | 2,647 | 2,647 |
| First use with the full catalog for each project | 3,492 selected / 3,653 all | 20,283 | 21,069 |
| Five stat lookups | 70 exact / 432 literal | 86 | 86 |

The full catalog grew from 3,702 to 3,859 estimated tokens. Optional adaptive discovery starts with three tools at 299 tokens. Subsequent catalog sizes ranged from 637 to 1,877 in the simulator workflow. A host that inserts every changed catalog into the conversation can spend more overall. The initial catalog alone cannot perform a full project analysis. Core and Studio remain at 804 and 2,061. The estimates use text length divided by four. They do not measure billed tokens or model quality. [Raw token data](bench/tokens-0110.json)

All 235 offline tests passed. A temporary copy of the 0.10.0 launcher installed the local runtime, ran Autopilot twice, listed 29 tools and rolled back. The tests exercised the hook process and real stdio messages with simulated events. Claude Code skill selection, Roblox Studio and remote delivery were outside the tests.

Run `npm test` and `npm run bench`. Use `node scripts/autopilot-bench.mjs /path/to/trusted/0.10.0` to repeat the workflow comparison with a prior build. Without the path, `npm run bench:autopilot` compares both workflows on the current build.

## 0.10.0 local benchmarks (20 December 2026)

### Context with and without playermind

These are estimates of text entering context. We measured UTF-16 code units divided by four and rounded after aggregation. No model calls, image token estimates, repeated context reads, billing data or answer-quality measurements are included.

| Workload | Without plugin | 0.9.0 | 0.10.0 |
|---|---:|---:|---:|
| Five project overviews | 3,492 selected / 3,653 all | 1,521 | 1,521 |
| Same projects, first use with two deferred schemas | 3,492 selected / 3,653 all | 2,647 | 2,647 |
| Same projects, first use with core catalog | 3,492 selected / 3,653 all | 5,793 | 5,793 |
| Same projects, first use with Studio catalog | 3,492 selected / 3,653 all | unavailable | 12,077 |
| Same projects, first use with all schemas | 3,492 selected / 3,653 all | 19,037 | 20,283 |
| Simulator plus 150 helper modules, overview | 1,460 selected / 22,340 all | 388 | 388 |
| Simulator plus 150 upgrade modules, overview | 5,925 selected / 5,925 all | 391 | 391 |
| Five precise stat lookups | 70 exact / 432 literal | 86 | 86 |
| 67 replies across five scripted sessions | no equivalent | 11,573 | 11,574 |

An overview after setup used **56.5% less text** than reading selected files across the five fixtures. All 26 expected mechanics, five classifications and five stat locations matched. The summaries omit source details and may require follow-up. A precise search is still cheaper when the exact assignment is known. Loading all schemas separately in each fresh session costs substantially more than reading these small projects. First use includes init, analyze, server instructions and the specified schemas. The two optional slash commands add about 260 tokens per project if both are loaded verbatim.

The full catalog grew from 3,453 to 3,702 estimated tokens. Core still takes 804 and the new 15-tool Studio catalog takes 2,061. The 67 replies cover the previous offline workflow with 25 experiments, no tool errors and no Senses calls. [Raw token counts](bench/tokens-0100.json) · [Same-call and runtime samples](bench/local-0100.json)

### Senses

Seven warm measurements per preset following one untimed call. Both budgets run the same analysis. The presets run sequentially, so timing differences include warm-up and machine load. The tests used real local MCP handlers with synthetic inputs. They did not run Claude Opus, Claude Sonnet or Roblox Studio.

| Synthetic capture | Opus reply | Sonnet reply | Median elapsed across the two presets |
|---|---:|---:|---:|
| 96 UI controls, 16 audio sources | 224 tokens | 144 tokens | 1.02–2.29 ms |
| Difference between two 1920 × 1080 frames | 79 | 80 | 92.89–117.84 ms |
| Single 1920 × 1080 frame with optional preview | 58 plus image | 59 plus image | 56.42–68.41 ms |
| 10 seconds, stereo 48 kHz PCM16 | 52 | 53 | 12.40–12.83 ms |

Both budgets reported 10 text overflows and two muted sources. The raw snapshot as compact JSON takes about 954 tokens. File imports need only 8–9 tokens of arguments. Live transfer is more expensive. The Client probe reply itself takes about 1,111 tokens. Calling Studio with that code, receiving the JSON, then forwarding it to Senses (about 961 argument tokens here) adds further context. Reuse the probe and avoid duplicate captures. This is a measurement of data volume, with no implied savings for live sessions.

Both comparisons found the expected 16,000 changed pixels. The sound trigger at 250 ms fell inside the window starting at 240 ms. Separately, a locally generated portrait PNG and a WAV with a 300 ms delay were read through the CLI. A mock tree under Lua 5.4 exercised the Client template, including clipping, sample timing and caps. The mock cannot validate Roblox properties, actual routing or MCP access. [Raw Senses samples](bench/senses-0100.json)

### Runtime and release checks

Same Linux x64 host, Node v24.22.3, Intel Xeon Platinum 8573C. Medians from five alternating rounds on each version, seven for economy. The prior build is `61b6c33`. Counts and checksums matched. These are local observations with overlapping ranges. The 1,000-item shop took longer in this run.

| Workload | 0.9.0 | 0.10.0 |
|---|---:|---:|
| 1,000 scripts, cold / warm | 817 / 149 ms | 748 / 127 ms |
| 5,000 scripts, cold / warm | 2,908 / 783 ms | 2,877 / 689 ms |
| 5,000 scripts, peak RSS | 316 MiB | 299 MiB |
| Verify 8 offline experiments | 46 ms | 44 ms |
| 1,000 shop items, 10 profiles | 6.20 ms | 7.46 ms |
| 5,000 shop items, 10 profiles | 25.30 ms | 24.51 ms |

All 219 local tests passed. A copy of the 0.9.0 launcher installed the 0.10.0 runtime from local files, listed 28 tools, ran the 19-pair matrix and rolled back. Marketplace delivery and live play were outside the test. Reproduce the offline workloads with `npm test`, `npm run bench`, `npm run bench:senses` and the scale, verify and economy scripts listed below.

## 0.9.0 local benchmarks (20 December 2026)

### playermind versus direct reads

For the five small projects, the short MCP analysis replies used an estimated **1,521 tokens** in total. Reading the selected files took 3,492 and reading all files took 3,653. A first session that loads every tool definition can still use substantially more context. The two large cases are synthetic and are excluded from the five-project total.

| Project | No plugin, read all | No plugin, selected files | Analyze only | First use, 2 schemas | First use, core | First use, all 27 |
|---|---:|---:|---:|---:|---:|---:|
| Simulator | 1,460 | 1,460 | 388 | 614 | 1,243 | 3,892 |
| Tycoon | 680 | 680 | 309 | 534 | 1,163 | 3,812 |
| Obby | 498 | 417 | 213 | 437 | 1,067 | 3,715 |
| Rounds | 597 | 597 | 350 | 576 | 1,205 | 3,854 |
| Broken | 419 | 339 | 262 | 486 | 1,116 | 3,764 |
| Five independent projects | 3,653 | 3,492 | 1,521 | 2,647 | 5,793 | 19,037 |
| Simulator + 150 utility modules | 22,340 | 1,460 | 388 | 614 | 1,243 | 3,892 |
| Simulator + 150 upgrade modules | 5,925 | 5,925 | 391 | 616 | 1,246 | 3,894 |

All five game types, 26 expected mechanics and the five stat assignments were checked against fixture data. Five precise assignment searches needed about 70 tokens, literal name searches needed 432 and five short MCP queries needed 86. Prefer a precise search when you already know the syntax. For a systems overview, use the short form and request full evidence as needed.

The same [offline protocol](#with-and-without-playermind) measures relative file paths and source text against actual MCP text. First use includes init, analyze, instructions and tool definitions. Core mode exposes seven tools. The two-schema scenario estimates deferred loading by a client. The two optional slash command files together add about 260 tokens if both are included verbatim. Each count divides the raw text length by four and rounds once. These are context estimates. They exclude model prompts, output, repeated input, cache pricing and client-specific formatting. There was no paid model run or answer-quality comparison. [Raw token measurements](bench/tokens-090.json)

### Comparing the same tool calls

| Context estimate | 0.8.0 | 0.9.0 |
|---|---:|---:|
| Five project overviews | 3,691 | 1,521 |
| Full catalog | 4,436 | 3,453 |
| Core catalog | unavailable | 804 |
| 67 replies across five scripted MCP sessions | 24,147 | 11,573 |

The 67 replies shrank by 52.1% with the new default formatting. They include initialization, analysis, journeys, experiments and verification. Both sessions used the same calls, returned no tool errors and repeated the same 25 experiments. The catalog is counted separately. Requesting expanded details or performing extra follow-up calls increases the total.

### Runtime and memory

Compared with 0.8.0 (`e2f213e`) using Linux x64 and Node v24.22.3 on an Intel Xeon Platinum 8573C. Medians and ranges from five alternating rounds per version, seven for economy. The percentage is the change relative to the prior median. The scale fixtures, verification workload and shop model are described under 0.8.0 below. [Raw times, memory and per-call text lengths](bench/local-090.json)

| Workload | 0.8.0 | 0.9.0 | Change |
|---|---:|---:|---:|
| 19 pairs, saved runs vs matrix preview | 736.55 ms (377.07–1,105.58) | 48.24 ms (23.92–107.68) | -93.5% |
| 1,000 shop items, 10 profiles | 16.24 ms (10.75–46.93) | 12.18 ms (6.93–22.2) | -25.0% |
| 5,000 shop items, 10 profiles | 54.01 ms (38.58–85.87) | 59.67 ms (37.63–85.54) | +10.5% |
| 1,000 scripts, cold | 870 ms (816–1,069) | 880 ms (761–994) | +1.1% |
| 1,000 scripts, warm | 154 ms (132–212) | 161 ms (124–175) | +4.5% |
| 1,000 scripts, peak RSS | 140 MiB (121–162) | 136 MiB (126–152) | -2.9% |
| 5,000 scripts, cold | 3,508 ms (3,057–3,644) | 3,461 ms (2,835–3,591) | -1.3% |
| 5,000 scripts, warm | 1,001 ms (943–1,270) | 935 ms (790–1,071) | -6.6% |
| 5,000 scripts, peak RSS | 332 MiB (297–397) | 302 MiB (297–333) | -9.0% |
| Verify 8 offline experiments | 49 ms (47–411) | 56 ms (52–88) | +14.3% |

The first row compares **two workflows** on a fresh simulator fixture. One saves 19 individual experiments and memory entries. The other computes an unsaved preview from one scan. Journey, profile, level, estimate and time to first purchase matched for every pair in all five rounds. Only the saved workflow creates new experiment records. Neither ran creator commands or Studio. The matrix also covered 64 recommended pairs across five fixtures in a separate check.

The 1,000-script scans, verification and larger shop were slower in these runs. The ranges overlap and the shop algorithm was unchanged. These measurements do not establish a general engine speedup. Mechanic and finding counts matched on both scale sizes and shop checksums matched on both item counts.

### Checks and reproduction

All 200 tests passed, including 15 new ones. The 0.8.0 standalone launcher installed the 0.9.0 runtime from a local copy of the release, ran the matrix, loaded 27 MCP tools and rolled back offline. The test used a temporary home and game. Live Roblox Studio and Marketplace update delivery were outside the test.

```sh
npm run typecheck
npm test
npm run bench
node scripts/token-bench.mjs --json
node scripts/matrix-bench.mjs /path/to/trusted/0.8.0
node scripts/economy-bench.mjs
node scripts/scale.mjs test/fixtures/simulator 1000 5000
node scripts/verify-bench.mjs
node scripts/simulate.mjs test/fixtures/simulator test/fixtures/tycoon test/fixtures/obby test/fixtures/rounds test/fixtures/broken
```

## 0.8.0 local benchmarks (20 December 2026)

Compared with 0.7.0 (`7bf95de`) on Linux x64, Node v24.22.3 and an Intel Xeon Platinum 8573C. The container could see three logical CPUs and had a two-CPU quota. Both versions ran locally on bundled fixtures and synthetic data. See [measurements for each run](bench/local-080.json).

### With and without playermind

**The smallest projects can be cheaper to read directly.** On five small fixtures the rendered `analyze` replies used about 3,691 tokens in total, versus 3,653 for reading every source file and 3,492 for selective reads. The result changes when a project contains many relevant files. On the synthetic simulator with 150 upgrade modules the overview used about 998 tokens versus 5,925 for either reading strategy. This is a systems overview. It does not enumerate every individual price.

These numbers estimate context from text lengths, rounded once per measurement at four UTF-16 code units per token. This is an offline retrieval benchmark. It measures neither billed Claude usage nor the accuracy of generated answers. See [raw text lengths and estimated tokens](bench/tokens-080.json). The two synthetic projects are separate from the five-fixture totals.

| Project | No plugin, read all | No plugin, search then read | MCP analyze only | First use, 2 tools | First use, 26 tools |
|---|---:|---:|---:|---:|---:|
| Simulator | 1,460 | 1,460 | 987 | 1,438 | 5,629 |
| Tycoon | 680 | 680 | 791 | 1,241 | 5,431 |
| Obby | 498 | 417 | 422 | 872 | 5,062 |
| Rounds | 597 | 597 | 656 | 1,108 | 5,298 |
| Broken | 419 | 339 | 836 | 1,286 | 5,477 |
| Five independent projects, total | 3,653 | 3,492 | 3,691 | 5,945 | 26,897 |
| Simulator + 150 utility modules (synthetic) | 22,340 | 1,460 | 988 | 1,441 | 5,631 |
| Simulator + 150 upgrade modules (synthetic) | 5,925 | 5,925 | 998 | 1,450 | 5,640 |

- **No plugin.** The script independently reads the bundled Lua, Luau and Rojo project files, including their relative paths. The selective strategy reads the Rojo project plus files whose contents match a fixed vocabulary of game systems. It charges for each path and file once. It may miss relevant code. Neither strategy uses the plugin index to choose files.
- **playermind.** The benchmark uses the actual MCP handler, including the static findings in `analyze`. It checks all five game types and 26 expected mechanic names in the returned text. Older fixture tables measured only the shorter internal index summary. The overview and raw source contain different levels of detail.
- **First use.** Both scenarios count `init`, `analyze`, server instructions and a serialised tool list once per project. Two selected schemas use about 246 tokens. All 26 use about 4,436. The client decides which tools to load and how to represent them. If both slash command files are also included verbatim, allow about 607 more tokens. An already-loaded server can reuse its context.
- **Excluded.** Model prompts, common built-in tools, command arguments, protocol wrappers, model output, repeated context and cache pricing are outside this comparison. The simulator with extra helpers shows why a full-source baseline alone overstates the advantage. A targeted search skips every generated helper.

#### Finding one named stat

Locate the exact assignment of Coins, Cash, Stage, Wins or Gems in its respective fixture. Compare the output of a case-sensitive text search, a precise `.Name = "…"` search and one `playermind_query` on an indexed project. These are standalone lookup costs. If the evidence is already in context no additional call is necessary. The benchmark checks the file and line against the unique assignment found in the source.

| Five searches | Literal name | Exact assignment | MCP query |
|---|---:|---:|---:|
| Estimated tokens across all five projects | 432 | 70 | 193 |

A precise search is cheaper when the syntax is known. The query also supplies the mechanic type, confidence and source method. Results depend on formatting and on how many times a term occurs.

#### Tracking version changes

Across the same 67 scripted calls on five fixtures the 0.7.0 replies contained 96,519 characters and 0.8.0 contained 96,586 (about 24,130 and 24,147 tokens). The full MCP tool list grew from 24 to 26 tools, or 16,184 to 17,745 characters. Discovery is separate from those 67 responses. The comparison above against direct source access is part of every `npm run bench`.

Run `npm run bench:tokens` for the context tables alone. After building, `node scripts/token-bench.mjs --json` emits machine-readable measurements with no project source. No network access or model API key is needed. The separate end-to-end harness at the end of this document reports provider usage when run with Claude Code.

### Time and memory

Medians and full ranges, alternating version order and using fresh Node processes. The last column is the change relative to 0.7.0. Negative numbers indicate lower time or memory.

| Workload | 0.7.0 | 0.8.0 | Change |
|---|---:|---:|---:|
| 1,000 shop items, 10 profiles | 31.45 ms (25.97–34.91) | 7.4 ms (7.03–11.12) | -76.5% |
| 5,000 shop items, 10 profiles | 471.9 ms (446.98–519.57) | 27.29 ms (25.76–28.98) | -94.2% |
| 1,000 scripts, cold | 825 ms (707–968) | 796 ms (741–1,043) | -3.5% |
| 1,000 scripts, warm | 205 ms (160–209) | 164 ms (140–216) | -20.0% |
| 1,000 scripts, peak RSS | 144 MiB (138–158) | 155 MiB (135–164) | +7.6% |
| 5,000 scripts, cold | 3,205 ms (3,060–3,744) | 3,233 ms (2,863–3,778) | +0.9% |
| 5,000 scripts, warm | 931 ms (806–1,067) | 856 ms (670–1,045) | -8.1% |
| 5,000 scripts, peak RSS | 315 MiB (301–359) | 310 MiB (297–372) | -1.6% |
| Verify 8 offline experiments | 53 ms (52–59) | 51 ms (42–54) | -3.8% |

The shop benchmark ran seven times per version after a 100-item warmup in each process. It times the economy calculation for ten profiles with fixed income gains. The 5,000-item case took about 1/17 of its previous time. The checksum covers profile strategy results, item gains, payback times and whether a better alternative exists. It matched on both sizes in every run. When several items qualify, the recommended alternative can differ. A separate test checks the recommendation and equal-score ordering against exhaustive comparisons in 80 seeded shops. Shops with multipliers still require dynamic comparisons.

Scale and verification each ran five times per version. Scale builds copies of the simulator scripts and one project file. The two builds returned the same mechanic and finding counts. Each verification repeated all eight experiments with a single scan after a source edit. These timings exclude CLI startup, network access and update installation. The 5,000-script cold scan and 1,000-script peak memory medians increased. The ranges overlap for the scan workloads. Small changes may reflect run-to-run variation.

### Local checks

- Type checking passed. All **185/185** tests passed, including 30 new cases. Standalone update tests used local release copies and a simulated HTTPS transport. They exercised CLI activation, next-session MCP activation, interrupted downloads, corrupted files, repair, cooldown and offline rollback. The public endpoint and the Claude Code Marketplace updater were not exercised.
- All five project types, 26 expected mechanics and nine expected rule matches were correct on the five fixtures. Five other findings fell outside the checklist. All six benchmark rows were repeatable, including the expanded simulator that reused 158/159 files.
- Five isolated MCP sessions completed 67 tool calls with zero tool errors and repeated 25 experiments. No Studio sessions, real player data or external services were used.

### Reproduce locally

Run from the plugin directory with the development dependencies installed. For a baseline, use that version's scale script and pass its trusted local build directory to the 0.8.0 economy and verification scripts as the first argument.

```sh
npm run typecheck
npm test
npm run bench
node scripts/economy-bench.mjs
node scripts/scale.mjs test/fixtures/simulator 1000 5000
node scripts/verify-bench.mjs
node scripts/simulate.mjs test/fixtures/simulator test/fixtures/tycoon test/fixtures/obby test/fixtures/rounds test/fixtures/broken
```

## 0.7.0 local benchmarks (20 December 2026)

Compared with 0.6.0 (`33b1dc4`) on Linux x64, Node v24.22.3, Intel Xeon Platinum 8573C, 3 logical CPUs visible. These results cover the bundled fixtures and synthetic scale tests. No downloaded games, paid model calls, CI runners or Studio sessions were used for this comparison. Historical real-game results follow in separate sections.

### Time and memory

Medians from seven runs per version. Parentheses give the full range. The last column is the percentage decrease relative to the baseline median. See [the raw measurements](bench/local-070.json).

| Workload | 0.6.0 | 0.7.0 | Reduction |
|---|---:|---:|---:|
| 1,000 scripts, cold | 1,259 ms (1,125–1,424) | 960 ms (685–1,228) | 23.7% |
| 1,000 scripts, warm | 310 ms (254–359) | 172 ms (158–204) | 44.5% |
| 1,000 scripts, peak RSS | 159 MiB (137–176) | 133 MiB (127–157) | 16.4% |
| 5,000 scripts, cold | 4,501 ms (3,074–5,372) | 3,625 ms (3,414–4,001) | 19.5% |
| 5,000 scripts, warm | 1,297 ms (981–1,617) | 1,027 ms (869–1,176) | 20.8% |
| 5,000 scripts, peak RSS | 343 MiB (331–355) | 317 MiB (287–353) | 7.6% |
| Verify 8 stale journeys | 156 ms (150–186) | 74 ms (41–110) | 52.6% |
| Analyses per verification | 9 | 1 | 88.9% |

The scale harness copies scripts from the simulator into distinct folders and adds one Rojo project file. Both builds found 18 mechanics and 126 findings at 1,000 scripts, and 18 mechanics and 626 findings at 5,000. Each size starts in a fresh Node process. The first scan forces a rebuild and the second uses the cache. Peak RSS covers both scans. Versions ran sequentially, reversing order on each round. The filesystem cache was left alone. Some timing ranges overlap, so a single run can favour either version.

Verification used the original small simulator fixture in a temporary directory. Each journey ran once, a comment was appended to the config module, and the harness timed `verify` only. Every run repeated eight experiments. Creator commands were disabled. This case measures the benefit of sharing the current scan across offline replays.

### Correctness and coverage

- `npm test` passed **155/155**, including 28 added tests. The baseline passed 126/127 on this machine. Its Git filter regression failed. The same test passes in 0.7.0. Type checking also passed.
- `npm run bench` matched 5/5 expected game types, 26/26 mechanic expectations and 9/9 rule expectations on the five distinct fixtures. There were five additional findings outside that checklist. The checklist does not establish whether those five are correct. All six rows, including the simulator with 150 generated modules, were repeatable. Its second scan reused 158/159 files.
- Synthetic rule checks on those five fixtures detected **121/121** applicable planted defects. All **126/126** applicable controls remained quiet for the target rule. Eight of the 255 cases required a client folder missing from the obby fixture and were excluded. These checks cover known patterns and do not estimate precision on unseen games.
- Five stdio MCP sessions made **67 tool calls with zero errors**, ran **25 experiments** and replayed all 25 after edits. Both applicable price comparisons supported the proposed decrease.
- For a 1% rare reward and 60 independent draws the exact probability is 45.2843%. A fixed-pace forecast of 10,000 sessions with seed 33 gave 44.95%. The minimum draws for 50%, 90% and 95% are 69, 230 and 299.

### Reproduce offline

Use a local build of each revision and run its scale command in turn. Use the 0.7.0 verification harness with each trusted build directory. No API credentials are required. The commands below assume development dependencies are already installed for the test suite.

```sh
npm run typecheck
npm test
npm run bench
node scripts/scale.mjs test/fixtures/simulator 1000 5000
node scripts/verify-bench.mjs
node scripts/verify-bench.mjs ../playermind-0.6.0
node scripts/simulate.mjs test/fixtures/simulator test/fixtures/tycoon test/fixtures/obby test/fixtures/rounds test/fixtures/broken
node scripts/inject.mjs test/fixtures/simulator test/fixtures/tycoon test/fixtures/obby test/fixtures/rounds test/fixtures/broken
```

Token figures in the fixture benchmark are estimates using roughly four characters per token.

## 0.6.0, run on 18 December 2026 (Node v22.23.5, same machine)

### Reproduction of set 6

Set 6 (25 games, held out for 0.5.0) was cloned again from GitHub and analysed with 0.5.0 (`898cd57`) and the version before it (`d42875d`). Result: 18 findings against 13, 6 added and 1 removed, the same as below. The commits are now pinned with every expected finding in `bench/set6.json`:

```
npm run build
node scripts/repro.mjs bench/set6.json            # 25 of 25 games match
```

It fetches each game by commit (hooks off, nothing built or run), analyses a copy without `.git`, and lists any finding that is missing or new. 0.6.0 gives exactly the same findings as 0.5.0 on all 25 games.

Of the 6 findings 0.5.0 added on set 6, 4 were checked again by hand for this release (Codenames-Roblox price and equipped tag, StoneAcademyObby receipt, currents `Unblock`); the verdicts below hold. The other headline numbers (set 5, planted bugs) weren't rerun: their games aren't pinned, and the planted-bug run takes about 1.5 minutes per game.

### Speed

Cold analysis of the 25 set-6 games, two alternating runs per version:

| | total, run 1 / run 2 | median game |
|---|---|---|
| 0.5.0 | 4.54 s / 4.32 s | 109 ms |
| 0.6.0 | 4.52 s / 4.65 s | 116 ms |

Within run-to-run noise in total; the median game is about 7 ms slower (the history snapshot and the inode check on every file read). Warm re-analysis of all 25: 0.94 s.

### Player agents on real games

Before shipping, the agents ran on the 25 held-out games. 13 games had an economy model; the agents reported **39 problems in 8 games**. Each of the 8 economy models was checked by hand, and **in all 8 the prices or earnings behind the problems were misread**: crafting costs, ability energy costs, tycoon pad numbers and a rebirth constant read as shop prices; coin pick-ups in an obby read as clicks per minute; a catalogue read as a shop. No problem held up.

So problems are only shown when the economy was read with high confidence in a simulator or tycoon; otherwise they're kept as leads in the JSON output and the report says why. With that gate: **2 problems in 1 game** (kanbara brainrot: the same catalogue-as-shop misreading as 0.5.0's wrong `content-runs-out`), both wrong. On the simulator fixture, where the economy is known, the agents' timelines were checked by hand against the config.

The agents are a tool for reasoning about your own config (what happens to a player who always buys the cheapest thing, or one who optimises), not a detector of problems in games playermind reads with low confidence. The economy reading is the part to improve.

A check for "one item with several prices" was tried in the exploit tester and removed: 23 hits on 4 games, all wrong (level numbers, crafting recipes).

## 0.5.0, run on 18 December 2026 (Node v22.23.5, Intel Xeon 2.1 GHz, 4 cores)

89 open-source games in three groups. All were read as untrusted data and never executed.

| group | games | scripts | role |
|---|---|---|---|
| known | 36 | 2,310 | sets 3 and 4 above: already used to tune 0.4.0 |
| set 5 | 28 | 1,916 | new to playermind. Scored on first contact, then **used to tune 0.5.0** |
| set 6 | 25 | 1,069 | held out: cloned and analysed only after the 0.5.0 code was frozen |

Every finding that 0.5.0 adds or removes compared with 0.4.x (commit d42875d) was checked by hand against the code. The findings that both versions report, from rules older than 0.5.0, weren't re-scored in this round.

### Headline numbers

| | result |
|---|---|
| New 0.5.0 findings correct on games never seen before (set 6, after code freeze) | **3 of 6 (50%)** |
| of which security (`integrity/*`, `monetization/*`) | **3 of 4** |
| New 0.5.0 findings correct on set 5, first contact (before any tuning) | **16 of 41 (39%)**, 3 not checkable |
| of which security | **16 of 29 (55%)**, but 14 of the 16 are one pattern in one game (`InvokeClient`) |
| Planted bugs for the new rules detected (22 cases, 64 games) | **596 of 596** |
| False alarms on the correct version of the same code | **0 of 716** |
| Planted bugs, all rules (old cases on the same 64 games + new ones) | **1,486 of 1,486** (890 + 596) |
| False alarms, all rules | **0 of 1,546** (0 of 830 + 0 of 716) |
| Tests | 108 of 108 pass |

### First contact on set 5, and what was fixed

The first run of the new code on set 5 reported 41 findings the old version didn't. Hand-checked:

| rule | added | correct | what was wrong |
|---|---|---|---|
| `integrity/server-invokes-client` | 14 | 14 | correct, but one finding per call was too noisy (one game, 14 calls) |
| `integrity/client-decides-trusted-value` | 1 | 1 | pretty-fun-obby: the client sends the teleport pass price |
| `monetization/receipt-not-idempotent` | 3 | 1 | one callback never grants anything; one hands the whole receipt to a helper that deduplicates |
| `integrity/unvalidated-remote-write` | 11 | 0 | lookups tested before use (`local v = VEHICLES[id]; if not v then return end`), `table.find` allow-lists, equality checks, settings (`music = on`), facing direction, admin-only handlers, the same write reported twice |
| `economy/upgrade-adds-nothing` | 6 | 0 | game passes read as in-game prices; multipliers that stack in code; boosts with a timer |
| `economy/content-runs-out` | 2 | 0 | config read with low confidence, items that weren't shop items |
| `economy/dominated-upgrade` | 1 | 0 | a drain per second read as income |
| `economy/dominant-strategy` | 3 | n/a | can't be checked without knowing how multipliers combine in code |

On the 36 known games, the first run added 22 findings, of which 2 were correct (farming-game: the client sends the price of a shop item; IslanFarm: two animals earn less than a cheaper fish, which is right on the config and may not matter if they're in different zones). The 20 wrong ones had the same causes, plus three call chains that jumped to a function with the same name in another file, and an old lexer bug: `type(x)` was never counted as a type check because `type` was read as a keyword. One correct finding was lost (EternalWinter `DropItem` quantity) because the chain picked a global function instead of the module's.

What changed after that:

- Calls resolve more strictly: a bare `f()` never leaves its file, `Module.f()` through a `require` alias means the module's member, and a function defined in the file but not reported as a sink stops the search instead of matching another file.
- A client value counts as checked when it's used as a table key in a condition, passed to a call in a condition, compared with a fixed value, or when a lookup made with it is tested before use.
- The player's own settings, per-frame input (facing, aim, mouse) and admin-gated handlers aren't reported as unchecked writes.
- Rate limits like `limiter:allow(player)`, `allow(player, "Rebirth")` count as cooldowns, and only currency fields count as rewards.
- `InvokeClient` is one finding per file. Receipts are only checked when the callback itself grants, and `PurchaseId` inside an interpolated string counts.
- Economy: "adds nothing" and "dominant strategy" are no longer findings (they stay in `/playermind:economy` as calculations). "Dominated" only compares flat income between items with different names. "Content runs out" needs a high-confidence config with at least 3 items that do something. Prices under GamePasses/Products/Boosts or in a monetization file are Robux. A drain per second isn't income, and price-growth constants (`COST_SCALE`, `REBIRTH_COST_MULTIPLIER`) aren't prices.

After the fixes, on the same games: known 36 games 36 findings (old version 34; +2 above, both correct, 0 lost). Set 5: 39 findings (old 29): 8 `InvokeClient` (one per file), the pass price, the receipt, all correct; 1 new progression wall (shop-city: "Bakery" after a `LEVEL_UP_COST` constant) that is wrong; and 1 old false alarm gone (StarPets `RF_Admin`, which is admin-gated). **This is tuned on set 5, so it is not the headline.**

### Held-out set 6

Cloned after the code was frozen and run once. 0.5.0 reports 18 findings against 13 for the old version: 6 added, 1 removed.

| finding | verdict |
|---|---|
| Codenames-Roblox: `DataService.Client:BuyItem` takes the price from the client (Knit method, read as a remote since 0.5.0) | correct: a cost of 0 or less buys anything |
| Codenames-Roblox: the same handler saves the client's `itemName` as the equipped tag with no check | correct: any tag can be equipped without owning it |
| StoneAcademyObby: `ProcessReceipt` grants without remembering `PurchaseId` | correct (low severity) |
| currents: `SocialService.Client:Unblock` lets the client pick which entry of its own block list is removed | wrong in practice: harmless |
| kanbara brainrot: "everything is bought within 3 min" | wrong: the catalogue isn't a shop list in this game |
| needoh: "first upgrade takes too long" on `BASE_REBIRTH_COST` (it replaces an old "progression wall" on the same constant) | wrong: a rebirth cost isn't an upgrade, in both versions |

### Planted bugs for the new rules

`scripts/inject.mjs` (tier `v0.5`) adds one bug or one correct version of the same code to a copy of each game: a client amount written into a data table, a value passed through two modules into a write (and the same with a check in the second module), a receipt without `PurchaseId`, a receipt that grants when the player left, `InvokeClient` on the server, an admin remote with and without a permission check, a handler without the player parameter, `FireServer(LocalPlayer, ...)`, a LocalScript writing leaderstats, a client-sent price, and correct controls for settings and tested lookups. 596 of 596 bugs were found and 0 of 716 correct versions were flagged on 64 games (44 bug and 52 control cases couldn't run because the game has no server or client folder).

These cases were written by the same person as the rules, so they show the rules do what they say on realistic code inside real games. They don't show how often real games contain these bugs.

### Speed

Cold analysis on all 89 games, both versions on the same machine, two alternating runs each (median of the per-game times; total for all games):

| | old (d42875d) | 0.5.0 |
|---|---|---|
| Median per game, run 1 / run 2 | 133 ms / 127 ms | 131 ms / 135 ms |
| Slowest game, run 1 / run 2 | 1.53 s / 1.64 s | 1.68 s / 1.77 s |
| All 89 games, run 1 / run 2 | 18.0 s / 17.5 s | 19.0 s / 19.7 s |

0.5.0 is about 6 to 12% slower in total, from the per-function summaries and the extra rules. The median game is within noise. Function summaries are cached with the rest of each file's analysis, so warm runs don't redo them.

### Games in sets 5 and 6

Set 5: Brixxou/gros-bebe-tycoon, CondrusArsen/arcane-orchard-rpg, DLinacre/slime-factory-tycoon, HBaris/SantiyeTycoon, JermaineN/steal-a-ghost, Leo-Y-Zhang/PitLaneTycoon, Patch-The-Dev/pro-wrestling-leagues, PenguinDevs/PetBattles, Shukhaadnan/steal-a-pet-2, SlimeySnufs/BuildAPizzeria, TheRobberPanda/build-a-tower, braunsvaldis11-star/shop-city-tycoon, chillinturt/JoJoStandLegacy, devrafcks/steal-a-boo, dirtyroch/backyard-smokeout, invictorrr/BrainrotKickSimulator, itwillystyle/build-a-startup, jvsousalima/pixel-soul-legends, kathishah/asura-hunt, lukedunwoody/inflate-every-second, mailbvandongen-eng/world-martial-arts-tycoon, mwklein/roblox-cheese-puff-obby, qutaibahq8-source/StarPets, sleepy-classic/pixel-factory-tycoon, sleepy-classic/relic-rush, stevehetzl/pretty-fun-obby, ycw0412-glitch/egg-sand-escape, zqh7y/CoinsHatcher.

Set 6: DinHill/BaseGame, Edimarf09/Dragon-Nest-Tycoon, EngineGames-Development/CircuitVerse-Roblox, HBaris/drone-simulation, KhalidBA23/Sovereign-Dust-to-Dominion, Nurzhan-Zhumabekov/jujutsu-kaisen, Patch-The-Dev/gun-runner, RifkiFahrezi86/StoneAcademyObby, Viiridiz/Codenames-Roblox, ddmelo0104/roblox-rpg-game, dr4wn/currents, jh2g/ArcHive-Inc, kanbara12/roblox-brainrot-01-kanbara12-v3, kejuaja/roblox-brainrot, mcallisterganen-dotcom/AuraFarmObby, przduchu/roblox-obby, puchkovs/rb_game, rayner178/data-pipeline-tycoon, santeluca-source/regno-arcano, seanbud/Bloxero, stormr-doteth/ColorMatchGame, suadalam/arcteryx-beading-tycoon, thetaism/needoh-game, uwponcel/vending-empire, zuhairadnansutrisno2502-lab/LogisticsEmpire.

The next clean test needs games that appear in none of these lists or the tables below.

### What this does and doesn't show

- On games it hadn't seen, about half of what 0.5.0 adds is right (3 of 6 on set 6). The new security checks did better than the economy ones: 3 of 4 against 0 of 2.
- The economy findings are the weakest part of 0.5.0. Most of the economy work now shows up as calculations in `/playermind:economy`, where the assumptions sit next to the numbers, instead of as findings.
- Nothing here was reproduced in a running game. Every security finding is a reading of the code; the `/playermind:security hunt` workflow is how one gets confirmed in Studio.
- The Claude-with-and-without-the-plugin comparison still hasn't run (it needs an API key).

## Run on 16 December 2026 (Node v22.23.5, linux-x64)

| fixture | source files | source tokens (est.) | summary tokens (est.) | game type right | expected mechanics found | expected rules fired | other findings | cold ms | warm ms | files reused (warm) | repeatable |
|---|---|---|---|---|---|---|---|---|---|---|---|
| simulator | 9 | 1391 | 930 | yes (simulator) | 10/10 | n/a | 0 | 41 | 12 | 8/9 | yes |
| tycoon | 4 | 648 | 625 | yes (tycoon) | 4/4 | 2/2 | 1 | 11 | 10 | 3/4 | yes |
| obby | 3 | 476 | 389 | yes (obby) | 4/4 | n/a | 0 | 10 | 9 | 2/3 | yes |
| rounds | 4 | 567 | 467 | yes (round-based) | 6/6 | 2/2 | 1 | 10 | 10 | 3/4 | yes |
| broken | 4 | 372 | 495 | yes (unknown) | 2/2 | 5/5 | 3 | 12 | 10 | 3/4 | yes |
| simulator+150 (synthetic) | 159 | 21098 | 931 | yes (simulator) | 10/10 | n/a | 0 | 73 | 22 | 158/159 | yes |

## What the columns mean

- **source tokens**: what Claude would read if it opened every scanned file.
- **summary tokens**: the size of playermind's `analyze` output, which is what Claude reads instead.
- **expected mechanics / rules**: checked against hand-written ground truth in `scripts/bench-expected.json`. **other findings** are findings outside that list. They're not automatically wrong, but they're counted so noise stays visible.
- **cold / warm ms**: the first analysis, then a second one with nothing changed. **files reused** counts files served from the cache. The Rojo project file is always re-read on purpose.
- **repeatable**: two runs give the same mechanics and findings.

## Honest reading

- On the small fixtures playermind **does not save tokens**. The summary is about as big as the code, and for `broken` it's bigger. Tiny projects are cheaper to read directly.
- The savings show up with size. On the synthetic 159-file project, the summary stays around 930 tokens against about 21,000 for the source. That's because the summary grows with the number of mechanics and findings, not the number of files.
- The synthetic case is generated filler (copies of plain modules) next to the simulator fixture. Real games have more varied code, so expect a smaller ratio than this.
- Detection on the fixtures was checked against fixtures we wrote with these detectors in mind. For real games, see the next section.

## Unreleased changes vs 0.4.0, run on 17 December 2026 (same 61 games, same machine)

Both versions were run on the same games in the same session. Timings are the mean of two full runs of `scripts/simulate.mjs` per version.

| | 0.4.0 | now |
|---|---|---|
| Findings on the 61 games | 108 | **67** |
| of which `data/unprotected-datastore-call` | 63 | **20** (merged per function, or `pcall` in every caller) |
| Security findings (`integrity/*`) | 14 | 16 (the 2 new ones are a hotbar remote in EternalWinter, checked by hand and real) |
| New findings from the race and NaN rules | | 0 (no false alarms; the patterns don't occur in these games) |
| Planted bugs detected | 830 / 830 | **830 / 830** |
| Correct version stays quiet | 774 / 774 | **774 / 774** |
| Journeys settled without playing | 116 / 432 | 116 / 431 (one fewer journey: `SprintCostPerSecond` in beacon-nine was stamina, not a price) |
| Economies where item multipliers or income are applied | | 7 of 43 |
| Cold analysis, median | 325 ms | 377 ms (+16%) |
| Warm analysis, median | 98 ms | 100 ms |
| Summary size, median | 1,344 tokens | 1,344 tokens |
| 25,000 scripts (copies of syndicatecity), cold / warm | 174 s / 9.6 s | 187 s / **8.7 s** |
| 25,000 scripts, peak memory | 2.9 GB | **2.6 GB** |

The cold analysis is slower because every file now records its call sites, so a DataStore call can be cleared when all of its callers use `pcall`. Warm runs, which are what you see after the first one, are unchanged. The 0.4.0 warm figure at 25,000 scripts hid a bug: a warm run counted only bytes it re-read against the size cap, so it read files the cold run had skipped. That's fixed, and both runs now stop at the same file.

The end-to-end comparison (Claude Code with and without the plugin on the same questions) now has a harness, `scripts/ab-bench.mjs`. It hasn't been run: it needs an API key. See the last section.

## Real games: 0.4.0, run on 17 December 2026 (Node v22.23.5, Intel Xeon 2.1 GHz, 4 cores)

61 open-source Roblox games from GitHub with 6 to 450 scripts each (4,723 scripts, about 11.9 million tokens of source). They were read as untrusted data and never executed. They come in four sets, so the detectors are never scored only on games they were tuned on:

| set | games | role |
|---|---|---|
| 1 | 13 | tuning: false alarms here were fixed |
| 2 | 12 | holdout: scored once, then fixed |
| 3 | 12 | clean test for 0.3.0: scored on first contact |
| 4 | 24 | clean test for 0.4.0: cloned and analysed only after the code was frozen |

Every finding on sets 2, 3 and 4 was checked by hand against the code.

### Headline numbers

| | result |
|---|---|
| Correct findings on games never seen before (sets 3 + 4, first contact) | **14 of 28 (50%)** |
| Security findings (`integrity/*`) correct, all 61 games, current version | **14 of 14 (100%)** |
| Planted bugs detected (61 games, 15 kinds) | **830 of 830 (100%)** |
| False alarms on the correct version of the same code | **0 of 774 (0%)** |
| Journeys settled (pass or fail) without playing | **116 of 432 (27%)**, up from 21% in 0.3.0 |
| Journeys about the economy settled | **69 of 93 (74%)** |
| Pass verdicts from code contracts confirmed by hand | **12 of 12** checked |
| Games with an economy model playermind could compute | **33 of 61 (54%)** |
| Analysis time, median / slowest game | **0.25 s / 1.8 s** |
| Re-analysis with nothing changed, median | **0.07 s** |
| Summary size vs. reading every script, median | **95× smaller** (1,369 tokens) |
| Tool calls in simulated sessions / errors | **942 / 0** |

### Accuracy on games never seen before

Set 4 was analysed for the first time after the code was frozen:

| finding | verdict |
|---|---|
| `monetization/product-without-receipt` (kitchen-rush): products are prompted, no `ProcessReceipt` anywhere | correct |
| `data/no-bindtoclose` (super-coin-world): saves on leave, nothing on shutdown | correct |
| `experience/no-onboarding-guidance` ×2: a hypothesis, and there really is no tutorial code | correct as stated |
| `reference/unresolved-require` ×2 (blackout-freight): the targets are `.json` files Rojo syncs as modules | wrong |
| `experience/shop-without-entry-point` (slime-defense): "shop" was inferred from a field called `purchases` | wrong |

4 of 7 correct (57%). Together with set 3's first contact under 0.3.0 (10 of 21), that's **14 of 28 (50%)**.

After set 4 was scored, two fixes followed: Rojo data files (`.json`, `.toml`, `.rbxm`, `.rbxmx`) now count as instances, and handing the server an instance to destroy or move is reported. On set 4 that gives 5 of 6 correct (83%), but it's tuned on that set, so it isn't the headline.

**A hand audit of real exploits.** Two set 4 games (52 server handlers) were read by hand for exploits. One was found: in elomala's Fighting-game, a remote destroys whatever instance the client sends (`project:Destroy()`), so a cheater can delete anything in the map. The frozen version missed it. It's caught now, so first-contact recall on hand-found exploits is 0 of 1, and that one is fixed.

**The current version on all 61 games.** It reports 100 findings. All 14 security findings were checked and are real, among them:

- negative quantities that duplicate items through a helper in another module (EternalWinter `DropItem`, `DestroyItem`);
- a stat upgrade that only checks the upper bound, so a negative number refunds points (EternalWinter `ChangeStatAttribute`);
- remotes where the client picks which player, slot or instance gets changed (EternalWinter, RuRails, Fighting-game).

The weakest rule is still `data/unprotected-datastore-call`. Calls made through backend tables and callbacks are reported as `inferred`/medium because a caller several steps away may protect them.

### Recall: planted bugs

`scripts/inject.mjs` copies a game, plants one bug in a folder Rojo syncs, analyses the copy, then does the same with the correct version of the code. 61 games: 6 basic bugs with 6 controls, and 9 harder bugs with 8 controls. "n/a" means the game has no Rojo project or no folder the bug can go in.

| planted bug | detected | correct version stays quiet |
|---|---|---|
| require of a module that doesn't exist | 52 / 52 | 52 / 52 |
| `GetAsync` without pcall | 56 / 56 | 56 / 56 |
| client value written into server state | 56 / 56 | 56 / 56 |
| reward remote without a cooldown | 56 / 56 | 56 / 56 |
| client fires a remote nobody handles | 53 / 53 | 53 / 53 |
| Discord webhook in a client script | 53 / 53 | 53 / 53 |
| only an upper bound on a cost (a negative refunds) | 56 / 56 | 56 / 56 (full range check) |
| `tonumber` as the only check | 56 / 56 | 56 / 56 (`math.clamp`) |
| client picks whose coins change | 56 / 56 | 56 / 56 (allow-list) |
| handler passed by name | 56 / 56 | 56 / 56 (validated) |
| DataStore helper that's never wrapped in pcall | 56 / 56 | 56 / 56 (`pcall(loadData, player)`) |
| MemoryStore call without pcall | 56 / 56 | 56 / 56 (`HttpService:GetAsync`) |
| no ceiling on a gain | 56 / 56 | 56 / 56 (`math.min`) |
| write through `SetAttribute` | 56 / 56 | 56 / 56 (own validator function) |
| client value written in another module | 56 / 56 | |
| **total** | **830 / 830** | **774 / 774** |

The harder variants copy shapes from real games, but they were written in the same update as the rules that catch them. Read this as "these patterns are covered in every codebase layout tried". It isn't real-world recall: the hand audit above is the honest view of that.

### Journeys settled without playing

| journey | settled | how |
|---|---|---|
| first reward, first upgrade, progression | 69 / 93 (74%) | economy model (level B) |
| session flow (saving and loading) | 26 / 59 (44%) | code contract, or a data rule failing it |
| adversarial (can a client cheat) | 17 / 57 (30%) | code contract, or an integrity rule failing it |
| onboarding, shop, inventory, multiplayer | 4 / 223 (2%) | needs a live Studio test (level C) |

A code-contract pass needs the whole contract in the code: every handler followed, every client argument checked, data loaded, saved on leave and on shutdown. 12 of the 37 contract passes were read by hand (8 on sets 1 to 3, 4 on set 4), and all 12 match the code. Routers like `function(player, ...)` that forward to code playermind can't follow stay inconclusive on purpose.

### Speed, memory and tokens

All 61 games, full simulated sessions (`scripts/simulate.mjs` drives the MCP server the way Claude Code does):

| | min | median | 90th percentile | max |
|---|---|---|---|---|
| cold analyze (ms) | 64 | 251 | 496 | 1,802 |
| warm analyze (ms) | 37 | 68 | 146 | 410 |
| full simulated session (s) | 0.9 | 2.2 | 4.1 | 13.3 |
| server peak memory (MB) | 84 | 134 | 176 | 219 |
| analyze output (tokens, est.) | 263 | 1,369 | 1,743 | 2,270 |

Reading every script in these games would cost about 11.9 million tokens. The 61 summaries come to about 80,000, a median of 95 times smaller per game (9× to 800×). 0.4.0 reads more per file than 0.3.0 (cross-file calls, ranges, targets), so the median cold analysis went from 170 to 249 ms on the same 37 games.

### Scaling

Synthetic projects built by copying the scripts of the largest real game into renamed folders, analysed in a fresh process:

| scripts | cold | warm | peak memory |
|---|---|---|---|
| 1,000 | 2.3 s | 0.2 s | 185 MB |
| 5,000 | 9.4 s | 0.9 s | 514 MB |
| 25,000 (the scanner's cap) | 49.5 s | 3.9 s | 1.9 GB |

No real game tested came close: the largest had 450 scripts. The finding counts in these copies are meaningless (copied relative requires break), so they aren't shown.

### History: 0.3.0 on sets 1 to 3

- Set 3 first contact: 10 of 21 correct (48%). By rule: remote trust 5/5, unhandled remotes 2/3, onboarding hypotheses 3/3, missing requires 0/2, DataStore 0/7, loaded-never-saved 0/1.
- Set 2 first contact: 66 of 85 correct (78%, or 10/26 = 38% without RuRails, which alone had 55 real ones).
- Planted bugs: 207 of 207 detected, 0 of 207 false alarms, 6 basic kinds over 37 games.
- One known miss from that run, a one-sided bound in EternalWinter, is caught by 0.4.0's `client-number-out-of-range`.

### Reproduce

The games aren't bundled (their licences differ). Clone any Rojo games, then:

```
npm run build
node scripts/simulate.mjs path/to/game ... > sim.json
node scripts/inject.mjs path/to/game ... > inject.json
node scripts/scale.mjs path/to/game 1000 5000 25000 > scale.json
```

All three print JSON and delete what they create.

<details><summary>Per game (0.4.0 as frozen before set 4)</summary>

| set | game | scripts | source tokens | summary tokens | game type | findings | journeys settled | cold ms | warm ms | session s | peak MB |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | GrowABrainrot | 27 | 115,714 | 1,431 | simulator (medium) | 0 | 4/9 | 310 | 116 | 3.1 | 143 |
| 1 | Imperium | 103 | 125,992 | 1,449 | round-based (low) | 2 | 1/6 | 244 | 75 | 2.1 | 134 |
| 1 | Traitor | 450 | 375,038 | 1,680 | round-based (low) | 1 | 0/6 | 560 | 196 | 5.3 | 176 |
| 1 | anomaly-grove | 143 | 439,539 | 1,594 | simulator (medium) | 0 | 1/7 | 579 | 66 | 3.0 | 178 |
| 1 | ascendant-mortal | 48 | 74,851 | 901 | unknown (low) | 0 | 0/8 | 168 | 65 | 1.7 | 106 |
| 1 | astral-hatchery | 11 | 11,878 | 1,262 | simulator (high) | 0 | 4/8 | 64 | 37 | 1.3 | 109 |
| 1 | bonk-blocks | 60 | 111,556 | 1,513 | simulator (medium) | 0 | 4/9 | 205 | 53 | 2.0 | 139 |
| 1 | lantai-runtuh | 26 | 30,241 | 999 | round-based (low) | 1 | 3/9 | 103 | 42 | 1.4 | 101 |
| 1 | paint-or-hide | 51 | 50,850 | 881 | round-based (low) | 0 | 1/5 | 159 | 68 | 1.4 | 104 |
| 1 | projet_expedition | 97 | 87,235 | 1,270 | round-based (low) | 1 | 1/6 | 348 | 220 | 5.0 | 119 |
| 1 | skytrail-expedition | 18 | 10,106 | 1,052 | obby (low) | 0 | 3/5 | 74 | 67 | 0.9 | 102 |
| 1 | steal-a-cat | 145 | 273,590 | 1,218 | simulator (medium) | 0 | 1/6 | 444 | 75 | 2.6 | 146 |
| 1 | throw-treats-tame-pets | 373 | 776,346 | 1,633 | simulator (high) | 0 | 3/9 | 886 | 237 | 8.8 | 219 |
| 2 | BeyondCombat | 32 | 454,026 | 904 | round-based (low) | 0 | 0/6 | 190 | 61 | 1.8 | 125 |
| 2 | RuRails | 288 | 267,516 | 1,551 | unknown (low) | 57 | 3/7 | 326 | 147 | 3.7 | 142 |
| 2 | anomaly-vault-heist | 18 | 184,155 | 1,191 | simulator (medium) | 1 | 0/6 | 241 | 64 | 2.1 | 136 |
| 2 | barish-bash | 63 | 105,333 | 1,425 | simulator (low) | 0 | 3/8 | 257 | 76 | 2.5 | 124 |
| 2 | beacon-nine | 35 | 81,173 | 930 | obby (low) | 0 | 2/6 | 202 | 79 | 2.3 | 122 |
| 2 | billionaire-empire | 58 | 102,741 | 1,133 | tycoon (medium) | 0 | 3/8 | 306 | 69 | 2.4 | 138 |
| 2 | bo-kata | 44 | 99,400 | 1,457 | simulator (low) | 0 | 3/8 | 249 | 69 | 2.3 | 151 |
| 2 | gridiron-gm | 93 | 334,439 | 1,153 | round-based (medium) | 0 | 2/7 | 465 | 66 | 3.2 | 181 |
| 2 | polr-roblox | 76 | 170,920 | 692 | round-based (low) | 0 | 0/4 | 240 | 78 | 1.9 | 114 |
| 2 | roblox-hoteltree | 81 | 314,860 | 2,270 | simulator (high) | 9 | 5/9 | 496 | 146 | 5.0 | 160 |
| 2 | survive-your-anime-ideas | 53 | 126,353 | 1,609 | simulator (low) | 0 | 1/8 | 267 | 70 | 2.1 | 138 |
| 2 | walled-city-express-roblox | 44 | 205,194 | 1,369 | round-based (medium) | 0 | 0/6 | 408 | 84 | 2.3 | 144 |
| 3 | Dekkonot_crossroads-rojo | 32 | 9,824 | 843 | unknown (low) | 0 | 2/6 | 69 | 42 | 1.0 | 87 |
| 3 | EclipzeCode_syndicatecity | 137 | 493,350 | 1,980 | tycoon (low) | 5 | 1/6 | 632 | 96 | 3.8 | 174 |
| 3 | LILRINO71_power-punch-simulator | 16 | 14,679 | 1,126 | unknown (low) | 1 | 1/6 | 69 | 50 | 1.0 | 106 |
| 3 | Spook65_Oddworks | 75 | 152,533 | 1,528 | simulator (low) | 0 | 0/6 | 280 | 105 | 2.5 | 121 |
| 3 | Tboy450_Roblox-game | 22 | 106,767 | 1,373 | simulator (high) | 0 | 4/9 | 194 | 49 | 1.9 | 147 |
| 3 | camsr003_EternalWinter | 177 | 231,609 | 2,011 | round-based (low) | 11 | 4/8 | 382 | 69 | 2.6 | 141 |
| 3 | erkanbstn_IslanFarmTycoon.Luaua.Game | 252 | 887,958 | 1,806 | simulator (low) | 0 | 3/9 | 937 | 410 | 13.3 | 209 |
| 3 | hirokyserega-web_roblox-simulator | 55 | 46,781 | 1,517 | simulator (high) | 3 | 3/9 | 124 | 57 | 1.8 | 115 |
| 3 | jiggamang2007-ctrl_BrainRotRoyale | 6 | 15,461 | 828 | round-based (low) | 1 | 0/6 | 116 | 75 | 1.8 | 96 |
| 3 | kron-studio_vibeblox-game | 25 | 34,986 | 1,258 | simulator (low) | 0 | 3/8 | 107 | 47 | 1.4 | 101 |
| 3 | shadowwingnight-pixel_mutant-farm | 26 | 49,086 | 1,185 | tycoon (low) | 0 | 5/9 | 133 | 39 | 1.6 | 110 |
| 3 | yoelthewhale_brickblast-roblox | 52 | 193,758 | 1,879 | tycoon (low) | 0 | 1/9 | 302 | 69 | 2.6 | 150 |
| 4 | Alexey-Stp_roblox-food-thief | 61 | 299,933 | 1,585 | simulator (medium) | 0 | 1/9 | 294 | 99 | 3.4 | 144 |
| 4 | BMarx981_MazeCity | 95 | 315,066 | 1,472 | simulator (high) | 0 | 4/9 | 279 | 55 | 2.3 | 135 |
| 4 | Barenton_keywright | 92 | 308,642 | 545 | round-based (low) | 0 | 0/2 | 263 | 71 | 1.5 | 120 |
| 4 | GlebAvershin_blackout-freight | 54 | 148,776 | 1,471 | round-based (low) | 2 | 3/6 | 314 | 167 | 4.1 | 147 |
| 4 | HappySunChild_confusion | 105 | 67,545 | 263 | unknown (low) | 0 | 0/2 | 156 | 68 | 1.1 | 84 |
| 4 | LuciooF_roblox-farming-game | 81 | 447,072 | 1,902 | simulator (low) | 0 | 1/9 | 470 | 108 | 3.7 | 176 |
| 4 | OGSarah_Nightmare-in-Cassmoor | 54 | 143,382 | 1,033 | simulator (medium) | 0 | 2/6 | 191 | 51 | 1.6 | 123 |
| 4 | SeanAminov_Build-a-Hoard | 50 | 118,562 | 1,254 | tycoon (low) | 0 | 1/7 | 195 | 46 | 1.5 | 124 |
| 4 | adenyadegar_roblox-zombie-survival | 24 | 58,655 | 1,122 | round-based (low) | 0 | 1/8 | 119 | 45 | 1.6 | 118 |
| 4 | adm02o5_glitch-rng | 99 | 1,047,700 | 1,309 | round-based (low) | 0 | 0/8 | 1802 | 73 | 5.9 | 196 |
| 4 | almanzarangel17_bombword-roblox | 8 | 20,250 | 1,086 | round-based (low) | 1 | 0/6 | 97 | 49 | 1.2 | 116 |
| 4 | dig1t_slime-defense | 16 | 16,856 | 697 | round-based (low) | 1 | 0/5 | 91 | 56 | 1.1 | 97 |
| 4 | elomala_Fighting-game | 70 | 81,161 | 664 | unknown (low) | 0 | 0/4 | 244 | 92 | 1.7 | 108 |
| 4 | jblayn_StealALeviathan | 59 | 234,478 | 1,391 | simulator (low) | 0 | 3/8 | 273 | 67 | 2.3 | 136 |
| 4 | laurentsar_baby-foot | 8 | 96,349 | 1,487 | simulator (medium) | 0 | 1/6 | 201 | 57 | 1.5 | 125 |
| 4 | lucasmasen_brainrot-hatchery | 69 | 107,557 | 1,604 | tycoon (medium) | 0 | 4/9 | 301 | 105 | 3.5 | 129 |
| 4 | michaeladeniyi8839_huss-folk-valley | 75 | 315,998 | 1,592 | simulator (low) | 0 | 1/8 | 335 | 61 | 2.2 | 145 |
| 4 | pastadudes_colorando | 119 | 52,709 | 1,234 | round-based (low) | 0 | 2/7 | 157 | 83 | 1.9 | 94 |
| 4 | rgosmano_steal-a-peptide | 73 | 266,840 | 1,743 | simulator (high) | 0 | 1/7 | 359 | 51 | 2.3 | 147 |
| 4 | rgosmano_train-and-throw-toys | 32 | 122,624 | 1,578 | simulator (medium) | 0 | 3/9 | 251 | 61 | 2.3 | 145 |
| 4 | riesswielt_kitchen-rush-roblox | 68 | 165,910 | 1,697 | tycoon (low) | 1 | 6/9 | 373 | 49 | 2.5 | 153 |
| 4 | sharkkkoff_TurboCircuit | 14 | 59,170 | 881 | round-based (low) | 0 | 3/6 | 220 | 67 | 1.8 | 118 |
| 4 | sleepy-classic_pixel-rollers-td | 56 | 165,077 | 1,487 | round-based (low) | 0 | 4/9 | 300 | 66 | 2.6 | 144 |
| 4 | thegamerbay_super-coin-world | 29 | 37,480 | 1,084 | tycoon (medium) | 2 | 0/6 | 110 | 93 | 1.9 | 107 |

</details>

## Not executed: the Claude-in-the-loop benchmark

The comparison that matters is end to end: give Claude the same question about the same game twice, once with playermind and once without, and measure tokens used, answer correctness against ground truth, and time. It hasn't been run yet: it needs paid model API calls. The protocol:

1. Pick 5 or more real Rojo projects of different genres, with a ground-truth list of mechanics and known issues written by someone who knows the game.
2. Ask a fixed set of questions (e.g. "what's the first upgrade and how long does it take a new player to afford it?", "which remotes trust the client?").
3. Run each question 3 times per condition, with a fresh session each time.
4. Record input and output tokens from the API usage fields, wall-clock time and correctness. Report medians and the spread, not just the best run.

`scripts/ab-bench.mjs` runs this protocol. It starts Claude Code in print mode on a fresh copy of each project, once with the plugin and once without, read-only tools only, and records tokens, cost, time and the answer. Each answer is checked automatically against the facts in the task file and written to a CSV for a person to grade.

The JSON output includes per-condition input, output, cache read and cache write medians. `summary.paired` and `summary.byTask` match successful runs by question and repetition. They give the median change from without to with the plugin. Incomplete usage records are left out of token comparisons. Cost comparisons use pairs with both reported costs. Token totals include the cache buckets once each. Costs use the reported USD amount because the buckets can have different prices.

```
export ANTHROPIC_API_KEY=...        # your own key; never commit it
node scripts/ab-bench.mjs --tasks scripts/ab-tasks.example.json --reps 3 --out ab.json
node scripts/ab-bench.mjs --tasks scripts/ab-tasks.example.json --dry-run   # shows the plan, spends nothing
```

## Reproduce

```
npm install
npm run bench
```
