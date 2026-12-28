# 81: One history per seed

`npm run balance` did not play the game on screen. It ran the town, its land and its
council in a loop of its own, and the browser's worker ran them in another (queue
bcd33adf). Two things differed:

- As a day turned, balance felled the trees on the town's ground before the council
  met. The worker did it after, so sites ordered that day were cleared the same day.
- In balance the wild animals took all their steps at midnight. In the worker they walk
  through the day, so hunters and foragers find them elsewhere.

Seed 42's town differed from day 91, and its chronicle from the start of year 2.

`src/sim/valley.ts` now founds the whole game (`foundValley`) and runs it minute by
minute (`tickValley`). The worker, `npm run sim` (through the worker), balance and the
council-pace and stonework checks all use it. The worker's own systems only watch the
result. The rule `one-tick-driver` rejects a second council or animal loop.

The game players see did not change: `tests/same-towns.test.ts` passes with its
recorded towns as they were. Balance moved to match it.

## See it

- `tests/sim/balance-determinism.test.ts` runs seed 42 for two years through balance and
  through the worker API. People and stocks at every month, the chronicle and every saved
  field are equal. All four checks failed on the old loop.
- In the built game, seed 42 played to Y1 M4 D11 made the same 24 council decisions as
  balance, with the same 12 people, 561 wild animals and 18 head of livestock.

## Balance

Seeds 0-3, 12 years. Before is `80-balance-4x12.txt`, recorded with step 80 and not run
again here; after is `81-balance-4x12.txt`
(one job on the development PC, 1530 s).

| | before | after |
|---|---|---|
| M2 first winter | 4 of 4 | 4 of 4 |
| M3, 40 people within 15 years | 4 of 4 | 4 of 4 |
| M4 at 12 years | 0 of 4 | 0 of 4 |
| M5 at 12 years | 2 of 4 | 3 of 4 |
| M6 collapse and recovery | none | none |
| people in year 12, average | 60.0 | 60.5 |
| starved | 0 | 0 |

M5 still fails on seed 2, where grain and malt are judged "unbounded"; 80 explains why
12 years is short for that judge. M4 and M6 are judged at the brief's 50 seeds x 50
years, which was not run here. Every balance record up to 80 was made with the old loop,
so its figures are close to the game's but not the same town.
