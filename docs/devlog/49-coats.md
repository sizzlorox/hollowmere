# 49: Coats wear out, and someone without one goes home to the fire

Follows [48-home-stocks.md](48-home-stocks.md). The BRIEF says clothing wears out, worn clothing
gives less warmth, and in winter someone without a coat is seen going home or to a fire. Until now
every coat stayed new forever, and a home's hearth kept its people warm wherever they stood.

## What changed

- **Wear.** Each villager has one coat (`src/sim/coats.ts`). A worker's goes from new to worn out
  (30 %) in 40 months, anyone else's in twice that. With no replacement it wears down to nothing.
- **Replacement.** Below 30 % its wearer walks to the nearest storage by day, takes one coat and
  puts it on. That is the only thing that uses up the town's clothing; the old daily fraction per
  head is gone. Coats and trips are saved.
- **Cold.** In winter, away from home there is no roof and no hearth, only the coat. Below 60 %
  warmth a villager goes home, warms up to 90 % by the fire and goes back out. A fire now warms
  someone through in hours, not days.
- **Inspector.** A "Coat" row, and "fetch a new coat" as the goal during the trip.

## Results

Balance numbers are from [49-coats-balance.txt](49-coats-balance.txt): sim commit 848c2a0, 4 seeds
x 40 years. M4 is judged at year 40, so the run had to be that long; it is not the brief's 50 seeds.

| Criterion | Verdict | Evidence |
| --- | --- | --- |
| Warmth falls faster without a coat | **PASS** | `tests/clothing-wear.test.ts` |
| A replacement uses up exactly one coat from the store | **PASS** | `tests/clothing-wear.test.ts`. On screen (seed 42, day 596, 1x): Idris walks to storage at 12:05 with a coat at 30 % and 10 in the store ([49-coat-fetch.png](49-coat-fetch.png)). By 12:48 the coat is at 100 % and the store has 9 |
| A cold villager without a coat goes home to the fire | **PASS** | `tests/clothing-wear.test.ts`. On screen, a worn coat rather than none: Gareth, coat 33 %, leaves the bakery at -8 °C to warm up at home ([49-coat-cold-home.png](49-coat-cold-home.png)) |
| M2: 8 settlers survive the first winter in >= 70% of seeds | **PASS: 4 of 4 seeds** | "M2 strict: 4/4 seeds lost nobody in year one" |
| M4: plausible at year 40 | **PASS: 4 of 4 seeds** | "mean living generations 3.8, mean life expectancy 40.9 y" |
| M5: clothing neither stuck at zero nor unbounded | **PASS: 4 of 4 seeds** | "clothing: min 0 max 20, at zero 2.4% of months" |
| M6: a town collapses and one recovers | **FAIL** | "0 collapsed, 0 recovered". Needs the 50 x 50 run and has its own step |

Nobody died of cold: "cold=0".

## Found on the way

1. **People were trapped on a new bridge site.** Its water tile opened for walking only at
   midnight, so whoever carried materials there on the day it was ordered could not walk off. With
   real cold, one fell to 6 % warmth. The tile now opens when the bridge is ordered and on load
   (`tests/sim/civic-buildings.test.ts`).
2. **Half-worn coats sent most of the town home by mid-afternoon.** Protection now follows the
   square root of the condition. In seed 42's first two winters nobody then fell below 56 %, and
   people went home from 16:00 on at the earliest.

## Limits

- **People born in town are handed their coats.** They have no body on the map, so they cannot
  walk to storage or feel the cold. Each still takes one coat from the store.
- **Working indoors counts as outdoors.** A baker at the oven gets as cold as a woodcutter.
