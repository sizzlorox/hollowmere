# 71: Rot goes through the books' one writer

Follow-up to [70](70-food-pool-in-the-books.md), from the review of 3033ecb. Players see no change: the ten towns of
`tests/same-towns.test.ts` are the same to the last byte of their saves.

## One way each

- `Books.enter` (`src/sim/books.ts`) is the only way to write the books, and it settles the shelves itself. `Books.set`
  is gone. The day's rot of goods had used it and skipped the shelves.
- The food pool says what it is where it is declared (`STORED_GOODS` in `src/sim/storage.ts`): `mealsSetBy`. Such a good
  rots with the larders before the day's meals, not with the other goods, and is never bartered away. The economy no
  longer asks for the pool by its id.
- The rule `one-writer-of-the-books` refuses `books.set`, `delete` and `clear` in `src/`.

## Checks

- `tests/sim/stores.test.ts`: after a day of rot, the shelves have heard of every good the books lost.
- `tests/sim/economy-herd-restock.test.ts`: a town with a full food pool and nothing else to spare buys no cattle.
