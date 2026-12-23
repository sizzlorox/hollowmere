# 52: Some famished towns die out, most regrow

Follows [43-acceptance-head.md](43-acceptance-head.md), where M6 failed: 10 of 50 towns crashed and
regrew, and none died. The BRIEF wants both. This changes tuning in `data/sim.json` only. No death
is scripted.

**In short: M6 passes with 2 towns collapsed and 6 recovered, and M2-M5 pass on the same run. The
run is 13 seeds x 40 years, not the brief's 50 x 50.**

## Why no town died

After a crash, one to four people were left with food that needed almost no work, so they waited
until births or newcomers refilled the town.

| Value in `data/sim.json` | Was | Now | Effect |
| --- | --- | --- | --- |
| `settlement.spentReserveSafeShare` | 0.75 | 1.0 | With no body reserve left, anything under full meals kills. Three-quarter meals used to be safe for good |
| `settlement.harvestLabour.choreHands` | 0.5 | 0.75 | Two starving adults bring in no harvest; ten still bring in more than the town needs |
| Meat per slaughtered sheep, cow, chicken, pig (kg) | 8, 40, 1, 15 | 3, 13, 0.3, 5 | Counted as dried meat. A herd living on hay alone fed about ten people a year from the autumn cull; now about three |
| Milk per cow per day | 4 | 1.5 | Same reason |
| `migrant.foodReserveDays` | 180 | 360 | Newcomers join only with a year of food in store |

The last one matters for M4 too. At 180 days (7df92c5), seeds 31 and 34 stood at one to three people
for years and were then refilled by newcomers. Both ended up alive but failed M4.

## Results

All numbers are from [52-town-collapse-balance.txt](52-town-collapse-balance.txt), sim commit
9f8b13b, started from an empty checkpoint.

| Criterion | Verdict | Evidence |
| --- | --- | --- |
| M2: 8 settlers survive the first winter in >= 70% of seeds | **PASS: 13 of 13 seeds** | "M2 strict: 11/13 seeds lost nobody in year one" |
| M3: >= 60% of seeds reach 40+ people within 15 years | **PASS: 13 of 13 seeds** | "median year reaching 40: 6" |
| M3: every council decision has a logged reason | **PASS** | "17452/17452 decisions logged with a reason" |
| M4: plausible age pyramid and life expectancy, 3+ generations by year 40 | **PASS: 11 of 11 surviving seeds** | "mean living generations 3.7, mean life expectancy 29.2 y". Lowest: seed 29, 18.2 y (the floor is 15) |
| M5: every chain exercised, no resource stuck at zero or unbounded | **PASS: 12 of 12 seeds alive at year 30** | "M5 economy: PASS 12/12 surviving seeds" |
| M6: each disaster occurs naturally | **PASS: 10 of 10 types** | "M6 disasters: PASS 10/10 types occurred across 13 seeds x 40 years" |
| M6: towns collapse and some recover | **PASS: 2 collapsed, 6 recovered** | "collapsed [34 5], recovered [45 15 37 0 30 43]" |

In the game, seed 5 at year 29 is a ruined, empty town. The chronicle names the last death, Elric,
aged 9, of starvation:

![Seed 5 after its last death](52-dead-town-seed5.png)

## Limits

- **13 seeds x 40 years, not 50 x 50.** I asked for 20 seeds; the run hit its two-hour limit with
  seeds 2, 6, 7, 8, 9, 10 and 11 unfinished, so nothing is known about them on this tuning. A 50 x 50
  run took 16 hours for doc 43.
- **The sample leans towards trouble.** It has all 10 seeds that crashed and recovered in doc 43,
  plus 31, 1 and 3. Do not read 2 of 13 as the collapse rate over all seeds.
- **Starvation is still the main cause of death**: 858 deaths in these 13 seeds. Life expectancy in
  the 6 recovered towns is 20-31 years, and 18 in seed 29, which is still regrowing: above the floor
  of 15, but not by much.
- **Outcomes are sensitive.** Seed 45 died out at 180 days of migrant food and recovered from 2
  people at 360. Later sim changes can change which towns die, so M6 needs checking again after them.

## Found on the way

1. **The council keeps giving orders in a town with nobody in it.** In the screenshot it orders a
   demolition in Y29 M4, after the last death in M3. Queued.
