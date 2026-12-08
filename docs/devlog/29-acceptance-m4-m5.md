# 29 — M4 and M5 acceptance after the famine spiral

Follows [28-acceptance-m6-collapse.md](28-acceptance-m6-collapse.md) and
[27-acceptance-m6.md](27-acceptance-m6.md). Doc 27 had M4 life expectancy
failing on the famine crashes (6.7, 11.0 and 8.1 y against a 15–60 y range) and
cheese "unbounded" on seed 6. Doc 28 left M4 at 5 of 8 and M5 at 6 of 8. This
step fixes the sim causes. The judges in `src/sim/balance-report.ts` are
unchanged.

Run: `npm run balance -- --seeds 8 --years 25 --jobs 4`, output in
`out/29-m4m5-8x25.txt` (report JSON `out/29-m4m5-8x25.json`), 504 s. This is the
run size the step asked for. It is below the brief's 50 × 50 and 30-year M5 run,
which is left to the step "Run the balance at brief scale".

## Results

| Criterion | Verdict | Evidence |
| --- | --- | --- |
| M4: plausible age pyramid and life expectancy, 3+ generations | **FAIL: 7 of 8 seeds** (needs >= 90%). **PASS on 7 of 7 seeds alive at year 25** | `out/29-m4m5-8x25.txt`: "M4 lifecycle: FAIL 7/8 seeds plausible at year 25 … 1 seed(s) did not reach year 25; mean living generations 3.0, mean life expectancy 34.5 y". Life expectancy at birth by seed (JSON `m4.lifeExpectancy`): 26.5, 27.9, 44.0, 36.0, 41.5, —, 38.4, 27.0 y. Every seed alive has 3 living generations. The one failing seed is seed 5, which collapsed (see bug 3) |
| M4: life expectancy under famine (doc 27 regression) | **PASS** | Same run: no surviving seed is below 26.5 y (doc 27: 6.7, 11.0, 8.1 y). Infant deaths fell to 67 across all seeds (doc 28: 124) |
| M5: every chain exercised | **PASS: 8 of 8 seeds** | Same run: all 13 chains "exercised in 8/8 seeds", leather→hide and hide+cloth→clothing last, by year 5 |
| M5: no resource stuck at zero or unbounded | **FAIL: 7 of 8 seeds** (needs all) | Same run: "stuck at zero in 0/8" for every resource. Cheese "unbounded in 0/8" and wool "unbounded in 0/8" (doc 27: cheese unbounded on seed 6). Nine resources are "unbounded in 1/8", all on seed 5 (log, plank, charcoal, ironOre, iron, cloth, flour, herbs, clay), the collapsed town (bug 3) |
| M2/M3 regression | **no regression** | Same run: M2 PASS (8/8 survived the first winter, 7/8 lost nobody in year one), M3 PASS (7/8 reached 40, 2795/2795 decisions with a reason) |
| M6 regression | **FAIL: 1 collapsed, 0 recovered** (needs >= 1 of each). Doc 28 had PASS (2 collapsed, 1 recovered) | Same run: "collapsed [5], recovered []". Disasters still PASS 10/10 types. Fewer babies means fewer crashes, so no town fell below half its peak and came back (bug 4) |

## What the balance report prints (8 × 25)

```
seed 5 done: peak 63, end 0, year40 14, winter ok, COLLAPSED
M2 first winter: PASS 100.0% of 8 seeds survived (need >= 70.0%)
M3 growth: PASS 87.5% of 8 seeds reached 40+ (need >= 60.0%)
M4 lifecycle: FAIL 7/8 seeds plausible at year 25 (need >= 90.0%); 1 seed(s) did not reach year 25; mean living generations 3.0, mean life expectancy 34.5 y
M5 economy: FAIL 7/8 seeds exercised every chain within 25 years with no resource stuck at zero or unbounded (need all)
M6 disasters: PASS 10/10 types occurred across 8 seeds x 25 years, below the brief's 50 x 50
M6 collapse and recovery: FAIL 1 collapsed, 0 recovered (need >= 1 of each) — collapsed [5], recovered []
causes of death (all seeds): starvation=58, ... oldAge=0, infant=67, fire=7, disease=125, wolf=3, accident=7
```

