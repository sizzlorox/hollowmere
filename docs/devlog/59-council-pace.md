# 59. The council works through the month

Player report: at 100x a new town showed nothing new from day 5 to day 30. The council met once a month
and spent its whole budget at the first meeting.

## What changed

- **It meets every week**, and between weeks on the day it can pay for the order it put off, if a builder
  is free. A new town now orders on days 0, 0, 6, 11, 19 and 27. Before, it was 0, 0, 30 and 30.
- **The budget comes in day by day** (26 a month, was 10 all at once) and at most 10 can be saved up. Once
  an urgent order has to wait, cheaper and less urgent ones wait behind it.
- **It opens no more sites than it has builders for**: one per two grown-ups, less the sites and repairs
  already under way.
- **It mends nothing while the town burns.** Meeting weekly, it had a burnt house repaired beside the fire,
  which set it alight again: one test fire went from 9 days to 29. It is 9 days again.
- The chronicle still gives the reasons for every order. A deferral now says whether the budget or the
  builders ran out, and which order the others wait behind.

It still knows only the town board, and waits a month or two before ordering the same kind of building again.

Tuning is in `data/sim.json` (`council`). The code is `src/sim/council-meeting.ts`, used by both the game and
the balance runs.

## Watched

Seed 42 played at 100x from day 1 to day 30, with a save and a reload on day 16 in the second picture.

| Before | After |
| --- | --- |
| ![Day 30 before: house, lodge, woodcutter and well](59-day30-before.png) | ![Day 30 after: also a mill and a bakery](59-day30-after.png) |

`npm run verify-council-pace` (gate step `council-pace`) runs seeds 1-10 for 30 days. It fails unless each has
an order after the opening by day 10, 6 buildings by day 30, no site open for more than 4 days and no deaths.
All ten have exactly 6 buildings (4 before), so there is no slack in that number.

## Balance

Seeds 0-9, 12 years, the same code base with and without this step
([before](59-balance-10x12-before.txt), [after](59-balance-10x12-after.txt)):

| | Before | After |
| --- | --- | --- |
| M2: first winter survived | 10 of 10 | 10 of 10 |
| M3: 40+ people within 15 years | 10 of 10 | 10 of 10 |
| M5: chains exercised, nothing stuck or unbounded | 10 of 10 | 10 of 10 |
| Median year reaching 40 people | 6 | 5 |
| People after 12 years, average | 60.8 | 61.4 |
| Deaths by starvation or cold | 0 | 0 |
| Deaths by fire | 13 | 16 |
| Deaths by disease | 49 | 59 |

M4 and the collapse half of M6 fail in both; 12 years is too short to judge them.

An earlier tuning (30 a month, no wait for fires) lost 29 people to starvation in seed 45. The final one loses
none there, but outcomes swing a lot between small changes, so that is one town, not a promise.

## Speed

More buildings sooner put a simulated year 9% over what the speed test allows (6,812 calibration units). The hot loops were trimmed
without changing any outcome (the saved state after 400 days is byte for byte the same for seeds 42 and 5).
A year now costs what it did before this step: 5,962-6,232 calibration units against 6,057-6,216 in the same
session. The limit is 6,250, so **both versions are close to it**, and on a busy machine both sometimes went over.

## Tests that moved

Nine test files watched a date on which the old council happened to have built something, or not yet built it.
They now use dates (or, for two winter sites, an order placed by the test) that show the same thing.
