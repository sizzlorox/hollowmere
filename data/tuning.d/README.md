# Tuning pieces

Every number the game is tuned by, one file per piece of the game. Code reads
them merged, from `data/tuning.ts`:

```ts
import simData from '../../data/tuning.js';
const { treeReach } = simData.logging;
```

`data/sim.json` holds what the pieces share, and what the checks that read it
directly need: the calendar, the seasons, who founds the town, the ages of life,
the villagers, the work loads, the goods that are not food and the stonework.
A new piece never edits it.

## Add a piece

1. Write `<piece>.json` here, shaped like the whole: `{ "<section>": { ... } }`.
2. Add its line to `index.ts`.

- **A section of its own** (`"rats": { ... }`) can have any name.
- **More of a section another piece started** goes in by the same path:
  `{ "needs": { "food": { "newValue": 1 } } }` adds one value to `needs.food`.
- **A new good, building or recipe** is an entry with a new `id` (a recipe: a
  new `outputId`) in `items`, `buildings` or `economy.recipes`. The merge joins
  those lists, in the order of the names in `index.ts`.
- A value has one owner. Giving one twice throws when the game starts, naming
  it. To change a value, edit the file that has it: `grep -r <name> data`.

Types come from the JSON itself. When code needs a wider one than the numbers
show, declare the interface in the module that reads them; the shared ones are
in `data/sim.d.ts`.

`tests/sim/tuning-registry.test.ts` checks that every file here has its line.
