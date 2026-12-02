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

## Round 2 (2026-12-02): the remaining slow files

`settlement.test.ts` did not finish in 500 s alone (queued as `manual:e35cc412`), and
`npm run test` still ran past 40 minutes. Round 2 resizes every file that took over two minutes.

### How it was measured

Every test file (61 after this round) ran with `timeout 300 npx vitest run <file>`. All
passed. To fit the step's time budget they ran **4 at a time** (`xargs -P4`), so those
times are upper bounds. Each file that came near two minutes was then re-timed **alone**,
in the foreground. Sum of all files under that load: **1463 s**. Spread over 6 workers
that is about 4–5 minutes, and no file is longer than 113 s alone. The full
`npm run test -- --minWorkers=1 --maxWorkers=6` run is left to the merge gate, as the
step rules ask.

The "before" column is estimated from the cost model (one settlement year ≈ 12–20 s, one
worker year with founders ≈ 20 s). The old files took far longer than a 300 s timeout,
so they were not run end to end.

| file | before (estimated) | after alone | after, 4 at a time |
| --- | --- | --- | --- |
| `tests/sim/settlement.test.ts` | ~150 settlement-years, **> 500 s measured** (~30 min) | **113 s** | 156 s |
| `tests/sim/balance.test.ts` | 7 seed-years, 87 s (round 1), **138 s** measured today | **78 s** | (121 s before the split) |
| `tests/sim/balance-determinism.test.ts` (new) | in balance.test | **56 s** | none |
| `tests/sim/balance-m3-fields.test.ts` (new) | in settlement.test (18 seed-years, ~4 min) | | 62 s |
| `tests/sim/settlement-registry.test.ts` | 5 settlement-years, 127 s (4 at a time) | **21 s** | 127 s (before) |
| `tests/sim/settlement-fuzz.test.ts` | ~130 settlement-years (~26 min) | **65 s** | 105 s |
| `tests/sim/lifecycle-wiring.test.ts` | ~10 settlement-years (~2.5 min) | **75 s** | 104 s |
| `tests/sim/m4.test.ts` | (round 1) | **75 s** | 106 s |
| `tests/sim/genealogy-fuzz.test.ts` | 115 settlement-years (~25 min) | | 28 s |
| `tests/sim/fuzz-economy.test.ts` | 64 settlement-years (~13 min) | | 30 s |
| `tests/sim/economy.test.ts` | 30 settlement-years (~7 min) | | 5 s |
| `tests/sim/economy-decades.test.ts` (new, opt-in) | none | skipped by default | none |
| `tests/ecology.test.ts` | 8 × 20 worker-years (~50 min) | | 42 s |
| `tests/ui.test.ts` | 13 worker-years (~4.5 min) | | 60 s |
| `tests/food-starvation-fuzz.test.ts` | 4 settlement-years, a `getState()` every tick (~1.5 min) | | 42 s |
| `tests/sim/death-causes.test.ts` | unchanged | | 75 s |
| `tests/lifecycle.test.ts` | unchanged | | 65 s |
| `tests/sim/settlement-fuzz-hunt.test.ts` | unchanged | | 51 s |
| `tests/sim/balance-year-boundary.test.ts` | unchanged | | 29 s |
| `tests/lifecycle.fuzz.test.ts` | unchanged | | 25 s |
| `tests/renderer/iso-fuzz.test.ts` | unchanged | | 22 s |
| every other file (40) | unchanged | | 2–15 s each |

Assertion counts (static `expect(` count, which is what the ratchet checks), before → after:
settlement 115 → 119 (and 13 more in the new balance-m3-fields), settlement-fuzz 21 → 24,
ui 88 → 89, ecology 53 → 54, lifecycle-wiring 24 → 26, genealogy-fuzz 10 → 13,
balance 18 → 19, food-starvation-fuzz 18 → 18, fuzz-economy 25 → 25, economy 96 → 96.
`wololo gate` ratchet: PASS.

### What changed and why it is not weaker

- **Shared runs.** In settlement.test, ui.test, ecology, lifecycle-wiring,
  settlement-registry and genealogy-fuzz, many tests used to re-simulate the same seed.
  Each file now simulates it once and the tests share the result. ui.test saves the
  one-year world once, and every test loads it through the worker's own save/load,
  so each test still starts from an identical fresh world (the tick count is checked).
- **Seeds as separate tests**, each with its seed in the test name. This was done in
  settlement.test, settlement-fuzz and genealogy-fuzz. One seed runs a full year,
  through the year-boundary record and reset; the others run 30–45 days. The sync and
  invariant checks are now made **every day** instead of once a year, so a desync is
  caught on the day it happens.
- **Shorter horizons, each measured and commented where it is used.** Examples: seed 3
  has six disaster types in year 1 (the old run was 10 years). Firewood for seed 11 falls
  by month 10 (was 4 years). The births fixture is rebuilt: the old one (seed 7, 8
  settlers) could never show a birth, because the founding wives are past childbearing age.
