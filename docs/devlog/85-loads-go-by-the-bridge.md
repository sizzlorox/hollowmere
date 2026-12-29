# 85: Loads go by the bridge

Whoever carried a load walked straight at the target, through the river and through houses. Now a
carrier walks as everyone else does: round water and buildings, over the bridge, slower under a
heavy load and faster on a road. A haul nobody can walk is given up, its load put back, and it is
taken up again once a way opens.

![Seed 45, day 352, 11:12: a carrier with its load on the bridge](85-loads-go-by-the-bridge/bridge.png)

## How they walk

- **One way of walking.** The hauling code's own stepper is gone. `MovementSystem` walks hauls too.
- **Buildings are walls, for everyone.** Open ground is not: fields, orchards, pastures, yards,
  burial grounds and bridges (`openGround` in `data/sim.json`).
- **Load.** 14 of the 15 kg one can carry makes a step take about half as long again. On screen the
  carrier walks slower instead of stopping between tiles.
- **One tile a minute at most.** Someone handed a haul in the middle of a walk used to walk twice
  in that minute (31 times in 120 days of seed 42, now never).

## Before and after

One year, every third minute, minutes spent on a haul:

| seed | on water, before | on water, after | inside a building, before | after |
| --- | --- | --- | --- | --- |
| 45 (river) | 14,042 of 72,038 | 864 of 267,665, all on the bridge | 5,618 | 657 |
| 42 | 38 of 103,190 | 0 of 210,598 | 10,151 | 1,637 |
| 7 | 0 | 0 | 12,132 | 0 |
| 14 | 0 | 0 | 8,395 | 1 |

What is left inside buildings are places that houses shut in on every side. There a carrier goes
through, or it could not get home.

Hauling takes two to four times as long as it did: ways are longer, loads are slow, and carriers
wait for one another.

`tests/same-towns.test.ts` was recorded again. People and houses at day 30 and year 1 are the same
in all ten towns; food at year 1 is up to 8 kg more or less, of about 2,000.

`tests/perf.test.ts`: a year of seed 42 costs 5,497 of 6,250 units, 5,043 before.

## Balance

`npm run balance -- --seeds 4 --years 12 --jobs 1` against the run in
[84](84-children-on-the-map.md) (full output: [85-balance-4x12.txt](85-balance-4x12.txt)):

| | before | after |
| --- | --- | --- |
| M2 first winter | 4 of 4 | 4 of 4 |
| M3, 40 people within 15 years | 4 of 4 | 4 of 4 |
| M4 at 12 years | **FAIL**, 0 of 4 | **FAIL**, 0 of 4 |
| M5 at 12 years | 4 of 4 | 4 of 4 |
| M6 disaster types | **FAIL**, 9 of 10: no famine | **FAIL**, 9 of 10: no famine |
| M6 collapse and recovery | **FAIL**, none | **FAIL**, none |
| people in year 12, seeds 0 to 3 | 60, 60, 64, 56 | 66, 62, 64, 54 |
| starved | 0 | 0 |
| least firewood in store | 60 kg | 4 kg |

M4 and M6 failed before too. Firewood ran low once but never out, and nobody froze.

## What it does not do

- Forest and snow do not slow anyone yet, nor do age and poor health. Only water, roads, buildings
  and the load count. Queued.
- A bridge can be crossed from the day it is ordered, because its builders stand on that tile.
  That was so before. Queued.
