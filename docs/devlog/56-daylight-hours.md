# 56: Work and sleep follow the daylight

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

| Time | Before: out of doors / at work | After: out of doors / at work |
| --- | --- | --- |
| 16:32 | 14 / 8 | 14 / 9 |
| 18:02 | 14 / 11 | 6 / 1 |
| 19:17 | 14 / 9 | 0 / 0 |

Before, at 19:17:

![Before: work in the dark](56-dusk-before-1917.png)

After:

![Working at 16:32](56-dusk-working-1632.png)
![Knocking off at 18:02](56-dusk-knocking-off-1802.png)
![Indoors at 19:17](56-dusk-dark-1917.png)

`tests/sim/scorer-daylight.test.ts` covers summer against winter days in the scorer.
`tests/sim/day-rhythm.test.ts` runs the town on an autumn, a midwinter and a midsummer day, and loads a
save made while people knock off.

## Balance

4 seeds x 12 years: seeds 42, 3, 5 and 45, same machine, before and after this change. Full output:
[before](56-balance-4x12-before.txt), [after](56-balance-4x12.txt).

| | Before | After |
| --- | --- | --- |
| M2: first winter survived | 4 of 4 | 4 of 4 |
| M3: 40+ people within 15 years | 4 of 4 | 4 of 4 |
| M5: chains exercised, nothing stuck or unbounded | 4 of 4 | 4 of 4 |
| People at the end, seeds 42 / 3 / 5 / 45 | 64 / 60 / 62 / 23 | 64 / 60 / 58 / 29 |
| Deaths by starvation (all in seed 45) | 35 | 26 |
| Deaths by cold | 0 | 0 |

M4 and the collapse half of M6 fail in both runs; 12 years is too short to judge them, and no longer run
was made for this change. Shorter winter days cost the towns little because most of the economy is
counted by the day, not by the hour worked.

## Known limits

- Rest is still restored, and families still count as home together, from 18:00 to 06:00 all year.
- The herd still goes out from 06:00 and lies down around 20:00 all year, so in winter it grazes in the dark.
- A worker chilled on a midwinter afternoon does not get back to work that day: the light is gone first.
