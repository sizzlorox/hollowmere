# 61: Work and sleep follow the daylight

The night used to be 21:00 to 06:00 on every day of the year, while the sky darkened with the season's
own sunset. In autumn the town was fully dark from about 19:00 with everyone still at work.

## What changed

The hours of each day come from the climate's day length (`src/sim/climate.ts` `dayHours`), tuned by
`dayRhythm` in `data/sim.json`:

| Day | Work starts | Sunset, work ends | Bedtime | Work before |
| --- | --- | --- | --- | --- |
| Midsummer (day 90) | 05:00 | 21:00 | 22:00 | 06:00-21:00 |
| First of spring or autumn (day 0, 180) | 05:30 | 18:00 | 21:00 | 06:00-21:00 |
| Midwinter (day 270) | 08:30 | 15:00 | 21:00 | 06:00-21:00 |

- Work starts half an hour before sunrise, but never before 05:00.
- At sunset villagers knock off one by one over half an hour and walk home.
- The evening is a goal of its own, "spend the evening at home" (`src/sim/systems/evening.ts`). Those
  with a house are indoors and not drawn. Tent dwellers sit by the camp fire.
- The tavern still opens 19:00 to 21:00 and outranks the evening at home. Bedtime is never earlier than
  its closing time.
- Homes send for food, firewood and coats only in working hours, so on winter mornings the first trip is
  at 08:00 or 09:00.

## Watched past dusk

`npm run check-dusk` opens seed 42 on Year 1 M7 day 6 (sunset about 17:45), lets it run past dusk and
counts the villagers out of doors and at work. It is a gate step (`app-dusk`).

| Time | Out of doors | At work |
| --- | --- | --- |
| 16:31 | 14 | 12 |
| 18:00 | 10 | 0 |
| 19:15 | 3 | 0 |

The three still out at 19:15 are two tent dwellers by the camp fire and one villager at the well. Before
the change, in an earlier version of the same town, all 14 were out at 19:17 and 9 of them at work:

![Before: work in the dark](61-dusk-before-1917.png)

After:

![Working at 16:31](61-dusk-working-1631.png)
![Walking home at 18:00](61-dusk-knocking-off-1800.png)
![Dark at 19:15](61-dusk-dark-1915.png)

`tests/sim/scorer-daylight.test.ts` covers summer against winter days in the scorer.
`tests/sim/day-rhythm.test.ts` runs the town on an autumn, a midwinter and a midsummer day, and loads a
save made while people knock off.

## Balance

4 seeds x 12 years: seeds 42, 3, 5 and 45, same machine. Before is master at 6f4962a, after is that
master with this change. Full output: [before](61-balance-4x12-before.txt), [after](61-balance-4x12.txt).

| | Before | After |
| --- | --- | --- |
| M2: first winter survived | 4 of 4 | 4 of 4 |
| M3: 40+ people within 15 years | 4 of 4 | 4 of 4 |
| M5: chains exercised, nothing stuck or unbounded | 4 of 4 | 4 of 4 |
| People at the end, seeds 42 / 3 / 5 / 45 | 57 / 57 / 67 / 36 | 59 / 66 / 56 / 56 |
| Deaths by starvation (all in seed 45) | 21 | 3 |
| Deaths by cold | 0 | 0 |
| Deaths by fire | 9 | 13 |

M4 and the collapse half of M6 fail in both runs; 12 years is too short to judge them, and no longer run
was made for this change. Four seeds are too few to call the differences between the towns an effect of
the change.

The headless year of seed 42 costs 5159 of its 6250 units (`tests/perf.test.ts`).

## Known limits

- Rest is still restored, and families still count as home together, from 18:00 to 06:00 all year.
- The herd still goes out from 06:00 and lies down around 20:00 all year, so in winter it grazes in the dark.
- A worker chilled on a midwinter afternoon does not get back to work that day: the light is gone first.
