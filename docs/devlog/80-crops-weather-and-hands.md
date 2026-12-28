# 80: Crops need warmth, water and hands

The grain fields grew by a fixed factor per season, brought in a full crop in a
failed year (queue ac80c7b8) and cut themselves on the day they ripened.

- **Warmth and water.** `climate.ts` now keeps the water in the ground: rain fills
  it, and a twentieth dries off each day. A crop grows by the day's temperature
  over 5 °C (fastest from 13 °C) times how moist the ground is. Both come from the
  climate the player sees. Sown on day 60, grain ripened between days 184 and 200
  in the towns watched (seeds 42 and 7); a dry summer makes it later.
- **The year's harvest.** A field yields the share the season left
  (`Disasters.cropShare`): the harvest weather, less storms, floods and blight.
- **Hands.** A ripe field takes two days of one farmer's work (16 hours at work on
  it) before its grain comes in. Ripe fields get their farmers before other fields.
- **Frost.** On each day of frost a standing crop, ripe or not, is lost with a
  chance of 15%. None stands into the winter. The field is sown again in spring.
  In seed 42's second year this takes the one field sown late in spring.
- The inspector says "cutting the ripe grain, 40% done", or "ripe grain, 40% cut;
  no worker".

Saves from before this load: the ground starts moist and no field is part cut.

## See it

`npm run check-harvest` opens seed 42 on the morning the grain stands ripe, clicks a
field and lets the town cut it (`80-harvest/cutting.png`).
`tests/sim/crop-weather.test.ts` compares a warm wet year (full harvest) with a cold
dry one (nothing before the frost), leaves a field with nobody on it, and follows
seed 42's second harvest minute by minute, through a save.

## Balance

Run on the LAN worker: seeds 0-3, 12 years, the code before
(`80-balance-4x12-before.txt`) and after (`80-balance-4x12.txt`).

| | before | after |
|---|---|---|
| people in year 12, average | 59.0 | 60.0 |
| starved | 0 | 0 |
| median year of 40 people | 6 | 6 |
| M5 at 12 years | 4 of 4 | 2 of 4 |

The two M5 failures are "unbounded" grain in seed 2 and leather in seed 1. Seed 2's
harvest failed in year 10 (0.42 of normal), which emptied the granary: a yearly
average of 4 kg, then 89, then 136 as it filled again. Seed 1's leather went from 9
to 18 kg. At 12 years the judge compares single years; M5 is judged at 30.

So the same seeds ran for 30 years (`80-balance-4x30.txt`): M2 to M5 pass, 4 of 4,
with nothing unbounded, and nobody starved. M6 needs the brief's 50 x 50: no town
collapsed here, before or after.

That run had one fix this commit does not hold. In long runs the bucket line at the
well crashed on a grown-up born in the town (`well.ts` `bedBound`), with or without
this change; step 159 has the fix on its branch, and the run borrowed it.

The 50 x 50 was not run again. Step 159 tunes the famine rules and has to run it with
both changes in.
