---
name: learned-editing-the-town-s-books-economy-store-r-c14e8aa6
description: Editing the town's books (economy, store rooms) (learned by wololo from repeated agent work)
disable-model-invocation: true
---

# Editing the town's books (economy, store rooms)

Before editing src/sim/economy.ts or src/sim/store-rooms.ts, read the header of store-rooms.ts. The books are the Books object in src/sim/books.ts, held by EconomySystem (economy.ts); only economy.ts writes them, with books.enter, which settles the shelves too. StoreRooms (store-rooms.ts) is a GoodsKeeper that the economy consults through economy.keepIn(); it does not write the books. Keep capacity and placement logic (yard first, then stores; goods on someone's back keep their room) in store-rooms.ts, and keep book writes in economy.ts. Food has its own rule, one-way-into-the-books (src/**/*.ts): never assign state.food directly; use economy.putBack(FOOD_POOL, kg) or economy.withdraw(FOOD_POOL, kg). Edit with the editing tool, then run `wololo check` and `npm test` (vitest). Pitfall: a change that is right for one storage type can break the yard-first order, so test a full yard and a full store.