Seed 5's 58 starvation deaths are all of the run's starvation. It grew to 63,
held 63 to month 276, then starved: 53 in month 280, 11 in month 283, 0 in month 295 (`monthlyPopulation`).

## The changes

- **Conception is a daily chance** (`data/sim.json` `lifecycle.conceptionChancePerDay`
  0.02, rolled on each day's first tick in `src/sim/lifecycle.ts`). It used to be
  a near-certainty on the first tick a bed was free, so 8 founders bore about 12
  babies a year.
- **A nursing mother does not conceive** (`lifecycle.nursingYears` 0.5): a mother
  with a living child under half a year old is skipped. A dead infant does not
  block her.
- **Nobody conceives in a famine**: `Settlement` passes `famine` to
  `LifecycleSystem.tick`, so a famine is not followed by babies born into it.
- **Widows and widowers may remarry** (a dead spouse no longer keeps them
  "married").
- **Fields are planned with a margin** (`council.foodFieldMargin` 1.5): the
  council plans fields for consumption × 1.5 for rot and failed harvests. The
  margin follows mouths, not the store.
- **Raw livestock products stop at what the workshops draw**
  (`EconomySystem.collectAnimalProducts`): wool and milk are not collected past
  the stock target of the recipes that use them. A growing flock no longer
  piles up wool and milk, and cheese no longer runs away from it.

Tests: `tests/sim/lifecycle-fertility.test.ts`, `tests/sim/council-food-margin.test.ts`,
`tests/sim/economy-raw-products.test.ts`, `tests/lifecycle.test.ts`.

## Bugs found

1. **Fertility was a per-tick certainty** (fixed). This made doc 28's baby boom
   (25 infants from 8 founders in two years), and the famines after it killed
   mostly infants, which pulled life expectancy to 6.7–11 y.
2. **Wool and milk had no cap** (fixed). Pastures added their yield every day
   whether or not any workshop would use it. This made cheese unbounded on doc
   27's seed 6.
3. **The judges count a collapsed town against M4 and M5** (open, queued for a
   human as `manual:aa2d2aa9`). M6 needs at least one collapse, but
   `m4Summary` counts a seed that did not reach the year as implausible, so at 8
   seeds one collapse gives 87.5% < 90%. `resourceStats` divides stocks by
   population and uses the raw stock when the population is 0, so a town that
   dies in the last third of the run shows every stock it kept at its cap as
   "unbounded". At 8 seeds, M4 PASS and M6 collapse PASS cannot both happen. I
   did not change the judges.
5. **Mood cannot move without deaths** (open, blocks this step's gate).
   `Settlement.makeNeedsInput` (`src/sim/settlement.ts`) hard-codes
   `socialized`, `feltSafe` and `feltPurposeful` (and `drank`) to `true`. On
   seed 42 every one of the seven needs reads 1.00 in every second month up to
   month 16, so mood is pinned at 100%. The brief says isolation lowers mood and
   purpose comes from work (BRIEF.md "Social and family", "Purpose and mood").
   Before this step, famine deaths and grief moved mood on seed 42. Without them,
   `tests/statistics.test.ts` "the mood line … moves over 16 months" fails
   (range 0). Feeding real inputs is a mood-model change: purpose decays
   0.15/day to a critical 0.1, and a critical need does 0.5 health a day, so an
   idle winter farmer would die in about a week. It needs its own tuning and a
   new balance run.
   **Fixed:** social, safety and purpose now come from the sim. Social: sharing
   a home. Safety: a home of one's own. Purpose: a workplace, or being a child.
   Mind goals are not saved, so no input reads the current goal: an input from
   the goal would make a loaded town diverge. Feeding purpose from the workplace
   exposed finding 98f4400f: a load dropped every building entity, so a loaded
   town lost its builders' jobs and diverged from the continuous run
   (`tests/ui/controls.test.ts`). The save now keeps buildings, site piles, the
   town stockpile, open haul jobs, carried loads and villager positions
   (`src/sim/construction-save.ts`, `tests/construction-save.test.ts`). Only
   bodily needs (hunger, thirst, warmth, rest) damage health now. The brief has mood act through work speed,
   fertility and leaving, and does not make it a cause of death
   (`tests/needs.test.ts` "lonely, unsafe and idle for a season"). On seed 42, 6
   of the 8 adults have no workplace for all 16 months, so their purpose drops to
   0 and mean mood settles at 89% from month 2 on. That gap in the labour market
   is still open. `drank` is still always true.
4. **M6 recovery regressed** (open). With sane fertility, the surviving towns
   never crashed below half their peak in 25 years, so no seed counts as
   recovered. Doc 28's recovered seed 3 now grows from 8 to 43 without a crash (every second year: 8 11 14 16 18 20 19 20 19 22 27 35 40).

## Judging M4 and M5 on surviving towns (bug 3, fixed)

Human decision 2026-12-08: M4 (age pyramid, life expectancy, generations) and
M5 (chains exercised, nothing stuck at zero or unbounded) judge only the seeds
whose town is alive at the judged year. A collapsed town counts for M6 only.
The report says how many seeds were left out and why. M6 still needs at least
one collapsed and at least one recovered seed.

The rule, in `src/sim/balance-report.ts`:

- `aliveAtYear(seed, year)`: the population at the end of the judged year, which
  is the sample at the start of the next month, or the final population when the
  judged year is the run's last. Above 0 means judged.
- `m4Summary` and `m5Summary` take `{ seed, alive, … }` per seed. They judge
  only the live ones (the share and "need all" are over those). They name the
  rest: "left out N seed(s) whose town collapsed before year Y (counted for M6
  only): [seeds]". The M5 chain and resource lines also count only live seeds.
- A seed that is alive but has no M4 snapshot (a run stopped early with
  `stopWhenDecided`) still counts against M4.
- If every town collapsed, nothing is left to judge, so M4 and M5 FAIL (0/0).

Tests (`tests/sim/balance-report-m4-m6.test.ts`): for each judge, a collapsed
seed is left out and no longer fails it, and a surviving implausible seed (no
deaths, so no life expectancy, for M4; leather stuck at zero for M5) still
fails it. Also: all collapsed fails, and `aliveAtYear` reads the end of the year.
The M5 collapsed fixture is the doc's seed 5 shape: stocks kept while the
population goes to 0 in the last third, so every stock reads "unbounded".

Rerun: `npm run balance -- --seeds 8 --years 25 --jobs 4`, output in
`out/30-judge-8x25.txt` (JSON `out/30-judge-8x25.json`), 432 s.

| Criterion | Verdict | Evidence |
| --- | --- | --- |
| M4: plausible age pyramid and life expectancy, 3+ generations | **PASS: 7 of 7 surviving seeds** (needs >= 90%); 1 seed left out | `out/30-judge-8x25.txt`: "M4 lifecycle: PASS 7/7 surviving seeds plausible at year 25 (need >= 90.0%); left out 1 seed(s) whose town collapsed before year 25 (counted for M6 only): [5]; 0 seed(s) alive but did not reach year 25; mean living generations 3.0, mean life expectancy 34.1 y" |
| M5: every chain exercised, nothing stuck at zero or unbounded | **PASS: 7 of 7 surviving seeds** (needs all); 1 seed left out | Same file: "M5 economy: PASS 7/7 surviving seeds exercised every chain within 25 years with no resource stuck at zero or unbounded (need all); left out 1 seed(s) … [5]". Every chain "exercised in 7/7 seeds". Every resource "stuck at zero in 0/7, unbounded in 0/7" |
| M6: every disaster type | **PASS: 10 of 10 types** | Same file: "M6 disasters: PASS 10/10 types occurred across 8 seeds x 25 years" |
| M6: towns collapse and recover | **FAIL: 1 collapsed, 0 recovered** (needs >= 1 of each) | Same file: "collapsed [5], recovered []". This is bug 4, still open. The judge change does not touch M6 |
| M2/M3 regression | **no regression** | Same file: M2 PASS (8/8 survived the first winter), M3 PASS (7/8 reached 40, 2808/2808 decisions with a reason) |

The run is deterministic per seed. Seed 5 again peaks at 63 and ends at 0, as in
the run above, so the only verdicts that change are M4 and M5.
