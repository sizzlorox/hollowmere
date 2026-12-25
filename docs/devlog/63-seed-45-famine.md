# 63. Why seed 45 starved from year 10

[Devlog 62](62-stone-houses.md) left this open: seed 45 went from 59 people to 8 by year 14, with 27 dead of hunger in
the 12-year balance run.

## The cause

Five harvests in a row fail. The seed fixes the weather (`harvestWeather`), and it gives a normal harvest until year 9:

| Year (the first is 0, here and below) | 8 | 9 | 10 | 11 | 12 | 13 | 14 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Share of a normal harvest | 0.95 | 0.22 | 0.12 | 0.21 | 0.29 | 0.30 | 0.91 |

That is the famine the brief asks for. But the town had 33 hands, food for 18 months and 14 grain fields, and it should
have lived through. Five habits of its own made the bad years deadly:

1. **The council planned for normal harvests.** After year 9 brought in 730 kg, the board still posted 300 kg a month
   from 9 farms. It ordered the next farm half a year later, then about one every two months. The harvest of year 10 had
   12 farms, and the town had hands for 18.
2. **The farmers ploughed grain back in.** They cut only what the mill and the herd draw. In year 12, with 17 dead of
   hunger, they brought in about 400 kg from 26 grain fields.
3. **The mill and bakery kept going.** Four kilograms of grain make one of bread. The bread was eaten on top of the
   ration, so it saved nobody, or it rotted.
4. **The malthouse kept malting** while less than a year of food was in store.
5. **Hunger fed on itself.** Starving hands bring in about a third of the harvest: 358 kg in year 11, against 1492 kg
   for the same weather in the fixed town. Meanwhile the council went on ordering farms, up to 29 for 7 people.

It was not spoilage (about 340 kg of the food pool in year 10, against 2000 eaten) or unstaffed jobs: the fields had 16
to 21 farmers until people began to die. The full quarry was resting as designed.

## The fix

- The board posts what the farms brought in after a failed harvest, so the council plans for another bad one.
- The council orders a farm at each meeting while the farms fall short, and stops at what the town has hands for.
- Farmers also cut grain for the table when a year of meals is not in store, as far as their hands go. A starving
  remnant of two still cuts none, so towns can still die out.
- On rations the mill and bakery stop, and nobody eats bread or cheese on top. Nothing is malted without a year of food.

No tuning in `data/sim.json` changed. The code is in `src/sim/systems/food.ts` (`townTable`), `economy.ts`,
`council.ts` and `town-board.ts`.

Each part was run on seed 45. None was enough before the last row:

| Seed 45 | Starved in years 11 / 12 / 13, up to the last month | People after 12 / 13 / 14 years |
| --- | --- | --- |
| Before | 16 / 17 / 8 (27 by the end of year 11) | 31 / 15 / 7 |
| Grain for the table only | 13 / 31 / 3 | 44 / 14 / 11 |
| Board only | 0 / 18 / 23 | 57 / 38 / 17 |
| Both | 0 / 13 / 26 | 57 / 45 / 22 |
| Both, and no bread or cheese on top | 0 / 2 / 33 | 57 / 54 / 25 |
| All of the above, with the mill, malt and farm orders | 0 / 0 / 0 | 58 / 57 / 58 |

The town has 62 people after 15 years.

## Balance

Twelve years, [seeds 0-9](63-balance-10x12.txt) and [the same with seed 45](63-balance-11x12.txt):

| | Seeds 0-9 | Seed 45 |
| --- | --- | --- |
| Deaths by starvation | 0 | 0 |
| M2 and M3 | pass, 10 of 10 | pass |
| M5: chains exercised, nothing stuck or unbounded | pass, 10 of 10 | **fail: grain "unbounded"** |
| M4 and M6 | fail: twelve years is too short, as before | |

Seed 45's M5 mark is an effect of stopping in the middle of the famine: its grain rises over the last three years, because
the town now keeps it for meals. Run on to year 15, the granary peaks at 1450 to 1700 kg every autumn and is down to
160 kg at the end, so it does not grow without limit.

## Checks

- `tests/sim/seed-45-famine.test.ts` plays seed 45 for twelve years. On the old code it fails with 27 starved and 31
  people left. It takes about three minutes.
- `tests/sim/lean-years.test.ts` covers each part of the fix.

## Left open

- The grain fields ignore the weather: a failed year still brings in a full grain crop. That helps a hungry town here.
  It is in the queue for the M4 and M6 balance step.
- Towns now stand bad spells better, so fewer may collapse. M6 needs 40-year runs to judge, which this step did not do.
