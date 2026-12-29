# 83: Balance after crops by weather and vegetables

Follows [77-towns-die-again.md](77-towns-die-again.md), whose runs predate crops that grow by the
weather ([80](80-crops-weather-and-hands.md)) and vegetables ([82](82-vegetables.md)).

**M2 to M6 all pass at 2bf6fd7.**

## Results: 50 seeds x 50 years

`npm run balance -- --seeds 50 --years 50 --jobs 32 --checkpoint ckpt.jsonl`, each on the LAN worker.

| Criterion | [db895e7](83-balance-50x50-db895e7.txt) | [19caecd](83-balance-50x50-19caecd.txt) | [2bf6fd7](83-balance-50x50-2bf6fd7.txt) |
| --- | --- | --- | --- |
| M2 first winter | **PASS**, 50 of 50 | **PASS**, 50 of 50 | **PASS**, 50 of 50 |
| M3 growth | **PASS**, 49 of 50 | **PASS**, 49 of 50 | **PASS**, 48 of 50 |
| M4 lifecycle | **PASS**, 47 of 48 | **PASS**, 48 of 48 | **PASS**, 47 of 48: seed 18 lives 10.6 years |
| M4 mean life expectancy | 39.4 years | 39.7 years, 3.7 living generations | 39.7 years, 3.6 living generations |
| M5 economy | **FAIL**, 46 of 48: grain in seed 9, malt in seed 23 | **FAIL**, 47 of 48: grain in seed 9 | **PASS**, 48 of 48 |
| M6 disasters | **PASS**, 10 of 10 types | **PASS**, 10 of 10 types | **PASS**, 10 of 10 types |
| M6 collapsed | **PASS**, 31, 41 | **PASS**, 31, 41 | **PASS**, 41, 45 |
| M6 recovered | **PASS**, 18, 45 | **PASS**, 4, 18, 34, 45, 49 | **PASS**, 6, 18, 31 |

M4 and M5 judge surviving towns only. M4 needs 90% of them, M5 all.

## What changed

| Cause | Change |
| --- | --- |
| No town collapsed at d745d76 (M6) | `disasters.famine.failedHarvestSpellChance` 0.45 to 0.6 |
| Seed 47 cut a year of table grain just before the farms brought in twice that | The grain cut for the table counts the crop standing on the farms (`tableGrainKg`) |
| The malthouse filled a half-year store of its own beside a full ale store, so malt climbed for years | It malts only what the ale store still lacks (`EconomySystem.storeWanted`) |
| Ale was planned for every head, but a tavern has 32 places, so from about 95 people the town cut grain for ale nobody could be served | Ale is planned for at most those places (`aleWantedPerMonth`) |
| The mill ground four months of flour at harvest, and flour rots sooner than grain | It grinds one month ahead (`economy.recipes[].stockMonths`) |
| The fields bore less grain than the store wanted in almost every year, so the cap on the harvest never applied and grain a head followed the weather, climbing for years after a run of failed harvests | The council plans grain fields with the margin for bad years it gives the farms (`marginFor`, `council.foodFieldMargin`) |

The last one was the cause of the grain failures. In seed 18 the fields could have borne more than was
cut in 1 of years 3 to 16 before the change, and in 9 after it. The town keeps more fields for it: 41
in place of 33 for about 75 people.

In the 2bf6fd7 run seed 41 dies out in its 6th year and seed 45 in its 17th.

## How safe the M5 pass is

Judging the same towns at every year from 24 to 50, not only at year 30:

| Run | Seed-years that would fail | On grain | On malt |
| --- | --- | --- | --- |
| db895e7 | 48 of 1296 | 26 | 20 |
| 19caecd | 17 of 1296 | 15 | 1 |
| 2bf6fd7 | 6 of 1296 | 5 | 1 |

At about 1 in 216, a run of 48 towns passes about four times in five. Before, it was about half. The
rest are towns whose harvests failed and then came back, not stores that pile up: grain is still
under 1 kg for 5.5 months of an average year after year 10 (6.6 at 19caecd).

Ale runs out for 2.1 months of an average year after year 10, down from 3.3.

## Left open

- `agriculture.grainMargin` 1.3 and `economy.workshopStock.shareOfKeeping` 0.125 were tried and not taken.
- M5 can still miss on another set of seeds, or after a change to the food rules, as above.
- Collapse is rare, 2 towns in 50, and which towns collapse shifts with small changes to the food rules.
