# 77: Towns can die again, and the balance run plays the game's own towns

Follows [53-balance-8x40.txt](53-balance-8x40.txt), where M4 passed in only 5 of 8 seeds and no town
collapsed (M6).

**Open: M5 fails on seed 45, and no 50 x 50 run covers the current code.** The last full run is of
bbea987. The last people of a starved town leaving it, and river floods from the feature branch, came
after it.

## What was wrong

| Cause | Change |
| --- | --- |
| Everyone past childhood lived to exactly 80 | From 60, a rising share of the old die each year (`lifecycle.oldAgeDeathByAge`) |
| A failed harvest spared the grain fields and the meadows | Both bear the share the weather left |
| The last few people lived for years on the milk of a herd kept for a hundred | Milk feeds by its calories (`settlement.mealCaloriesPerKg`), and a starving town eats its herd, the milk cows last |
| Grain came in with nobody to cut it | Only as many fields are cut as there are hands (`TownTable.fieldsCut`) |
| Failed harvests rarely came in a row | `failedHarvestSpellChance` 0.4 to 0.45; `harvestLabour` asks 3 workers per field |
| Grain piled up and bread rotted once workshops needed hands | `agriculture.grainMargin` 1.1, `economy.workshopStock.shareOfKeeping` 0.25 |
| One starving villager could stand for a town for up to 17 years | At `migrant.abandonPopulation` (3) or fewer, a town that starved since its harvest is left |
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

## Results: 50 seeds x 50 years

Both runs were on the LAN worker.

| Criterion | [9413658](77-balance-50x50-9413658.txt) | [bbea987](77-balance-50x50-bbea987.txt) |
| --- | --- | --- |
| M2 first winter | **PASS**, 50 of 50 | **PASS**, 50 of 50 |
| M3 growth | **PASS**, 50 of 50 | **PASS**, 50 of 50 |
| M4 lifecycle | **PASS**, 46 of 50, life expectancy 37.5 years | **PASS**, 47 of 48, life expectancy 39.1 years |
| M5 economy | **PASS**, 50 of 50 | **FAIL**, 48 of 49 (needs all): seed 45 |
| M6 disasters | **PASS**, 10 of 10 types | **PASS**, 10 of 10 types |
| M6 collapse and recovery | **PASS**, collapsed 5; recovered 15, 25, 34, 39, 45 | **PASS**, collapsed 5, 34, 45; recovered 15, 46, 48 |

An earlier run of 13 seeds at spell chance 0.5 failed M4: [77-balance-13-of-50.txt](77-balance-13-of-50.txt).

## Open bugs

1. **Seed 45 starves.** Its harvests fail in five years running, from year 9 (the first is 0). It goes
   from 53 people to one, who stands for the town until about year 30, so M5 judges a town of one: ale
   at zero, iron ore "unbounded".
2. **`tests/sim/seed-45-famine.test.ts` fails on this branch**: 40 people starve where nobody should.
   The gate leaves the full suite to the merge gate, so it passed here all the same.

Ten tunings of workers per field, grain margin, store target, famine work share and grain harvest
labour were run on seeds 5, 34 and 45. Seed 45 lost 52 to 56 people in every one.
