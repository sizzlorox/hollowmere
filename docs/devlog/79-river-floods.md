# 79: Floods come from the river

`Town.hasRiver` was a 40% draw on the seed, so a town with no river in sight could
flood and one on a river might never. A flood also wore every building of the
town and took its share of the whole crop.

- `src/sim/floodplain.ts` reads the generated map: a river in flood covers its
  bed and the ground within 6 tiles that lies no more than 0.03 above it. Lakes
  do not flood.
- A flood can come on a rainy day only while a finished building or a field of
  the town lies on that ground. The chance per rainy day is unchanged.
- It wears the buildings it reaches. The crop lost is scaled by the share of the
  town's field ground under water.
- The event carries the tile nearest the camp that went under.
- The debug menu's Flood follows the same rule. Its chronicle row counts the
  buildings under water, or says "The river floods, clear of the town".

A town that builds down to a river takes on the risk as it does so. In seed 42,
2 of 50 buildings stood within reach after two years; in seed 45, whose camp is
one tile from a river, 25 of 44, and it was flooded twice in its first four.

## What changed in the towns

Dropping the draw shifts the random numbers of every town, so
`tests/same-towns.test.ts` is recorded again. At the end of year 1, seeds 1-10 hold
16-18 people (15-18 before) in 8 houses each.

Three tests leaned on a chance death in seed 5. One now strikes its own accident;
the others share the seed pinned in `tests/sim/balance-seeds.ts`, now 7.

The balance at the brief's 50 seeds x 50 years was not run again here.

## See it

`npm run check-flood` presses Flood in seeds 45 and 14 at day 180:
"The river floods: 22 buildings under water; 15% of the crop lost", and "The river
floods, clear of the town".
