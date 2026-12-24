# 61. Wooden houses give way to stone

Towns lived twelve years without a quarry or a stone house, and the HUD read `stone 0` throughout.

## What changed

- **The council orders a quarry** once 25 people live in the town, on the free stone deposit nearest the camp on
  foot. Food, homes and every other order come first.
- **A quarryman digs and hauls.** Stone counts as the town's only once it is carried into the yard. At 60 stone the
  quarry rests, and its inspector says so.
- **Old wooden houses are rebuilt in stone**, the most worn first, once their condition is below 70%. One goes at a
  time, in spring or summer, with 30 stone and 10 planks in store, and never while food or homes are short, the town
  burns or the house is being repaired.
- **The family moves out with its food and firewood** and moves back in when the house stands, also when the game was
  saved and loaded in between.
- **A stone house burns 60% of the firewood** a wooden one does.
- **A chronicle row about a building jumps to that building**, not to the newest one of its kind.

Tuning is in `data/sim.json` (`stonework`). The code is `src/sim/council-stone.ts` (the decisions) and
`src/sim/systems/stonework.ts` (the work).

## Watched

Seed 42 in spring of year 8. The old middle of the town is stone, the younger houses on the right are still wooden.

![Seed 42, year 8: six stone houses in view beside five wooden ones](61-stone-houses-year8.png)

Seed 3 in autumn of year 2, with the quarryman at the pit.

![Seed 3, year 2: a worker cutting stone at the quarry](61-quarryman.png)

## Balance

Ten seeds, twelve years, [before](61-balance-10x12-before.txt) (master 6f4962a) and
[after](61-balance-10x12-after.txt).

| | Before | After |
| --- | --- | --- |
| Stone houses per town in year 12 | 0 | 14-20 |
| Wooden houses per town in year 12 | all | 0-4 |
| Average population in year 12 | 61.3 | 61.2 |
| Deaths from fire, disease and accident | 16, 58, 6 | 14, 67, 3 |
| Fires in the disaster census | 164 | 97 |
| M2, M3 and M5 | pass | pass |
| M4 and M6 | fail | fail |

Nobody starved or froze in either run. M4 and M6 fail in both: in twelve years no town reaches a plausible lifecycle
(two living generations), sees a famine or collapses.
