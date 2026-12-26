# 70: The food pool is saved in the books, and older saves are brought up to date

Follow-up to [69](69-books-one-writer.md), from the review of 8c4c438.

## What changed for players

- **A villager carrying a load in an older save weighs what it should.** Such saves hold the weight of the whole load
  where the game now reads the weight of one unit, so 7 logs counted as 98 kg instead of 14 until they were put down.
- Older saves still load. They are written in the new format (version 4) when saved again. A game from before this
  change cannot open a version 4 save.

Town life is the same: the saves of seeds 1, 2, 3, 5, 42 and 45 equal those of the game before, field for field, every
ten days for half a year (`tests/same-towns.test.ts`, recorded with that older game: [74](74-field-for-field.md)).

## One way each

- The food pool is one of the economy's stocks, in the game and in a save. `WorldState.food` and `restoreFoodPool` are
  gone; `state.food` still reads the books. `getStocks` and `stockIds` include it.
- `EconomySystem.enter` is the only code that writes the books, for a founding, a load, goods in and goods out. It takes
  off the shelves what the books no longer have, so a load needs no step of its own for that. A town's economy is
  restored after its world, because the shelves stand in it.
- A save with a stock no store knows is refused, and so is one without an economy.
- `src/worker/save-versions.ts` holds the format's version and one step per older version. A field that changes place or
  meaning gets a step there; a field that is only added stays optional.
- `foundingState` (town-types.ts) makes a town's state. The food tests use it instead of a copy of its `food` getter.
- `economy.storedKg` is the one count of stored kilograms.

## Tests back at full strength

- The inspector test waits for a trip home, not for any trip.
- The save from before homes had stocks keeps its store and coat trips.
- The food-adding probe piles its food up, so a full town cannot drop it.

## Checks

- `tests/save-older-versions.test.ts` loads `tests/saves/version-3-mid-haul.save`, which the game at d2aecb0 wrote with
  two loggers on their way, with and without its live town.
- `tests/same-towns.test.ts` was re-recorded for the new format. People, houses and food are the same in all ten towns.
- In the browser, that file was picked with Load in a game of seed 7, played to the next midnight and saved again.
  `npm run check-save` passes.
