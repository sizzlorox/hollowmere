# 86: Loads go by the bridge

Whoever carried a load walked straight at the target, through the river and through houses. Now a
carrier walks as everyone else does: round water and buildings, over the bridge, slower under a
heavy load and faster on a road. A haul nobody can walk is given up, its load put back, and it is
taken up again once a way opens.

![Seed 45, day 352, 11:15: a carrier with its load on the bridge](86-loads-go-by-the-bridge/bridge.png)

## How they walk

- **One way of walking.** The hauling code's own stepper is gone. `MovementSystem` walks hauls too.
- **Buildings are walls, for everyone.** Open ground is not: fields, orchards, pastures, yards,
  burial grounds and bridges (`openGround` in `data/sim.json`).
- **Load.** 14 of the 15 kg one can carry makes a step take about half as long again. On screen the
  carrier walks slower instead of stopping between tiles.
- **One tile a minute at most.** Someone handed a haul in the middle of a walk used to walk twice
  in that minute (36 times in 120 days of seed 42, now never).

## Before and after

"Before" is [85](85-footprints.md). One year, looking every third minute, looks at someone on a haul:

| seed | on water, before | on water, after | inside a building, before | after |
| --- | --- | --- | --- | --- |
| 45 (river) | 18,255 of 84,044 | 1,476 of 344,687, all on the bridge | 4,310 | 250 |
| 42 | 38 of 116,669 | 0 of 253,321 | 14,468 | 1 |
| 7 | 0 of 91,106 | 0 of 177,927 | 14,532 | 2,444 |
| 14 | 0 of 97,065 | 0 of 181,870 | 7,200 | 1 |

What is left inside buildings are places that houses shut in on every side. There a carrier goes
through, or it could not get home.

Hauling takes two to four times as long as it did: ways are longer, loads are slow, and carriers
wait for one another.

`tests/same-towns.test.ts` was recorded again. People and houses at day 30 and year 1 are the same
in all ten towns; food at year 1 is up to 21 kg more or less, of about 2,000.

`tests/perf.test.ts`: a year of seed 42 costs 5,528 to 5,789 of 6,250 units over three runs, 5,044
and 5,190 before. That is close to the 5,625 at which `perf-headroom` warns.

## Balance

`npm run balance -- --seeds 4 --years 12 --jobs 1` (full output:
[86-balance-4x12.txt](86-balance-4x12.txt)):

| | before | after |
| --- | --- | --- |
| M2 first winter | 4 of 4 | 4 of 4 |
| M3, 40 people within 15 years | 4 of 4 | 4 of 4 |
| M4 at 12 years | **FAIL**, 0 of 4 | **FAIL**, 0 of 4 |
| M5 at 12 years | 4 of 4 | **FAIL**, 3 of 4: grain "unbounded" in seed 2 |
| M6 disaster types | **FAIL**, 9 of 10: no famine | **FAIL**, 9 of 10: no famine |
| M6 collapse and recovery | **FAIL**, none | **FAIL**, none |
| people in year 12, seeds 0 to 3 | 61, 61, 60, 54 | 64, 55, 58, 63 |
| starved | 0 | 0 |
| died of disease | 19 | 36 |

M5 is meant for 30 years. At 12 it compares three single years, and seed 2 had three better harvests
in a row. Played on to year 20 it passes M5: its grain goes 152, 240, 284, 300, 317, 129, 350, 340,
96, 355 kg from year 11, up and down with the harvests.

More died of disease. Four towns are too few to tell whether that is chance; the run of 50 seeds was
not repeated here.

## Tests that looked at one minute

- `clock.test.ts` wants 6 of 8 settlers at work when the game opens. In seed 7 the hourly job market
  moves three to other jobs on that very minute, so the test counts the five minutes before it too.
- `rest-and-family-time.test.ts` wants settlers asleep for 80% of a cold night. The walk to the well
  now goes round the houses, so it is 80% of the time at home, and at home for 90% of the night.

## What it does not do

- Forest and snow do not slow anyone yet, nor do age and poor health. Only water, roads, buildings
  and the load count. Queued.
- A bridge can be crossed from the day it is ordered, because its builders stand on that tile.
  That was so before. Queued.
