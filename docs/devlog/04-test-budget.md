# 04 — Test budget: resizing balance.test and m4.test

`npm run test` ran past the merge gate's 40-minute limit. Two files simulated far more
game-time than the properties they check need.

## Cost model (measured 2026-11-30, this machine, `npx tsx`)

| run | wall |
| --- | --- |
| `runBalance` one seed, 2 years (seeds 0, 1, 2) | 28 s, 32 s, 35 s |
| worker `init`/`tick` one seed, 2 years (seeds 7, 42, 1, 0) | 27 s, 33 s, 30 s, 30 s |

About **15 s per seed-year** either way.

Facts measured from those runs and used to pin seeds:

- `runBalance` seed 1: one death (fire) in year 1, none in year 2.
- worker seed 1, 2 years: one death (life expectancy defined), generation depth 1.
- worker seed 42, 2 years: no death yet (life expectancy is `null`), so not used for the short run.

## Before / after

"Before" timings are estimated from the cost model (sim-years × 15 s). I didn't run the
old files end to end, because each would have taken longer than this step's budget.
"After" timings are measured: each file run alone in the foreground with
`timeout 400 npx vitest run <file>`.

| file | before | after |
| --- | --- | --- |
| `tests/sim/balance.test.ts` | 163 seed-years ≈ **41 min** (50 seeds × 3 years for one death) | 7 seed-years, **87 s** |
| `tests/sim/balance-year-boundary.test.ts` (new) | none | 2 seed-years, **21 s** |
| `tests/sim/m4.test.ts` | 86 sim-years ≈ **21 min** (two 40-year runs + 2 × 3 years) | 4 sim-years, **59 s** |
| `tests/sim/m4-decades.test.ts` (new, opt-in) | none | skipped by default (**2 s**); ≈ 20 min with `--mode decades` |

Assertion counts (the ratchet): balance.test 17 → 18, m4.test 14 → 14.

## What changed and why it is not weaker

- **balance.test**: the reports are computed once in `beforeAll` and shared, so the
  file no longer re-runs the same five seeds for each test. The death-attribution test
  used to need 50 × 3 seed-years to make a death near-certain. Now it is certain:
  the sim is deterministic and seed 1 dies in year 1. Determinism now compares one seed
  run twice (full report equality). It also checks that a seed alone matches the same
  seed inside a multi-seed report.
- **Bug found and fixed**: the old comment said the tally is "not wiped at the year
  boundary", but nothing tested it. `runBalance` took each seed's `deathsByCause`
  from the final year record only, so any earlier year's deaths were lost.
  `balance-year-boundary.test.ts` fails on the old code ("expected 0 to be 1") and
  passes now that `src/sim/balance.ts` sums every year record.
- **m4.test**: one seed (1), two years, run twice. It covers determinism, survival with
  one record per year, a parent-child link in the family tree (depth ≥ 1), life
  expectancy and the age-pyramid sum (now also checked against `population`).

## For a human to decide: the year-40 M4 checks

"3+ generations by year 40" and "survives to year 40 on seeds 42 and 1" really do
need four decades: two 40-year runs take about 20 min. They moved unchanged
(same thresholds) to `tests/sim/m4-decades.test.ts`. That file runs only with:

    npx vitest run --mode decades tests/sim/m4-decades.test.ts

so `npm run test` no longer checks them. Options: run them nightly, run them in
`npm run balance`-style acceptance (the later "M4-M6 acceptance" step), or make the sim
fast enough that they fit back in the gate (M8 targets a headless year under 10 s).

## Still open

`tests/sim/settlement.test.ts` did not finish within a 500 s timeout when run alone. It
covers about 110 sim-years (10- and 40-year disaster runs, and `runBalance` 3 seeds × 2
years run three times). That file is now the long pole for the 10-minute target, so it
is queued as a finding (`manual:e35cc412`) for its own resize step rather than folded into this one.
