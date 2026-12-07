# 22 — Acceptance evidence, M4 to M6

Same method as [21-acceptance-m0-m3.md](21-acceptance-m0-m3.md): each BRIEF criterion,
the command that measures it, and the numbers it printed. Every judgement lives in
`src/sim/balance-report.ts`, and every tuning number lives in `data/sim.json`. No event is scripted.

## Results

| Criterion | Verdict | Evidence |
| --- | --- | --- |
| M4: plausible age pyramid, life expectancy, 3+ generations by year 40 | **PASS** (1 seed) | `out/final-1x40.txt`: 4 living generations, life expectancy 35.4 y, 401 people at year 40 |
| M5: every BRIEF chain within 30 years, no resource stuck at zero or unbounded | **PASS on 4 of 6 seeds** (needs all) | `out/final-6x10.txt`, 6 seeds × 10 years, after bugs 9 and 10: all 13 chains run on seed 0 by year 2 (`out/probe-1x10-effort.txt`). Across 6 seeds, wool/cloth/leather/hide are stuck at zero in 1 seed, clothing in 2, and food is unbounded in 1. Before bug 9, 11 of 13 chains ran and leather and hide were always at zero |
| M6: all 10 disasters across 50 seeds × 50 years | **9 of 10 at 6 × 10** | `out/final-6x10.txt`: fire 25, disease 2629, cold 9, storm 444, flood 4, wolf 16, blight 136, livestock 39, accident 12. Flood appears once river worlds are in the sample (seeds 3 and 5; seed 0 has no river). Famine 0: food never fell below 1314 kg, against a 400 kg threshold |
| M6: some towns collapse, some recover | **not evidenced** | 0 collapsed and 0 recovered at 6 × 10. Every town grew |
| M2/M3 regression | **no regression** | 6 × 10: M2 PASS (6/6 survived, 5/6 lost nobody in year one), M3 PASS (6/6 reached 40, 474/474 decisions with a reason) |

See "The runs" at the end for the commands, and for why the full 50 × 50 run was
not done in this step.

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

- `economy.ts` (livestock, bug 7 below): animals give their products every day, at
  `livestock.species[].yieldPerAnimalPerDay` (a sheep 0.05 wool, a cow 4 milk, a hen
  the same egg rate as before). Livestock disease (`disasters.livestock.diseaseChancePerDay`)
  went from 0.006 to 0.0015 a day.

7. **Wool and milk spoiled before they reached a batch.** Every animal gave a fixed,
   hard-coded 0.5 units per season. Wool spoils about 1% a day and milk 15-40% a day,
   so two sheep never held the 2 wool one cloth needs, and two cows never held the 5
   milk one cheese needs. On the 1-seed, 10-year probe, wool peaked at 1.4, milk at
   1.5, and neither chain ever ran. On top of that, livestock disease at 0.006 a day
   meant about two outbreaks a year, each killing 35% of the herd. A diagnostic run
   (`out/scratch/diag2.ts`) showed the founding 6 hens, 2 sheep and 2 cows down to a
   single cow by month 18. After the fix, the same probe runs milk→cheese in year 1
   (milk peaks at 45, cheese at 35), and wool reaches 6.8.
   `tests/sim/economy-sources.test.ts` pins both: the daily yield matches the data,
   and the founding herd alone makes cloth and cheese within one season once a
   tailor and a dairy stand.

8. **Nobody walked to a construction site.** After bug 7, M5 still failed on the
   tailor's chain, wool→cloth. A site is cleared and built only while a villager
   **stands on its tile** (`ConstructionSystem`), and nothing sent anyone there:
   `MovementSystem.destinationFor` knew only `go home`, so "work at job" had no
   destination. Haulers dropped their materials and left. A site that needs many
   hauls (a house: logs in 7-unit chunks) kept haulers on its tile long enough to get
   built. A tailor got all 10 of its planks in one haul, so it stayed `planned`
   forever: `out/scratch/diag3.ts` at month 14 of seed 0 showed a herbalist and two
   tailors with their materials delivered, no haul jobs left, and clearing
   progress 0.00.
   The fix is one rule in `movement.ts`: a "work at job" step walks the villager to
   the nearest unfinished site (planned, cleared, materials delivered or under
   construction). The villager stays there until their next plan step takes them
   away. `tests/pathfind.test.ts` pins this. Standing buildings are skipped, the
   nearest unfinished site wins, and a villager with no unfinished site stays put.
   On the same 1-seed, 10-year probe (`out/probe-1x10-builders.txt`), wool→cloth
   now first runs in year 2. Cloth peaks at 20 and wool is at zero in only 2.5% of
   months. The town is also bigger: 66 people at year 10 instead of 42, because every
   house gets built sooner. M2 and M3 still pass on that seed, with no deaths in
   year one, against 2 before.

