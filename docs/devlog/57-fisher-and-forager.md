# 57: Fishers at the water and foragers in the meadow

BRIEF: fisher's and forager's huts, fish and wild food as raw resources, and local stocks that run down.
The huts had tuning and art, but no town ever built one: a 12-year run of seeds 42 and 3 had neither.

## What was added

- **The council orders both huts** when their ground is in reach of the camp and the store will not last,
  or the town eats from too few food groups. The dull-diet order waits until 12 people live there. One of
  each per town, the fisher's first. Seed 42 orders the fisher's hut on day 120 and the forager's on day
  210. Seeds 42 and 3 have both working by day 240.
- **The fisher stands on the bank** and casts, facing the water, with a new rod animation for every
  villager look. Fishers take the stands with the fewest trees in the way.
- **The forager works in the meadow**, on wild-food patches or beside old trees, and has no work in winter.
- **Every load comes out of the tiles round the worker.** Thinner stock gives smaller loads, then the
  worker moves on. A hut with nothing left in reach posts no job until its ground gives a load of 2 units
  again, and clicking it says so.
- **The catch is carried to the yard and enters the books there.** The town eats fish and wild food before
  its dry stores, for up to half of a meal.
- **Fields are no longer laid over roads.** The longer roads to the huts exposed this: a field could be
  sited on one. Any building type can ask for this with `keepsOffRoads` in `data/sim.json`.

Tuning is in `data/sim.json` (`gathering`). The code is `src/sim/systems/gathering.ts` (who stands where,
and what a load takes), `src/sim/wild-stock.ts` (the fish and the greens), `src/sim/council-gathering.ts`
(the order) and `src/sim/food-draw.ts` (what is eaten first).

## Watched

Seed 42 in the running game, day 128, by `npm run check-fisher`. At 10:39 Hilda fishes from the bank, and
at 11:08 the same villager carries the fish to the stockpile.

![A fisher on the bank with the rod over the water](57-fisher-fishing.png)
![The same fisher carrying the catch home, the hut behind](57-fisher-carrying.png)

## Balance

Seeds 42, 3, 5 and 45, 12 years. "Before" is the same four seeds in
[56-balance-8x12.txt](56-balance-8x12.txt). Full output after: [57-balance-4x12.txt](57-balance-4x12.txt).

| | Before | After |
| --- | --- | --- |
| M2: first winter survived | 4 of 4 | 4 of 4 |
| M3: 40+ people within 15 years | 4 of 4 | 4 of 4 |
| M5: chains exercised, nothing stuck or unbounded | 4 of 4 | 4 of 4 |
| People at the end, seeds 42 / 3 / 5 / 45 | 64 / 65 / 50 / 23 | 64 / 65 / 70 / 59 |
| Deaths by starvation | 54 | 0 |

| Gathered in 12 years | Fish | Wild food |
| --- | --- | --- |
| Seed 42 | 1190 kg | 3631 kg |
| Seed 3 | 975 kg | 4282 kg |
| Seed 5 | 2596 kg | 6377 kg |
| Seed 45 | 1655 kg | 476 kg |

M4 and the collapse half of M6 fail in both runs; 12 years is too short to judge them.

The 54 deaths before were all in seeds 5 and 45. Both now come through, but four seeds are few, and an
earlier version of this step still lost 40 people to starvation, so the zero is not a promise.

A simulated year costs about 7% more than before (5,393-5,652 calibration units against 5,121-5,216, three
runs each). `tests/perf.test.ts` itself reads higher, 5,890-6,018 of its 6,250 limit, so little room is left.

## Known limits

- One hut of each kind per town, however large it grows.
- A town far from water or meadow (more than 64 steps on foot from the camp) gets no hut.
- Clicking a villager who stands beside a tree can select the tree: a click belongs to the front sprite's
  whole rectangle.

## Checks

- `tests/sim/council-gathering.test.ts`: when each hut is ordered, why, and where
- `tests/sim/gathering.test.ts`: production, depletion and recovery, eating, saves, and the fisher facing
  the water
- `tests/sim/gathering-towns.test.ts`: seeds 42 and 3 build both huts and bring food home, unprompted
- `tests/sim/council-site.test.ts`: a field moves when a road takes its best tile
- `npm run check-fisher`: the two views above, in a real browser; now a gate step
