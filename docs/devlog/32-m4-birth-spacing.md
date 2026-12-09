# 32: M4 life expectancy, births spaced like a pre-industrial town's

Follows [29-acceptance-final](29-acceptance-final.md), bug 2. There, M4 passed in 9 of 10 surviving
seeds at year 40, with life expectancy from 9.9 to 35.5 y. Seed 4 was the outlier: one living
generation and 9.9 y.

## Why seed 4's people died young

Per-year trace of seed 4 on the code before this change (`out/diag/deep.ts`, a scratch script
outside the repo that runs the balance loop and prints the genealogy every year end):

```
y5  pop=49  kids<15=29  born=7  wives=9
y10 pop=88  kids<15=60  born=8  wives=13
y15 pop=134 kids<15=96  born=10 wives=18
y20 pop=176 kids<15=107 born=12 wives=27
y24 pop=234 kids<15=133 born=17 wives=45
```

Two-thirds of the town was under 15 for its first 15 years. The age pyramid could not be
plausible, and the town fed itself badly:

- **Fertility was about one birth per wife per year.** Pregnancy lasted 90 days
  (`gestationTicks` 129600), nursing blocked conception for 6 months, and the daily conception
  chance added about 50 days. That makes 320 days between births. A pre-industrial interval is
  2 to 3 years: 9 months of pregnancy and 12 to 18 months of nursing amenorrhoea.
- **Children do not feed a town.** A field needs an adult's hands; a child counts 0.25
  (doc 28, `harvestHands`). A town that is two-thirds children brings in few fields per mouth.
- **Hunger and disease strike at random ages** (`Genealogy.recordDeath`), so in a town that is
  mostly children, most famine and epidemic victims are children. Seed 4's failed-harvest spell
  (years 30, 31, 35, 38 to 41, `harvestWeather`) starves a town with few hands. Its deaths fall
  on the young, and so does its life table.

The judge was left as it was. This change fixes the birth rate.

## The change

`data/sim.json` `lifecycle`: `gestationTicks` 129600 → 388800 (9 months), `nursingYears`
0.5 → 1.5. With the 0.02 daily conception chance, births come about 2.4 years apart.

Test: `tests/lifecycle.test.ts` "a married, housed wife bears a child every 2 to 3.5 years".
Twelve couples, from age 18, for 20 years. Each child moves out so beds never limit births.
Before the change the test failed at a 0.88-year mean interval. It now passes, and it also
bounds a wife's total births to 5 to 10, so it cannot pass with no births.

## Two more causes, found by the first 12 x 40 run

Births spaced alone (`out/m4b-12x40.txt`) gave M4 **FAIL 7/11** with mean life expectancy
19.2 y. Starvation killed 1483 people, against 259 for disease. Seeds 3, 6 and 11 fell to
6-13 % of their peak.

- **Towns ate full meals until the granary was bare.** A store of 200 days at the harvest,
  then a failed harvest. The town ate full rations for 200 days, then nothing. Every unfed
  person-day killed 1/80 of a villager. `FoodSystem` now spreads the store over the days left
  to the harvest (`needs.ts rationShare`). Nobody starves at `settlement.rationSafeShare` 0.5 or
  more of a full ration (the 1944 Minnesota experiment). Below that the hazard rises linearly to
  an empty store's, which kills as it did before. Test: `tests/sim/food-rationing.test.ts`.
- **Conception ignored the larder.** Conception now scales with
  `min(1, foodReserveDays / lifecycle.fullFertilityFoodDays)` (360 days;
  `lifecycle.ts fertilityFoodFactor`). A town short of food has fewer children, as famine
  amenorrhoea and delayed marriage did. Test: `tests/lifecycle.test.ts`.

## Results

`npm run balance -- --seeds 12 --years 40 --jobs 4 --checkpoint out/m4c-12x40.jsonl` on
c458934. Seeds 1-3 ran before a restart, and the checkpoint resumed the other 9 (4381 s).

```
M3 growth: PASS 100.0% of 12 seeds reached 40+ within 15 years (need >= 60.0%)
M4 lifecycle: PASS 12/12 surviving seeds plausible at year 40 (need >= 90.0%);
  mean living generations 3.7, mean life expectancy 40.1 y
M5 economy: FAIL 11/12 (seed 3)
M6 disasters: PASS 10/10 types occurred across 12 seeds x 40 years
M6 collapse and recovery: FAIL 0 collapsed, 2 recovered — recovered [5 8]
causes of death: starvation=267 infant=312 disease=523 fire=13 wolf=6 accident=18
```

| seed | end pop | life exp. (y) | generations | under 15 | over 60 |
|---:|---:|---:|---:|---:|---:|
| 0 | 246 | 40.2 | 4 | 109 | 12 |
| 1 | 234 | 41.0 | 3 | 98 | 17 |
| 2 | 266 | 54.1 | 4 | 104 | 21 |
| 3 | 243 | 45.1 | 4 | 104 | 20 |
| **4** | **248** | **42.5** | **3** | 108 | 19 |
| 5 | 137 | 22.9 | 4 | 64 | 8 |
| 6 | 230 | 34.1 | 4 | 106 | 15 |
| 7 | 237 | 47.4 | 4 | 96 | 18 |
| 8 | 155 | 28.8 | 4 | 64 | 5 |
| 9 | 247 | 52.4 | 3 | 98 | 17 |
| 10 | 245 | 42.5 | 3 | 103 | 27 |
| 11 | 192 | 30.7 | 4 | 87 | 11 |

Seed 4 went from 1 generation and 9.9 y (doc 29) to 3 generations and 42.5 y. Every seed is
in the 15-60 y range.

### M6 collapse: open

Before rationing, 11 of 12 towns crashed below half their peak and seed 5 died out. Now two
do (seeds 5 and 8, down to 52 and 34 people), and both recover. That fits the brief's
"usually able to recover", but 12 seeds no longer show a collapse. I probed the lever
(`out/diag/ration.ts`, seeds 5 and 8, 40 y). Raising `rationSafeShare` to 0.65 or 0.8 still
collapses neither town (lowest 18 people), and it drops seed 5's life expectancy to 16 y with
2 generations. So the threshold trades M4 for nothing and stays at 0.5. M6 is judged on 50 x 50
in the final balance step. Whether a crashed town of 20-30 should ever die out (for example,
whether migrants rescue it every time) is a question for that step.
