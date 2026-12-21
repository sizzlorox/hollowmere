# Villager needs move over a day

Every inspected villager used to read 100% on every bar, mood included. The
inspector read the real `NeedsComponent` values. The values themselves were
pinned: `Settlement.makeNeedsInput` told the needs engine that every villager
ate, drank and had company every minute of the day. Hunger, thirst and social
never left 1, and mood (the mean of the felt needs) sat at about 99% for
everyone alike.

Now:

- **Hunger.** Villagers eat at meals (`data/sim.json` `needs.mealHours`
  7, 12, 18), one hour each at `hungerRestorePerDay` 6. Before breakfast
  hunger reads about 77%. It never drops below the 60% where a villager goes
  looking for food, so the work day is unchanged.
- **Thirst.** Villagers drink at meals and at work breaks (`needs.drinkHours`
  7, 10, 12, 15, 18) at `thirstRestorePerDay` 4. Thirst bottoms out at about
  80% by dawn.
- **Rest.** Rest drops through the work shift (100% → 83% by 18:00) and comes
  back during the night's sleep. This was already true. It is now tested.
- **Social.** Company is the family at home in the evening and night. It
  drops a little by day. A villager who lives alone keeps losing it.
- **Mood.** Mood follows the needs, deaths and births. In a 2-year seed-42 run
  sampled at noon each month, 12 villager-samples are below 90% and the widest
  spread between villagers in one sample is 14 points.
  (`tests/sim/needs-day.test.ts`)
- **Warmth.** Warmth stays at 100% at 13 °C. That is correct: the comfort
  temperature is 10 °C, and a villager is only cold below it. In winter,
  warmth already falls.

Seed 42, Y1 M7 day 6 (13 °C), the same villager (Doireann, woodcutter):

| 06:00, asleep, before breakfast | 18:00, end of the work shift |
| --- | --- |
| ![dawn](y1m7-villager3-h6.png) | ![dusk](y1m7-villager3-h18.png) |
| hunger 77, thirst 82, rest 100, social 100, mood 94 | hunger 90, thirst 97, rest 83, social 90, mood 94 |

Reproduce: `npm run screenshot -- --seed 42 --day 185 --hour 6 --select villager:3 --out x.png`
(and `--hour 18`).
