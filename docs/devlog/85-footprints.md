# 85: Buildings on ground of their own

The council checked only the corner tile of a site for water, buildings and the camp, and only
fields kept off roads. A 2x2 building could reach over any of them, and its road was drawn
straight through whatever stood in the way.

## The rule

A building goes only where every tile of its footprint is dry, on the map, and under no building,
camp or road (`footprintFits` in `built-tiles.ts` on `buildableGround` in `site-context.ts`).
The council's sites, the well, the fisher's and forager's huts and the quarry all ask it, and what
one meeting orders, roads included, is off limits to its next order. A stone house still takes the
place of a wooden one of the same size. The bridge stands on the river it spans. `keepsOffRoads`
([57](57-fisher-and-forager.md)) is gone: every type does.

Three things follow from it:

- **Roads go round.** A road is the shortest way over dry, unbuilt ground from the building to the
  nearest road or home (`council-road.ts`), at most 64 tiles. It stops beside the building.
- **Beside a road counts as good access**, where only a tile on a road did.
- **A site is as good as the best tile under it.** Measured from its corner, a house that has to
  clear the camp on the north or west seemed further off than one on the south. That spread the
  first buildings of seed 42 to both ends of the camp, too far apart for the close opening view.

## Before and after

Building tiles in the wrong place after three years:

| Seed | On a road | In water | In the camp | Under another building |
| --- | --- | --- | --- | --- |
| 7 | 57 to 0 | 0 | 2 to 0 | 0 |
| 42 | 58 to 0 | 0 | 2 to 0 | 0 |
| 45 | 64 to 0 | 6 to 0 | 3 to 0 | 0 |

Seeds 1 to 6, 9, 14, 15, 18, 31 and 41 had 38 to 41 building tiles on roads after a year and have
none now. The town board inside the bakery reported for seed 42 no longer came up in any of these
towns before this change; the old rule still allowed it.

Seed 42, day 495: [before](85-footprints/before-seed42-day495.png),
[after](85-footprints/after-seed42-day495.png). Seed 45, day 180, on the river:
[after](85-footprints/after-seed45-day180.png). Sprites are taller than their ground, so in a
tight row a front roof still hides part of the wall behind it.

## Balance

`npm run balance -- --seeds 4 --years 12 --jobs 1`, before
([85-balance-4x12-before.txt](85-balance-4x12-before.txt)) and after
([85-balance-4x12.txt](85-balance-4x12.txt)):

| | Before | After |
| --- | --- | --- |
| M2 first winter | **PASS**, 4 of 4 | **PASS**, 4 of 4 |
| M3, 40 people within 15 years | **PASS**, 4 of 4 | **PASS**, 4 of 4 |
| M4 at 12 years | **FAIL**, 0 of 4 | **FAIL**, 0 of 4 |
| M5 at 12 years | **PASS**, 4 of 4 | **PASS**, 4 of 4 |
| M6 disasters | **FAIL**, 9 of 10 types: no famine | **FAIL**, 9 of 10 types: no famine |
| M6 collapse and recovery | **FAIL**, none | **FAIL**, none |
| people in year 12, seeds 0 to 3 | 60, 60, 64, 56 | 61, 61, 60, 54 |
| starved | 0 | 0 |

Twelve years are too few for M4 and M6, which are judged at 50 seeds x 50 years. That run was not
repeated here; the last one is in [83](83-balance-after-vegetables.md).

## Saves

An older save loads with its buildings and roads where they were, overlaps included, and builds on
clear ground from then on.

Tests: `tests/sim/footprints.test.ts` (seeds 7, 42 and 45 over three years, and an old town
loaded), `tests/sim/council-site.test.ts`, `tests/sim/site-context.test.ts`. Tests that watched one
seed on one day now watch another, and `tests/same-towns.test.ts` was recorded again.
