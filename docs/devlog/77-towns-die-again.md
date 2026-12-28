# 77: Towns can die again, and the balance run plays the game's own towns

Follows [53-balance-8x40.txt](53-balance-8x40.txt), where M4 passed in only 5 of 8 seeds and no town
collapsed (M6).

**M4 still fails, and no 50 x 50 run has finished.** On 13 of 50 seeds, run with a spell chance of
0.5, M2, M3, M5 and M6 pass and M4 fails. The spell chance is now 0.45, which has no 50 x 50 run yet.

## What was wrong

| Cause | Change |
| --- | --- |
| Everyone past childhood lived to exactly 80 | From 60, a rising share of the old die each year (`lifecycle.oldAgeDeathByAge`) |
| A failed harvest spared the grain fields and the meadows | Both bear the share the weather left |
| The last few people lived for years on the milk of a herd kept for a hundred | Milk feeds by its calories (`settlement.mealCaloriesPerKg`), and a starving town eats its herd, the milk cows last |
| Grain came in with nobody to cut it | Only as many fields are cut as there are hands (`TownTable.fieldsCut`) |
| Failed harvests rarely came in a row | `failedHarvestSpellChance` 0.4 to 0.5, then 0.45 (below); `harvestLabour` asks 3 workers per field |
| The balance run was not playing the game's towns | See below |

## The balance run and the game played different towns

As a day turned, the game held the council and then felled the trees on the ground the town had
taken, and it did so at founding too. The balance run felled first, and not at founding. Seed 5 left
the game's town on day 96. By Y25 M4 it had 17 people where the game had 102.

The town now fells the trees itself when it is founded and when it applies a council project
(`Settlement.clearGround`), so no caller can get the order wrong. Both callers found the town, turn
its land's day and hold its council through `src/sim/town-day.ts`.
`tests/sim/balance-plays-the-game.test.ts` compares the two day by day for 110 days.
Balance results from before 2351b3d are for towns the game never plays.

## Results: 13 of 50 seeds x 50 years, spell chance 0.5

Report: [75-balance-13-of-50.txt](75-balance-13-of-50.txt). The seeds are not a fair sample: the
seven that had crashed in earlier runs went first (3, 5, 15, 34, 37, 45, 49).

| Criterion | Verdict | Evidence |
| --- | --- | --- |
| M2 first winter | **PASS on 13 of 13 seeds** | need 70% |
| M3 growth | **PASS on 13 of 13 seeds** | 40 people within 15 years, need 60% |
| M4 lifecycle | **FAIL, 7 of 13 surviving seeds** | need 90%; seeds 3, 5, 15, 34, 45 and 49 fail |
| M5 economy | **PASS on 13 of 13 seeds** | every chain ran, nothing stuck |
| M6 disasters | **PASS, 10 of 10 types** | over 13 seeds |
| M6 collapse and recovery | **PASS** | collapsed: 5; recovered: 3, 15, 34, 37, 45 |

The run was stopped there: 50 seeds leave room for 5 failures and it already had 6.

## Why M4 fails

Every town that fails had a run of three to seven failed harvests and lost most of its people:
seed 15 went from 91 to 4, seed 49 from 119 to 1. The starved pull life expectancy to 13-15 years
(the floor is 15), and a town regrown from a handful has only two living generations.

Spell chance 0.45 shortens the runs that broke seeds 3 and 49, and 34 of the 50 seeds keep exactly
the same weather. Of those, seeds 5, 15, 34 and 45 still fail, so one more failure at most is allowed.

Those four famines were replayed from a save to year 40 at spell chance 0.45, with starving hands
doing 0.5 of a day's work instead of 0.42 and chores taking 1.0 hands instead of 0.9:

| Seed | M4 now | M4 in the replay |
| --- | --- | --- |
| 15 | fails, 13.4 years | passes, 17.1 years |
| 34 | fails, 12.7 years | passes, 33.9 years |
| 45 | fails, 2 generations | passes, 3 generations |
| 5 | fails, 1 person left, later dies out | fails, 13.2 years, 38 people left |

That mends M4, but seed 5 is then no longer a collapse, and it is the only one known. It is not in
`data/sim.json` for that reason.

## Next

Run both steps on a remote or cloud machine only, never on the owner's PC, however long the time
limit. The 13 seeds and the replays above did run on the owner's PC, on up to 4 cores for about
3.5 hours.

1. Try `famineWorkShare` 0.5 and `choreHands` 1.0 with spell chance 0.5 on seeds 49, 42, 3, 5 and 18,
   the worst weather. At least one must die out and at most five of all 50 may fail M4.
2. Once a tuning holds there, run all 50. A seed took about 35 minutes on one
   core here, so expect about 7 hours on 4 such cores and less on more.
3. Seeds 49 and 5 stood at one or two people for years. Whether the last few should leave is queued
   as `manual:a064ed34`.
