# 78: No goods without hands

`EconomySystem.produce` multiplied each recipe by the workshops standing, so an
empty mill ground flour all night (queue 458beb41). BRIEF: every good is made by
people's labour.

- `src/sim/crews.ts` counts who is at work in each kind of workshop: they hold a
  job there and stand at it. Asleep, on a break or carrying a load to the yard
  does not count, and neither does mending the building.
- A recipe's `ticksPerBatch` is now one person's work on a batch. Two people
  make twice as much; nobody makes nothing.
- The ore, clay and herbs a workshop's crew fetches need the crew too.
- People born in the town still have no body on the map (queue 6b21474e), so
  they cannot stand at a bench. One who holds a job works the hours of daylight.
- The inspector's "no worker" line was there already. It is now true: the
  workshop it stands on makes nothing. "(workers away)" follows the same count.

## What broke first

With only the rule above, 61 people of seed 1 froze and the town ended year 12
with 13 (66 before the change). Firewood was stuck at zero: nothing told the job
round that the woodcutter's hut could not stand empty.

`EconomySystem.shortWorkshops` now tells it. A workshop whose goods are under
half their target (`workshopStock.staffBelow`), with something to work on, gets
its first worker before the fields do, as the log huts, fishers and foragers
already did.

A second fault came to light. When a second worker joined or left a workshop, the
first one's place at it could move by a tile, and he stood idle at the old one
(53 minutes in seed 9, day 155) until his next turn to think. Now whoever's place
moves thinks again at once.

## Balance

`npm run balance -- --seeds 4 --years 12 --jobs 4`, before and after, same
machine. Full output: `out/balance-before.txt`, `out/balance-after.txt` (not in
the repository).

| Criterion | Before | After |
|---|---|---|
| M2 first winter | PASS, 4 of 4 | **PASS**, 4 of 4 |
| M3 40+ people | PASS, 4 of 4 | **PASS**, 4 of 4 |
| M4 lifecycle | FAIL, 0 of 4 | **FAIL**, 0 of 4 (12 years are too few for it) |
| M5 economy | PASS, 4 of 4 | **PASS**, 4 of 4 |
| M6 disasters | FAIL, 9 of 10 types | **FAIL**, 9 of 10 types (no famine) |
| M6 collapse and recovery | FAIL, none | **FAIL**, none |
| People at year 12, seeds 0-3 | 61, 66, 75, 62 | 59, 60, 70, 67 |
| Deaths by cold | 0 | 0 |

The brief judges M4 and M6 on 50 seeds x 50 years. That run was not made here.

### M5 chains, after

Every chain ran in 4 of 4 seeds, first in the same years as before.

| Chain | Seeds | First in year |
|---|---|---|
| log → firewood | 4 of 4 | 1 |
| log → plank | 4 of 4 | 1 |
| log → charcoal | 4 of 4 | 1 |
| ironOre + charcoal → iron | 4 of 4 | 1 |
| iron → tool | 4 of 4 | 1 |
| wool → cloth | 4 of 4 | 1 |
| leather → hide | 4 of 4 | 1-2 |
| hide + cloth → clothing | 4 of 4 | 1-2 |
| grain → flour | 4 of 4 | 1 |
| flour + firewood → bread | 4 of 4 | 1 |
| milk → cheese | 4 of 4 | 1 |
| herbs → remedies | 4 of 4 | 1 |
| clay → pottery | 4 of 4 | 1 |
| grain → malt | 4 of 4 | 2 |
| malt → ale | 4 of 4 | 2 |

No good was stuck at zero or unbounded in any seed. At zero most often: bread
53.8% of months (53.0% before), grain 33.5% (30.6%), leather 30.7% (27.3%).

## Speed

One year of seed 42 costs 5659 to 5853 of the 6250 units allowed, in four runs
taken in turn with the old code's 5492 to 5602.

That was too close: the merge gate read 6508. The crews are now counted only for
goods the store has room for, and a few costs of every minute and every thought
are gone (query lookups, plan keys, the thinker's context). Six runs in turn
outside the test runner: 5126 to 5462, against 5542 to 5931 before and 5286 to
5542 without the workshop change. The towns came out the same
(`tests/same-towns.test.ts`).

It was still too close on a busy machine: the gate read 6399, and the test run
alone 6209 to 6534. No single thing was slow, so many small costs went:
component lookups for every villager every minute, needs read back just after
they were written, lists emptied and refilled each minute, and in the hourly job
round every building searched for each kind and every tile round a workshop
listed to use two. In turn with the code before, under the test runner's module
loader, a year takes 0.89 to 0.91 of the time. The speed test read 5206 and 5675.
The towns came out the same again.

## Still open

- A workshop with two recipes (woodcutter, tailor) runs both at once on the same
  pair of hands, as it did before.
- Someone may hold a job at a workshop that has nothing to work on (a mill
  without grain) while another stands empty.

## Tests

`tests/sim/workshop-crews.test.ts` watches seed 42 minute by minute for two
days: no recipe moves on while nobody is there. `tests/sim/economy.test.ts` holds
the rate per person and which workshops are staffed first. The recorded towns of
`tests/same-towns.test.ts` changed.
