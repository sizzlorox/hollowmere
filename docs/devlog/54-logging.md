# 54: Loggers fell real trees

BRIEF "Ecology" and "Work": logging thins the forest, and every log exists in the world and is hauled.
Until now a log a minute appeared in the store out of nowhere, up to 3000, while the forest only grew.
The last balance record is [53-ale-and-tavern.md](53-ale-and-tavern.md).

## What was added

- **One load is one tree.** A woodcutter, or a settler on a log chore, is given the mature tree nearest
  on foot to the hut or the yard. It walks there, chops for two game hours, and carries 7 logs home.
- **The tree is gone** from the ecology and from the screen in the minute it falls.
- **Logs enter the books on delivery.** If the carrier dies on the way, those logs are lost.
- **No tree within 96 steps, no logs.** A woodcutter with nothing to fell, or with 600 logs in store,
  splits firewood at the hut. Those bundles are for show and add nothing to the books: the store's
  firewood is still made from its logs by the economy.
- The inspector's Work row reads "felling a tree 97.5%".
- The balance run now lives on the real forest too, and reports the trees felled.

Tuning is in `data/sim.json` (`logging`). The code is `src/sim/systems/logging.ts`.

## A watched tree

Seed 42, day 1, taken from the running game by `npm run check-logging`, which is now a gate step.
The large pine by Elric's axe is gone in the second frame, and the HUD counts 13392 trees, then 13391.

![15:21, chopping](54-logging-before.png)
![15:26, carrying 7 logs](54-logging-after.png)

## Acceptance

| Criterion | Verdict | Evidence |
| --- | --- | --- |
| N logs made means the matching number of trees gone | **PASS** | `tests/sim/logging.test.ts`: over 40 days, logs delivered and on backs = trees gone x 7 |
| No trees, no logs | **PASS** | same file: with no mature tree on the map, 0 logs in 40 days |
| A villager chops at a tree that is then gone | **PASS** | the frames above |
| `npm run balance` recorded | **PASS** | below |

## Balance

### 4 seeds x 12 years

Seeds 42, 3, 5 and 45, the same as doc 53.

| | Before ([53](53-balance-4x12.txt)) | Reach 32 ([output](54-balance-4x12-reach32.txt)) | Reach 96, kept ([output](54-balance-4x12.txt)) |
| --- | --- | --- | --- |
| M2: first winter survived | 4 of 4 | 4 of 4 | 4 of 4 |
| M3: 40+ people within 15 years | 3 of 4 | 3 of 4 | 3 of 4 |
| M5: chains exercised, nothing stuck or unbounded | **3 of 4** | 4 of 4 | **3 of 4**, leather again |
| People at the end, seeds 42 / 3 / 5 / 45 | 38 / 57 / 60 / 23 | 14 / 20 / 22 / 21 | 38 / 57 / 60 / 23 |
| Deaths by cold | 0 | **130** | 0 |
| Highest log stock | 3001 | 664 | 646 |

**The first version froze the towns.** Loggers went at most 32 steps from the hut. They had cleared that
ground by about year 9, the firewood ran out, and 130 people froze. They now go up to 96 steps, nearest
tree first. A test covers it.

M4 and M6 cannot be judged at 12 years, and both fail in all three runs. The leather failure is the one
explained in doc 53.

The forest near the camp thins, in the kept run:

| Seed | Trees felled | Mature trees within 25 tiles of the camp, start to end |
| --- | --- | --- |
| 42 | 291 | 199 to 94 |
| 3 | 371 | 175 to 61 |
| 5 | 434 | 251 to 48 |
| 45 | 386 | 278 to 99 |

### 4 seeds x 40 years

Seeds 1, 15, 42 and 45. Full output: [54-balance-4x40.txt](54-balance-4x40.txt). "Before" is the same four
seeds in [53-balance-8x40.txt](53-balance-8x40.txt). Four seeds, not doc 53's eight, to keep the run
under two hours.

| Criterion | Verdict |
| --- | --- |
| M2: first winter survived | PASS, 4 of 4 |
| M3: 40+ people within 15 years | PASS, 4 of 4 |
| M4: plausible ages at year 40 | **FAIL, 3 of 4** (needs 90%): seed 1, 24 people under 15 against 25 over 60, as in doc 53 |
| M5: chains exercised, nothing stuck or unbounded | PASS, 4 of 4 |
| M6: every disaster type occurs | PASS, 10 of 10 |
| M6: towns collapse and some recover | **FAIL: 0 collapsed**, 2 recovered (15, 45) |

M4 and M6 failed in doc 53 too, and restoring them is a later step of the plan.

| Seed | People at year 40, before | After | Trees felled | Mature trees within 25 tiles of the camp |
| --- | --- | --- | --- | --- |
| 1 | 159 | 159 | 2459 | 196 to 0 |
| 15 | 132 | 130 | 1902 | 163 to 0 |
| 42 | 115 | 121 | 1705 | 199 to 0 |
| 45 | 112 | 112 | 1376 | 278 to 17 |

Nobody died of cold, and no month started with fewer than 40 logs in store. An earlier 40-year run had
found towns that stopped felling once every worker had a field, and trees that grew on one day a year.
Both are fixed and tested.

### One fix came after these runs

On map seed 7 a hut's builder, still on the building job for the rest of the hour, carried 7 logs out of the
finished hut. Those came from no tree. It is fixed, with a test. The two runs above predate the fix, so
their log stock may hold a few such loads. The rule was then checked over 120 days on map seeds 7, 8, 15,
21 and 30.

## Known limits

- **A town clears the forest beside it.** By year 40 three of the four towns had no mature tree within 25
  tiles and logged further out.
- **The whole map's tree count can still rise.** Far more trees sprout across the map than one town fells.
  The thinning shows around the town.
- **Building materials still come from nowhere.** The logs, planks and stone for a new building are put in
  the yard when it is ordered (`supplySite` in `src/sim/town-projects.ts`). Queued.
