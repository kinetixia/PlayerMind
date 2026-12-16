# Benchmarks

Everything here is measured offline with `npm run bench` over the fixtures in `test/fixtures/`. Token counts are **estimates** (about 4 characters per token). They are not counted by a model's tokenizer.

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
- **summary tokens**: the size of PlayerMind's `analyze` output, which is what Claude reads instead.
- **expected mechanics / rules**: checked against hand-written ground truth in `scripts/bench-expected.json`. **other findings** are findings outside that list. They're not automatically wrong, but they're counted so noise stays visible.
- **cold / warm ms**: the first analysis, then a second one with nothing changed. **files reused** counts files served from the cache. The Rojo project file is always re-read on purpose.
- **repeatable**: two runs give the same mechanics and findings.

## Honest reading

- On the small fixtures PlayerMind **does not save tokens**. The summary is about as big as the code, and for `broken` it's bigger. Tiny projects are cheaper to read directly.
- The savings show up with size. On the synthetic 159-file project, the summary stays around 930 tokens against about 21,000 for the source. That's because the summary grows with the number of mechanics and findings, not the number of files.
- The synthetic case is generated filler (copies of plain modules) next to the simulator fixture. Real games have more varied code, so expect a smaller ratio than this.
- Detection was checked against our own fixtures, which we wrote with these detectors in mind. Accuracy on real-world games isn't measured yet.

## Not executed: the Claude-in-the-loop benchmark

The comparison that matters is end to end: give Claude the same question about the same game twice, once with PlayerMind and once without, and measure tokens used, answer correctness against ground truth, and time. We didn't run it here because it needs paid model calls and several real projects. The protocol:

1. Pick 5 or more real Rojo projects of different genres, with a ground-truth list of mechanics and known issues written by someone who knows the game.
2. Ask a fixed set of questions (e.g. "what's the first upgrade and how long does it take a new player to afford it?", "which remotes trust the client?").
3. Run each question 3 times per condition, with a fresh session each time.
4. Record input and output tokens from the API usage fields, wall-clock time and correctness. Report medians and the spread, not just the best run.

## Reproduce

```
npm install
npm run bench
```
