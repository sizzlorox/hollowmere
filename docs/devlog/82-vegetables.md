# 82: Vegetables, in turn with the grain

`data/sim.json` named a vegetable food group and a vegetable crop, but no such item
existed and every field grew grain.

- **The council chooses the crops.** At its first meeting in the second month of spring,
  before the sowing, it orders `rotate-fields`: vegetables on as many fields as the town
  will eat from, a third of them at most, and grain on the rest. The turn moves on round
  the fields, so none bears vegetables two years running. A town with one field, or in a
  famine, sows only grain. The chronicle says why, and leads to one of the fields.
- **A change of crop rests the soil** (`agriculture.rotationRestore`).
- **The harvest.** A field gives the crop it grew. The store takes a year's worth of
  vegetables (more when the town is short of food), and the farmers carry vegetables.
- **On the table.** Vegetables make up to a fifth of every meal at the store and of every
  load of food a villager takes home (`agriculture.tableCrops`). They rot faster than
  grain, slower in a cellar.
- **Variety.** They count as a kind of food for mood and in the inspector, and as a food
  group when the council judges the diet dull.
- **Growing time.** Vegetables need 650 degree-days, not 500. At 500 they were cut in
  midsummer, and the field lay bare for the rest of it.

Another table crop needs its item, its food group and an entry in `tableCrops`,
`plantingWindow` and `growingDegreeDaysToMature`, and its four pictures.

## See it

- `npm run check-harvest -- --crop vegetables` opens seed 42 on the morning its
  vegetables stand ripe and lets the town cut them.
- `82-vegetables/ripe.png`: green vegetable fields among the golden grain, Y3 M6.
- `82-vegetables/diet.png`: the diet under a villager's hunger bar lists vegetables, Y3 M8.
- `tests/sim/vegetables.test.ts` runs seed 42 for three years: vegetables on other fields
  each year, harvested, carried, eaten and counted in the variety.

## The towns before and after

Year 6 of three seeds, stocks as the year's average in kg:

| seed | | people | fields | food | grain | vegetables |
|---|---|---|---|---|---|---|
| 2 | before | 44 | 11 | 3770 | 70 | 0 |
| 2 | after | 44 | 15 | 4005 | 68 | 226 |
| 7 | before | 47 | 13 | 2534 | 38 | 0 |
| 7 | after | 46 | 17 | 2841 | 38 | 133 |
| 45 | before | 47 | 12 | 1997 | 12 | 0 |
| 45 | after | 39 | 13 | 2341 | 12 | 101 |

The council orders more grain fields to make up for those under vegetables. Seed 45 had
as many people as before in year 5 (36, before 35) and fewer in year 6. The balance runs
of M2 to M6 were not repeated.
