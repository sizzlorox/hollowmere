# 67: One way into the books, no lost loads, cold from data

Follow-up to [66](66-storehouses.md).

- **One way in.** `economy.putBack(id, quantity, whenFull)` finds room for goods, food included, and writes the books.
  Before, food was put away by one call and added to the pool by its caller, and the trader wrote the books directly.
  New goods that find no room are left (`leave`). Goods the town already owns or has paid for are piled in the yard
  over its capacity (`pile`).
- **No lost loads.** What is on somebody's back keeps its room in the stores, so goods made meanwhile cannot crowd it
  out. Nobody picks up a load the books have no room for: the tree stays standing, the fish stay in the water.
  - A carrier who dies no longer takes goods along: food, firewood and stock return to the town, and a quarry's
    stone or a logger's logs are brought in.
  - Building materials go back to the yard for the next carrier. Before, the site waited for them for good.
- **Cold from data.** The economy, the board and the council ask `data/sim.json` `storage` which store is cold
  (`isColdStore`, `storeToBuild`). They used to look for the cellar by name.

Two lint rules keep it so: `one-way-into-the-books` and `cold-stores-from-data`.

Checks: `tests/sim/stores.test.ts` ("a load on somebody's back", "which store is cold"). The first year of seeds 1-10
is unchanged (`tests/same-towns.test.ts`), and the performance year costs 5816 of its 6250 units.
