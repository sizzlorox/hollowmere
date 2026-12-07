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
  - life expectancy at birth is 15-60 years. It comes from a period life table
    (`lifeTableE0`): deaths per person-year lived in each 5-year age band. Founders
    count as at risk only from the age they had when the town was founded. The mean
    age at death is printed too, but it does not decide the verdict (bug 4 below).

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
3. **Disease could not kill.** `Settlement.applyDisasterEffects` turned a disease day
   into `round(severity * 0.1)` deaths. Severity is the infected share of the town
   (at most 1), so the result was always 0. A 2-seed x 10-year run logged 1315
   disease days and 0 disease deaths. Disease deaths now come from
   `diseaseDeathsToday`: the number infected times `disasters.disease.caseFatalityPerDay`
   (0.0025, so about 4% of cases die over a 1/gamma = 17-day illness), with the
   fraction settled by one roll of the settlement RNG.
4. **Life expectancy was mean age at death.** By year 40 almost everyone who has
   died is an infant, because the founders have not yet had time to grow old. On
   the same run the mean age at death was 2.0 years, while adults hardly died at all.
   That is not a life expectancy. `lifeTableE0` measures the town's death rate at
   each age instead. `tests/sim/balance-report-m4-m6.test.ts` pins the difference:
   in a young town where only infants died, the mean age at death is 0.5 years but
   the life table gives over 40.
5. **The settlers had only chickens.** The founding pasture held 6 chickens, so
   wool, milk and leather had no source until a trader happened to bring sheep or
   cattle. On 2 seeds x 10 years, wool→cloth ran in 1 seed, and leather→hide,
   hide+cloth→clothing and milk→cheese ran in none. The herd now comes from
   `livestock.startingHerd` in `data/sim.json` (6 chickens, a pair of sheep, a pair
   of cattle).
6. **One month too many.** A 1-year run recorded 13 monthly samples. The run's last
   tick falls on the first month after the horizon, and that month was sampled as
   well. It is no longer sampled.

## Economy fixes (the M5 rule changes)

M5 fails unless a chain's building gets built, the chain has a source for its raw
input, and its output is used up. These changes each make one of those true, through
a rule in the owning module plus a tuning number in `data/sim.json`:

- `economy.ts`: workshops follow the buildings that stand (`setBuildingCounts`, fed
  daily by the settlement), so a smithy that burns stops smithing. Ore, clay and herbs
  are gathered while their workshop stands, up to `naturalSources.*.stockCap`. A
  workshop stops at its stock target (`workshopStock`: 6 months of demand, at least
  20 units) instead of piling up goods. Pottery and remedies wear out like tools and
  clothing (`wearPerPersonPerMonth`). Households eat bread and cheese
  (`foodDemandPerPersonPerMonth`). The autumn cull keeps `cullAbovePerSpecies`
  breeders and yields meat and leather (`leatherPerSlaughter`). Fallow fields go back
  under the plough at `replantFertility`.
- `council.ts`: a workshop's own output over the forecast horizon counts against a
  shortfall, so the council does not order a second smithy while the first is still
  catching up. No more than `maxUnfinishedPerType` buildings of one type may be
  unfinished at a time. Flour maps to the mill.
- `settlement.ts`: an "expand farming" decision also adds a grain field to the
  economy, which feeds the mill and the winter fodder. Empty stocks the town uses go
  on the board as 0, so the council can forecast them.

ECONOMY_SECTION

RUN_SECTION