9. **The founding herd starved in its first winter.** Notes from the step that found it
   are kept below. The fix is a fodder source. `EconomySystem.makeHay`: at the start of
   each summer every pasture is mown, and the new `hay` item is topped up to
   `livestock.hayPerPasturePerSummer` (80 kg) per pasture. Topping up, rather than
   adding, keeps hay bounded. Hay spoils 0.1-0.3% a day, against grain's 1-5%. Winter
   fodder now comes out of hay first, then grain. A herd culled to 6 of each species
   needs about 47 kg a winter, so 80 kg leaves room for spoilage.
   `tests/sim/economy-sources.test.ts` pins it: the founding herd, with no grain at
   all, still has a breeding pair of sheep and of cattle after a year. It failed with
   0 sheep before the fix.
   On seed 0 (`out/scratch/hay-1x2.txt`), the herd went 6 chickens, 2 sheep, 2 cattle,
   then 11/3/5 at month 12, then 6/6/6 plus 5 pigs at month 18, with 61 kg of hay and
   6 leather in store. Before the fix it was one of each by month 12. The council
   ordered a tanner by month 18.

10. **Only the town's builder could build.** After bug 9, leather was in store (it
    peaked at 47 on the 1-seed, 10-year run, `out/probe-1x10-hay.txt`), but
    leather→hide still never ran. The tanner was never built. On seed 0 at month 30
    (`out/scratch/diag4.ts`), two tailors, three tanners, a herbalist, a charcoal kiln
    and a house all sat at `planned` with progress 0.00. There were no open haul jobs,
    and villagers were **standing on** the tanner and house tiles. Clearing and
    building added `skills.building × rate`, and only a villager whose trade is
    building ever practises that skill. Seven of the eight founders had building skill
    0, so their labour counted for nothing, and a site got built only when the one
    skilled founder happened to be the nearest worker.
    The fix: `construction.ts` now uses the skill speed model the rest of the sim
    already uses (`skillSpeedFactor`, `skills.speedFactorPerLevel` = 0.5). It is
    normalised so a master (skill 1) keeps the old rate, and an unskilled villager
    works at 2/3 of it instead of 0. `tests/construction.test.ts` pins it: a skill-0
    villager clears a planned tanner (this failed before the fix), and a skilled one
    clears it faster. At month 30 on seed 0, no site is stuck at `planned` any more.

#### Notes from the previous step: the founding herd starves in its first winter

leather→hide and hide+cloth→clothing still never run. The only source of leather
is the autumn cull of sheep, cattle or pigs above `cullAbovePerSpecies`. On seed 0
the herd falls to one animal of each species by month 12 and stays there
(`out/scratch/diag2.ts`), because one animal cannot breed. The cause is winter
fodder (`EconomySystem.tendPastures`). Grain is the only fodder, and it spoils 2-5%
a day, so the 118 kg the settlers bring is gone by month 6. Winter starvation then
kills `floor(count × shortfall)` of each species, which leaves one of each.

I tried one rule: the mill must leave the herd's winter fodder in store. It did
not help, because the grain spoils away whether it is milled or not, so I reverted
it. The real fix is a fodder source: hay from the pasture, or a cull sized to the
fodder in store. It was queued as finding cd364e27, and is now fixed as bug 9 above.

## The runs

All runs used one job on one shared core.

- `npm run balance -- --seeds 1 --years 10` before and after the builder fix:
  `out/probe-1x10-herd.txt`, then `out/probe-1x10-builders.txt` (464 s).
- `npm run balance -- --seeds 1 --years 40 --jobs 1`: `out/final-1x40.txt`
  (4208 s, 70 minutes). Population by year: 20, 24, 35, 41, 51 … 66 at year 10, a
  dip to 54 in year 16 (disease and infant deaths), then growth to 401 by year 40.
  Deaths: infant 64, disease 117, fire 2, accident 1, nothing else.

- After bugs 9 and 10: `npm run balance -- --seeds 1 --years 10 --jobs 1` gives
  `out/probe-1x10-hay.txt` (hay only; M5 still failing on the tanner) and
  `out/probe-1x10-effort.txt` (both fixes; M5 PASS, 275 s). Then
  `npm run balance -- --seeds 6 --years 10 --jobs 1` gives `out/final-6x10.txt`
  (1790 s). Population averaged 18.8 at year 1, 42.7 at year 4 and 58.3 at year 10.

**Still open after this step** (each is a finding for the next one):

- M5 on 2 of 6 seeds: one seed loses its sheep (wool, cloth, leather and hide all
  stuck), and clothing is stuck in two. 39 livestock-disease outbreaks across 6
  seeds is the first suspect. Each one kills 35% of a herd, and a species that drops
  below a pair cannot come back except by trader.
- Famine: the threshold is a fixed 400 kg, while these towns hold more than 1300 kg
  in their worst month. Whether famine happens naturally needs the 50 × 50 run, with
  its bad-harvest years, before anyone tunes it.

**What this does not show.** At 70 minutes for each 40-year seed, the brief's
50 seeds × 50 years comes to about 90 CPU-hours. That does not fit in a builder
step on one core. Until the M8 performance step makes a headless year take under
10 s, these remain open:

- famine and flood occurring naturally somewhere in the 50 × 50 census;
- at least one town collapsing and one recovering;
- M4's 90% pass rate across many seeds. One seed passing is evidence that the
  rules work, not that the rate is met.

Re-run with `npm run balance -- --seeds 50 --years 50` once M8 lands. The report
already prints every number these criteria need.
