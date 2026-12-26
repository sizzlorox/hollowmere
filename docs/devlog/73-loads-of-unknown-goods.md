# 73: A save with a load of an unknown good is refused

Follow-up to [71](71-rot-through-the-books.md) and [72](72-room-under-the-speed-limit.md), from the review of e135ff2.
Towns play as before: the ten towns of `tests/same-towns.test.ts` are the same to the last byte of their saves.

## What was wrong

A save that named a good the game does not know was refused when the good lay in the books, a store or a pile, but not
when someone carried it. The town opened with a villager holding something no store takes. Now such a save is refused by
name, and the running town stays as it was. Both places a save lists loads ask `savedLoadProblem` (`src/sim/storage.ts`).

## One way each

- `postedStocks` (`src/sim/town-board.ts`) is what both the council and the townspeople hear of the stock. It lists meals
  set by even when there are none, going by the good's `mealsSetBy` and not by its id.
- `SAVE_SCHEMA_VERSION` comes from `src/worker/save-versions.ts` alone; `save.ts` no longer passes it on.
- Courtship is remembered for the world, by its structure version, the day and the number living, as
  `src/sim/home-stock.ts` does it. It had the list of villagers and their world both.

## Checks

- `tests/save-older-versions.test.ts`: version 3 and today's saves, each with no economy, an unknown good in the books,
  on its way or in someone's hands, and a load with no amount.
- `tests/sim/civic-buildings.test.ts`: townspeople hear that the food pool is empty.
- `tests/sim/lifecycle-fertility.test.ts`: a suitor who comes to town or comes of age is courted that day.
