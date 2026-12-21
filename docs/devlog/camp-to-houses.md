# The town moves out of the tents

The bug: at Y2 M5 (seed 42, 17 people, 19 buildings) the three founders' tents
still stood at the centre and about half the town lived in them.

![before: seed 42, Y2 M5, three tents by the fire](camp-to-houses/y2m5-town-before.png)

## Why

1. `Settlement.rebalanceHomes` spread everyone round-robin over all homes:
   the 3 tents, then every house the council had ordered, standing or not. A
   tent got the same share as a house, for ever.
2. Homes were re-spread only when the population or the number of ordered
   houses changed, not when a house was finished.
3. The council planned housing with the tents counted as capacity (3 x 4
   slots), so it ordered 3 houses by Y2 and stopped: 17 people need 5.
4. The camp layout was fixed at founding, so a tent nobody lived in was
   still drawn.

## What changed

- `camp.ts spreadHomes`: standing houses first (kept even, so most have a
  free slot for a baby), then tents (overflow only), then unfinished houses.
  Homes are sticky: a resident keeps their home while it is within its share,
  so a birth or death does not move the town around. Tent dwellers in the
  fullest tents keep their place first, so the emptiest tent empties first.
- `Settlement.refreshJobs` re-spreads homes within the game hour a house
  stands (or is ruined).
- `camp.ts pitchedTents` / `Settlement.getCampLayout()`: an emptied tent is
  struck (no longer streamed or drawn). The camp ground stays clear of
  buildings, and the fire and stockpile stay.
- The council's board `housingCapacity` counts houses only. Migrant intake
  and the births cap still count tents.

## Evidence

Headless Settlement + Council (as `npm run balance` runs a seed), end of year 2:

| seed | living | in tents | in houses | homes (3 tents + houses) |
|---|---|---|---|---|
| before, 1-8 | 16-18 | 8-12 (50-75%) | 4-8 | 5-6 |
| after, 1 | 17 | 0 | 17 | 9 |
| after, 2 | 17 | 0 | 17 | 9 |
| after, 3 | 16 | 0 | 16 | 8 |
| after, 4 | 18 | 0 | 18 | 9 |
| after, 5 | 18 | 0 | 18 | 9 |
| after, 6 | 20 | 0 | 20 | 9 |
| after, 7 | 19 | 0 | 19 | 9 |
| after, 8 | 16 | 0 | 16 | 8 |
| after, 9 | 18 | 0 | 18 | 9 |
| after, 10 | 15 | 0 | 15 | 8 |

10 of 10 seeds have under 20% in tents (all 0%). The target was at least 80%.
The "before" rows were measured with only the first fix (houses before
tents), not the council change; at HEAD (round-robin over tents too) at
least as many were in tents. Population at Y2 is about the same either way
(mean 17.4 vs 17.3).
`tests/sim/camp-y2.test.ts` checks seed 42 at Y2 M5 through the worker.
`tests/sim/camp.test.ts` checks the rules and seed 42's first house (the
founders move in that hour, and a tent is struck).

![after: seed 42, Y2 M5, the fire and stockpile, no tents](camp-to-houses/y2m5-town.png)

`npm run screenshot -- --day 480 --hour 12 --seed 42 --out docs/devlog/camp-to-houses/y2m5-town.png`

The campfire and stockpile are still there (right of the houses), the tents
are gone, and the town lives in the thatched houses. Alden's inspector reads
`Home: woodenHouse #3` (camp-to-houses/y2m5-houses.png).

## Cost

The council now builds 5-6 houses by Y2 instead of 3. Growth to 40 is
slower. `npm run balance -- --seeds 8 --years 10 --jobs 2 --stop-when-decided`
was cut off at 25 minutes; these are the seeds that finished:

| seed | year 40 reached, HEAD | year 40 reached, this change |
|---|---|---|
| 0 | 8 | 8 |
| 1 | 6 | 9 |
| 2 | 7 | 9 |
| 3 | 8 | 9 |
| 4 | 7 | 9 |
| 5 | 9 | (not finished) |

That is about 1.3 years later, still well inside M3's 15 years. Every
seed survived its first winter. This run used the version before sticky
homes and tent packing, so it only shows the council's house spending
(the likely cause: wood and labour going to houses, and full houses
blocking conception). It is not the final code. Re-run before the next
acceptance report.

Seed 42 now has 13 people at Y2 M5, not 17. Its history diverges from the
first house on: homes moved, so jobs (weighed by the walk from home) moved
too. The 10-seed mean at Y2 did not drop.
