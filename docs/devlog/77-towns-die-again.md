# 77: Towns can die again, and the balance run plays the game's own towns

Follows [53-balance-8x40.txt](53-balance-8x40.txt), where M4 passed in only 5 of 8 seeds and no town
collapsed (M6).

## What was wrong

| Cause | Change |
| --- | --- |
| Everyone past childhood lived to exactly 80 | From 60, a rising share of the old die each year (`lifecycle.oldAgeDeathByAge`) |
| A failed harvest spared the grain fields and the meadows | Both bear the share the weather left |
| The last few people lived for years on the milk of a herd kept for a hundred | Milk feeds by its calories (`settlement.mealCaloriesPerKg`), and a starving town eats its herd, the milk cows last |
| Grain came in with nobody to cut it | Only as many fields are cut as there are hands (`TownTable.fieldsCut`) |
| Failed harvests rarely came in a row | `failedHarvestSpellChance` 0.4 to 0.45; `harvestLabour` asks 3 workers per field |
| Grain piled up and bread rotted once workshops needed hands | `agriculture.grainMargin` 1.1, `economy.workshopStock.shareOfKeeping` 0.25 |
| The mill ground the new grain into half its weight of flour just before a failed harvest, because rations look only as far as that harvest | In autumn the town weighs the standing crop and the food left against a year of meals (`TownTable.leanYearAhead`), and the kitchens stop if they fall short |
| One starving villager could stand for a town for up to 17 years, and towns starved down to 6 or 7 people always came back | A town that starved since its harvest is left when fewer people remain than founded it (`migrant.abandonPopulation`, 7) and its dead outnumber the living |
| The balance run was not playing the game's towns | See below |

The dead must outnumber the living because, with the limit of seven alone, a founding party of eight
gave up at its first hunger death.

## Seed 45

Its harvests fail five years running, from year 9 (the first is 0). `tests/sim/seed-45-famine.test.ts`
asks that nobody starves in the first three of them. With the mill standing still, nobody does. The
fourth and fifth failed harvests still break the town: it is down to 7 people in year 16, and they
leave.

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

All four runs were on the LAN worker, oldest first. The verdict that counts is the last one, 2c7c2d8.
Only documentation has changed since that commit.

| Criterion | [9413658](77-balance-50x50-9413658.txt) | [bbea987](77-balance-50x50-bbea987.txt) | [92c979a](77-balance-50x50-92c979a.txt) | [2c7c2d8](77-balance-50x50-2c7c2d8.txt) |
| --- | --- | --- | --- | --- |
| M2 first winter | **PASS**, 50 of 50 | **PASS**, 50 of 50 | **PASS**, 50 of 50 | **PASS**, 50 of 50 |
| M3 growth | **PASS**, 50 of 50 | **PASS**, 50 of 50 | **PASS**, 50 of 50 | **PASS**, 49 of 50 |
| M4 lifecycle | **PASS**, 46 of 50 | **PASS**, 47 of 48 | **PASS**, 50 of 50 | **PASS**, 48 of 48 |
| M4 mean life expectancy | 37.5 years | 39.1 years | 38.8 years | 39.2 years, 3.6 living generations |
| M5 economy | **PASS**, 50 of 50 | **FAIL**, 48 of 49 (needs all): seed 45 | **PASS**, 50 of 50 | **PASS**, 48 of 48 |
| M6 disasters | **PASS**, 10 of 10 types | **PASS**, 10 of 10 types | **PASS**, 10 of 10 types | **PASS**, 10 of 10 types |
| M6 collapsed | 5 | 5, 34, 45 | **FAIL**, none | **PASS**, 45, 49 |
| M6 recovered | 15, 25, 34, 39, 45 | 15, 46, 48 | 5, 30, 34, 45, 49 | **PASS**, 5, 30, 34 |

M4 and M5 judge surviving towns only. An earlier run of 13 seeds at spell chance 0.5 failed M4:
[77-balance-13-of-50.txt](77-balance-13-of-50.txt).

## Left open

- Collapse is rare, 2 towns in 50, and which towns collapse shifts with small changes to the food
  rules. Crop growth by weather (step 168) changed those rules: its runs are in
  [83-balance-after-vegetables.md](83-balance-after-vegetables.md).
