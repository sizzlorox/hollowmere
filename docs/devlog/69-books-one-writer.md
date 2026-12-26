# 69: One writer for the books, and wildlife that ignores the axe

Follow-up to [68](68-books-and-shelves-agree.md), from the review of 45932fb.

## What changed in the town

- **Wild animals no longer change when a tree is felled at another moment.** Seed 42 had 577 animals on Y1 M6 D1 before
  45932fb and 294 after it, though the town kills no wild animals. Births and deaths drew from the same random stream
  as the trees, so one tree felled earlier or later rerolled every animal after it. They have their own stream now.
  An older save gets one made from its tree stream.
- **Food lost to a disaster comes off the store that was struck first**, then off the rest. It came off whichever
  shelves were emptied first.
- **A worker takes as much of a load as it can carry and there is room for.** It used to stay put when it could not
  carry the whole load.

Animals on day 150, through the game's own entry (`src/worker/index.ts`):

| Seed | b53429a | 45932fb | Now |
| --- | --- | --- | --- |
| 42 | 577 | 294 | 420 |
| 1 | 222 | 243 | 230 |
| 2 | 485 | 499 | 688 |

The numbers moved both ways between the first two, as a reroll does. This change rerolls them once more; felling a
tree no longer does.

## One way each

- `EconomySystem` is the only writer of `Books`, and `Books` holds the only copy of every amount. `state.food` reads it.
  The store rooms move goods on shelves and no longer hold the books. The rule `one-way-into-the-books` has no exempt
  file any more.
- Every haul starts in `haul.ts`: `postTrip` for whoever is free, `sendOnTrip` for one carrier, `sendOffLoaded` for a
  load made on the spot. 68 said this of `sendOnTrip`, but work loads and building materials still made their own. The
  new rule `one-way-to-start-a-haul` keeps it so.
- `Item.weightKg` is the weight of one unit. Some hauls recorded the whole load's weight there, and the carrier's
  strength was then counted wrong.
- `workLoads.roomFor` checks the ground and the books. Setting off had its own check for the ground.
- `SystemList.named` is gone. Only a test used it.

## Two tests back at full strength

- `tests/worker/render-state.test.ts` was cut from 30 ticks to 8 because nobody seemed to have moved by tick 30. Nobody
  is stuck: the founders bring the first wood to the site and are back in bed by tick 29. Before 45932fb they slept on
  their feet at the site. The test now follows all 30 ticks and the way back.
- `tests/home-stock.test.ts` looks at every kind of trip again, not only the trips home.

A carrier thinks afresh after every delivery, building materials included. That is intended, and a case in
`tests/sim/stores.test.ts` fails without it.

## Checks

- New cases in `tests/sim/stores.test.ts`, `tests/animals.test.ts` and `tests/haul.test.ts`.
- Seeds 1-10 keep the same people and houses in year 1, with food within 0.5% (`tests/same-towns.test.ts`,
  re-recorded).
- In the browser, seed 42 was saved on days 1, 5, 15, 30, 40, 50 and 60. Each save equals the headless town field for
  field. A save with two disasters loads as it was (`npm run check-save`).
