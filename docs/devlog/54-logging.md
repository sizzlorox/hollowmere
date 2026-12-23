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

## Known limits

- **The whole map's tree count can still rise.** Far more trees sprout across the map than one town fells.
  The thinning shows around the town.
- **Building materials still come from nowhere.** The logs, planks and stone for a new building are put in
  the yard when it is ordered (`supplySite` in `src/sim/town-projects.ts`). Queued.
