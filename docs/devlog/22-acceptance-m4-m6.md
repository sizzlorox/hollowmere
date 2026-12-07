# 22 — Acceptance evidence, M4 to M6

Same method as [21-acceptance-m0-m3.md](21-acceptance-m0-m3.md): each BRIEF criterion,
the command that measures it, and the numbers it printed. Every judgement lives in
`src/sim/balance-report.ts`, and every tuning number lives in `data/sim.json`. No event is scripted.

RESULTS_TABLE

## What `npm run balance` now reports

`runSeed` (`src/sim/balance.ts`) samples each seed at the start of every month and at
every year end. The judgements are pure functions in `balance-report.ts`. Each one is
covered by `tests/sim/balance-report-m4-m6.test.ts` with hand-built data where the
right verdict is known, including a failing case for every rule.

- **M4** (`m4Snapshot`, `judgeM4`, `m4Summary`): the genealogy at the end of year 40
  (or the last year of a shorter run). A seed passes when:
  - its deepest living line spans 3+ generations (`maxGenerationDepth >= 2`);
  - the age pyramid is plausible for a growing frontier town: someone is under 5,
    under-15s outnumber over-60s, and under-15s are at least 15% of the living;
  - life expectancy at birth (mean age at death, infants included) is 15-60 years.

  The milestone passes when at least 90% of seeds pass. A seed that died out before
  year 40 counts as a failure.
- **M5** (`requiredChains`, `trackedResources`, `resourceStats`, `judgeM5`, `m5Summary`):
  - one chain per recipe in `data/sim.json`, named the way the economy's own audit names it.
    For each chain the report gives the year it first ran;
  - for each recipe input or output, plus the food pool: min, max, and the share of
    months at zero;
  - "stuck at zero" means empty in every month of the final third of the 30 years;
  - "unbounded" means the stock per person over the final third is at least 2x the
    middle third, and the stock peaks in the final year.

  A seed passes when every chain ran within 30 years and no resource is stuck or unbounded.
- **M6** (`collapseAndRecovery`, `m6Lines`): the disaster census, plus collapsed and
  recovered towns. The report says so when the run is smaller than 50 seeds × 50 years.

## Bugs the new reporting found

1. **`recovered` called growth a recovery.** The old rule was "min <= peak/2 and alive at the end".
   A camp of 8 that grew to 20 passed it, so every seed "recovered" (`recovered=1` on
   a one-seed, one-year run). Now a recovery means the town fell to half its running
   peak (from a peak of at least 10), then climbed back to 75% of that peak and was
   still alive at the end.
2. **The age pyramid was off by one bucket.** `genealogyAnalysis.agePyramid` counted
   ages 0-4 in the "5-9" bucket, 5-9 in "10-14", and so on. That is why
   [m4.md](m4.md) said "the 0-4 bucket is empty at the year-40 snapshot". The bucket
   is now the last lower bound at or below the age.

ECONOMY_SECTION

RUN_SECTION