- **A dead run removed.** economy.test ticked a settlement for 30 years and never read it.
- **Collapse made explicit.** "The disaster record survives collapse" used to run 40
  years and never checked that the town collapsed. It now forces collapse (a system
  empties the food store) and asserts population 0.
- **Bugs found by the shorter, varied save points (fixed in `src/sim/settlement.ts`).**
  The settlement-fuzz round-trips now load at a different day and minute for each seed.
  That exposed two ways a loaded game diverged from a continuous run:
  (1) the day's construction weather was drawn again after a mid-day load, so the
  weather stream moved; it is now saved (`WorldState.constructionWeather`, optional,
  so older saves still load, with range checks);
  (2) children born during the run got a `NeedsComponent` on load, which they never have
  in a continuous run.
- **balance.test split.** It took 138 s alone today, so its determinism runs moved to
  `balance-determinism.test.ts`, which runs in parallel. balance.test got three new checks
  that were missing: each seed's `survived` equals `population > 0`, `survivedSeeds`
  lists exactly those seeds, and the pinned seed 1 has the death.

### For a human to decide: long-run properties moved out of `npm run test`

- **60-year economy soak** (no NaN, no negative or unbounded stocks after six decades,
  ~12 min). Moved unchanged to `tests/sim/economy-decades.test.ts`. It runs only with
  `npx vitest run --mode decades tests/sim/economy-decades.test.ts`.
  fuzz-economy.test keeps the same checks over one year.
- These still run only in a short form in the gate: the 20-year ecology stability run
  (one shared 20-year run with zero settlers, ~72 s; measured to give the same ecology
  records as with founders) and the year-40 M4 checks (from round 1, in `m4-decades`).

### Still the long pole

settlement.test (113 s alone) is close to the two-minute limit. Most of that time is the
shared two-year run of seed 11 (34 s), which the yearly-record, migrant-intake and
day-by-day sync tests all need. The rest is one full-year determinism re-run (18 s), seed
3's year (20 s) and the births fixture (17 s). If the sim gets slower, split the
determinism and divergence tests into their own file. Under the per-file ratchet, that
file must first gain matching new assertions.

### Re-check (2026-12-02, later the same day)

The two slowest files were re-timed alone in the foreground with
`timeout 300 npx vitest run <file>`: `settlement.test.ts` **103 s** (55 tests pass) and
`balance.test.ts` **75 s** (3 tests pass). Both are under two minutes. `wololo gate`: PASS,
ratchet included. The full `npm run test` timing is left to the merge gate.

### Measured end to end (2026-12-02, evening)

The full done-criterion run, in the foreground, nothing else running:

    timeout 590 npm run test -- --minWorkers=1 --maxWorkers=6

**Exit 0, 162 s wall** (vitest: 160.9 s). 59 files passed and 2 were skipped (the opt-in
`m4-decades` and `economy-decades`). 692 tests passed and 6 were skipped. That is well under
the 10-minute target and the 40-minute gate limit.

Then every one of the 61 files ran **alone**, one after another, in the foreground, with
`timeout 300 npx vitest run <file>`. All 61 exited 0. The slowest is 61 s, so no file is
near two minutes. Wall times include vitest startup, which is about 2 s:

| file | alone |
| --- | --- |
| `tests/sim/settlement.test.ts` | 61 s |
| `tests/lifecycle.test.ts` | 52 s |
| `tests/sim/balance.test.ts` | 51 s |
| `tests/sim/lifecycle-wiring.test.ts` | 48 s |
| `tests/sim/death-causes.test.ts` | 46 s |
| `tests/sim/m4.test.ts` | 43 s |
| `tests/sim/settlement-fuzz.test.ts` | 41 s |
| `tests/sim/balance-determinism.test.ts` | 40 s |
| `tests/sim/balance-m3-fields.test.ts` | 39 s |
| `tests/food-starvation-fuzz.test.ts` | 36 s |
| `tests/ecology.test.ts` | 34 s |
| `tests/sim/settlement-fuzz-hunt.test.ts` | 22 s |
| `tests/sim/fuzz-economy.test.ts` | 20 s |
| `tests/lifecycle.fuzz.test.ts` | 20 s |
| `tests/ui.test.ts` | 19 s |
| `tests/sim/genealogy-fuzz.test.ts` | 19 s |
| `tests/sim/balance-year-boundary.test.ts` | 19 s |
| `tests/renderer/iso-fuzz.test.ts` | 18 s |
| `tests/sim/config.test.ts` | 15 s |
| `tests/sim/settlement-registry.test.ts` | 11 s |
| `tests/determinism.test.ts` | 10 s |
| `tests/pathfind.fuzz.test.ts` | 7 s |
| `tests/worldgen.test.ts` | 7 s |
| `tests/worker/registry.test.ts` | 5 s |
| every other file (37) | 2–5 s each |

Sum of all 61 files run alone: **771 s**. Six workers bring that down to the 162 s above.
