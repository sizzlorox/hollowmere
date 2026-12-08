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

## Results

RESULTS-PENDING
