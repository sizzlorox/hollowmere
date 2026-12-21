# 34: the council builds shelter, food and firewood first

Follows [30-m3-growth.md](30-m3-growth.md) (the last M2/M3 evidence). Before this
change, in seed 42's first month the chronicle said "Council orders bakery" (0 kg
flour, no mill, no fields) and "Council orders townBoard", followed by five
"Defer ..." lines (dairy, potter, herbalist, tailor, smithy). No house, food building
or woodcutter was ordered.

## Why

The camp starts with tents for 12 (8 settlers), 2000 kg of cart food and 2
aggregate farms, so the board shows no housing or food problem. What it does show is
day-one demand for bread, cheese, pottery and remedies, which nobody makes yet. Each of
those became a severity-2 shortfall and outranked everything else. The bakery came
first because bread demand exists on day one, while flour demand appears only after a
bakery stands. The town board's civic demand starts at 8 people, which is exactly the
starting size.

## The change (`src/sim/council.ts`)

1. **Survival foundations.** `prioritise` adds `foundation-shelter`,
   `foundation-food` and `foundation-firewood`. Each is met when one of its building
   types stands or is being built, according to the board:
   - shelter: woodenHouse or stoneHouse; the council orders `build-house`.
   - food: field, orchard, pasture, hunterLodge, fisherHut or foragerHut; it orders
     `build-hunterLodge`, because game feeds the camp until the fields yield.
   - firewood: woodcutter; it orders `woodcutter`.

   Their severities are 2.9, 2.8 and 2.7: above every slow shortfall (2) and below a
   crisis (3). They are re-raised if the building burns down.
2. **Prerequisites.** A shortfall project whose input the town cannot get is replaced
   by the project that supplies the input. A bakery with no flour in store, no flour
   production and no mill becomes the mill. A mill with no grain becomes `sow-grain`.
   The order says why: "Council orders mill: bread forecast shortfall, needs flour
   (none in store and no mill) first".
3. **Civic waits for the foundations.** The town board, burial ground, school, chapel
   and bridge are not demanded until all three foundations are at least under way.
4. **One deferral line per month.** All of a month's deferrals become one decision
   and one chronicle entry: "Defer dairy, potter, tailor, smithy: planning budget
   spent this month". It has one reason per project (cost, remaining budget,
   shortfall). A project already deferred that month is not named again, even if the
   council plans twice in one month.
5. **Separate sites within a month.** The site context is a snapshot from before the
   month's orders. Two buildings ordered in the same month were placed on the same
   tile: before this change the bakery and town board were both at 128,128, and with
   the first part of this change so were the house and hunter's lodge. Tiles claimed
   by this month's orders (whole footprints) are now excluded.

Test boards in `tests/sim/civic-buildings.test.ts` and
`tests/sim/council-workshops.test.ts` now state the premise their orders need: the
foundations stand, and there is flour in store for the bakery. No assertion was
loosened.

## Results

| Criterion | Verdict | Evidence |
| --- | --- | --- |
| Seed 42: the first 3 orders are housing, food and wood | **PASS** | `tests/council.test.ts` "seed 42: the first three orders of the real settlement are housing, food and wood" runs the real Settlement + Council. Orders: month 0 `build-house` at 128,128 and `build-hunterLodge` at 128,125; month 1 `woodcutter` at 126,127 |
| No bakery or town board before the foundations | **PASS** | Same run: mill in month 2, town board in month 2, bakery in month 3 (after the mill). Unit tests: "holds the town board until …", "orders the mill, not a bakery …", "sows grain, not a mill …" |
| Repeated Defer lines collapse to one per month | **PASS** | Unit tests "writes one chronicle line for all of a month's deferrals …" and "a new month gets its own deferral line". In the app (below), seed 42 day 62 shows one "Defer dairy, potter, tailor, smithy" line |
| M2: 8 settlers survive the first winter in >= 70 % of seeds | **PASS: 12 of 12 seeds** (100.0 %), same as before | `out/council-order-m2m3.txt`: "M2 first winter: PASS 100.0% of 12 seeds survived"; "M2 strict: 11/12 seeds lost nobody in year one; mean year-one deaths 0.08". Baseline `out/council-order-m2m3-base.txt`: identical lines |
| M3: >= 60 % of seeds reach 40+ within 15 years | **PASS: 12 of 12 seeds** (100.0 %), same as before | `out/council-order-m2m3.txt`: "M3 growth: PASS 100.0% of 12 seeds"; median year reaching 40: 7 (baseline: 7). By seed, year to 40 is 6-9 (baseline 7-8): seed 1 is a year earlier (6 vs 7), seed 5 two years later (9 vs 7) |
| M3: every council decision has a logged reason | **PASS** (1264 of 1264) | `out/council-order-m2m3.txt`: "M3 reasons: PASS 1264/1264 decisions logged with a reason (1264 chronicle entries)". Baseline 1557/1557: the drop is the collapsed deferrals |
| M5 chains (not this step's gate) | **not evidenced** | `--stop-when-decided` stops each seed at year 6-9, so the 15-year M5 judgement does not apply (8 of 12 here, 9 of 12 in the baseline). All 13 chains, including grain→flour and flour+firewood→bread, ran in 12 of 12 seeds in year 1 in both runs |

Run size: 12 seeds × 15 years with `--stop-when-decided --jobs 4` (261 s each), with and
without this change, on the same commit. A full 50-seed run was not done. It takes
well over an hour on the 4 shared cores ([30-m3-growth.md](30-m3-growth.md)), and it
belongs to the plan's acceptance step.

## In the running app

`npm run screenshot -- --day 62 --seed 42 --panel chronicle`
([34-council-chronicle-day62.png](34-council-chronicle-day62.png)). In Y1 M3 the
chronicle reads "Council orders mill: bread forecast shortfall, needs flour (none in
store and no mill) first", then "Council orders townBoard", then a single "Defer dairy,
potter, tailor, smithy" line. Houses, the hunter's lodge, the woodcutter and the mill
stand by the camp. A day-5 capture timed out waiting for the sim while the balance run
loaded the CPU.

## Bugs found

1. The council ordered workshops for products nobody could make (bakery with no flour,
   no mill). Fixed by the prerequisites (change 2).
2. Two buildings ordered in the same month were placed on the same tile. Fixed by
   change 5.
3. `expand-farming` adds an aggregate farm and an economy field but no `field`
   building, so the board cannot see fields and the renderer cannot place them. That
   is why the food foundation orders a hunter's lodge, not a field. Queued, not fixed
   (outside this step's files).
4. Save/load lost each villager's blocked-wait count (`MovementSystem.waited`, the
   ticks spent behind an occupied tile). After a load, a villager waited longer than
   in the continuous run, and the map also kept stale counts from the run being
   replaced. Once the hunter's lodge put a hunter on the path in ticks 300-500,
   `tests/ui/controls.test.ts` ("save then load ... runs on identically") failed. The
   count is now saved as `blockedWaits` (optional, parallel to the genealogy; older
   saves load with nobody waiting) and restored on load
   (`tests/sim/movement-save.test.ts`). Walking paths (`Movement.path`) are still not
   saved: a reloaded walker can take an equal-length route for a few ticks before it
   rejoins the continuous run. Queued.
