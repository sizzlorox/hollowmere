# 83: Balance after crops by weather and vegetables

Follows [77-towns-die-again.md](77-towns-die-again.md), whose runs predate crops that grow by the
weather ([80](80-crops-weather-and-hands.md)) and vegetables ([82](82-vegetables.md)).

**M2, M3, M4 and M6 pass. M5 does not: 47 of 48 surviving towns, and it needs all.**

## Results: 50 seeds x 50 years

Both runs were on the LAN worker.

| Criterion | [db895e7](83-balance-50x50-db895e7.txt) | [19caecd](83-balance-50x50-19caecd.txt) |
| --- | --- | --- |
| M2 first winter | **PASS**, 50 of 50 | **PASS**, 50 of 50 |
| M3 growth | **PASS**, 49 of 50 | **PASS**, 49 of 50 |
| M4 lifecycle | **PASS**, 47 of 48 | **PASS**, 48 of 48 |
| M4 mean life expectancy | 39.4 years | 39.7 years, 3.7 living generations |
| M5 economy | **FAIL**, 46 of 48: grain in seed 9, malt in seed 23 | **FAIL**, 47 of 48: grain in seed 9 |
| M6 disasters | **PASS**, 10 of 10 types | **PASS**, 10 of 10 types |
| M6 collapsed | **PASS**, 31, 41 | **PASS**, 31, 41 |
| M6 recovered | **PASS**, 18, 45 | **PASS**, 4, 18, 34, 45, 49 |

M4 and M5 judge surviving towns only.

## What changed

| Cause | Change |
| --- | --- |
| No town collapsed at d745d76 (M6) | `disasters.famine.failedHarvestSpellChance` 0.45 to 0.6 |
| Seed 47 cut a year of table grain just before the farms brought in twice that | The grain cut for the table counts the crop standing on the farms (`tableGrainKg`) |
| The malthouse filled a half-year store of its own beside a full ale store, so malt climbed for years | It malts only what the ale store still lacks (`EconomySystem.storeWanted`) |
| Ale was planned for every head, but a tavern has 32 places, so from about 95 people the town cut grain for ale nobody could be served | Ale is planned for at most those places (`aleWantedPerMonth`) |

Seeds 31 and 41 collapse in years 8 to 9 and 3, in both runs.

## Why M5 still misses

Judging the same towns at every year from 24 to 50, not only at year 30, shows how close M5 is:

| Run | Seed-years that would fail | On grain | On malt |
| --- | --- | --- | --- |
| db895e7 | 48 of 1296 | 26 | 20 |
| 19caecd | 17 of 1296 | 15 | 1 |

At about 1 in 76, a run of 48 towns passes roughly half the time. A pass by luck would not mean the
cause is gone.

The grain does not pile up: the store is empty for 7 months of an average year. The town cuts about
20 kg a head each year, and the mill, bakery and malthouse use it up by December. The monthly
samples then depend on how early the harvest came in, and two failed harvests in years 22 and 23
make the refill after them look like a climb.

`agriculture.grainMargin` 1.3 did not help: 4 of the 7 seeds that finished under it still had failing
years. `economy.workshopStock.shareOfKeeping` 0.125 left more grain in spring, but in seed 0 the tavern
ran dry a month or two earlier each winter, so it was not taken.

## Left open

- M5 on grain, as above. Next to try: a mill that grinds one month ahead instead of over four, since
  flour rots sooner than grain.
- Malting less leaves middle-sized towns drier: years 18 to 25 now have about 4 to 5 months a year without
  ale, up from 3 to 4. Towns past year 38 have under 2.
