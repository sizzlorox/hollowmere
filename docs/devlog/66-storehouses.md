# 66: Storehouses and cellars hold the town's goods

The game had a storehouse and a cellar, but no council ever ordered one, and nothing would have changed if it had.
Twelve years of seeds 42 and 3 ended with everything, up to 11 tonnes, lying at the camp.

## What changed

- **There is only so much room.** The yard holds 5000 kg, a storehouse 3000 and a cellar 2000 (`data/sim.json`
  `storage`). A full town leaves the harvest in the field, fells no more trees, rests the quarry and makes nothing
  heavier than what it is made of.
- **The council orders a storehouse** when the goods it expects by the next harvest would fill 85% of the room, and
  puts it before every workshop once 95% is in use.
- **The council orders a cellar** from 12 people on, when one would keep at least a fifth of what the town eats in a
  month from rotting.
- **People carry the goods in**, by day, at most 15% of the town at once and nobody hungry, cold or tired. What rots goes
  to the cellar, out of a storehouse too. Logs, stone, ore and clay stay in the yard until it is 80% full. Families fetch
  their food and firewood from the nearest place that has it.
- **Only what lies in a cellar keeps longer.** Before, one standing cellar would have chilled all the food in town.
- **A store that burns or falls to ruin takes its goods with it.** A burning storehouse used to cost a flat quarter of
  the town's food.
- **The inspector** of a store shows how full it is and what lies in it. A hauler's shows the trip.

The rules are in `src/sim/store-rooms.ts` (what lies where), `src/sim/systems/stores.ts` (the hauling) and
`src/sim/council-storage.ts` (the orders). Tuning is in `data/sim.json` (`storeKeeping`).

## Watched

Seed 42, year 1, day 200. The cellar holds the town's food:

![The cellar's inspector: 83% full, 1660 of 2000 kg, food, herbs, flour, milk and wild food](66-cellar-inspector-y1.png)

The storehouse holds the dry goods:

![The storehouse's inspector: 15% full, 455 of 3000 kg, firewood, hay, tools and other goods](66-storehouse-inspector-y1.png)

Day 106, soon after the storehouse was finished:

![Alden carries 15 food from the yard to the storehouse](66-hauler-to-storehouse.png)

## Found on the way

- Food lay in the storehouse while the cellar beside it stood empty. Haulers now move it.
- The council ordered a second cellar for 6 kg of milk. It counted a month of rot as thirty times the first day's, more
  than there was to lose.
- A cellar keeps the last crumbs of fish for months, and the council counted them as a food group in store, so seed 42
  got no forager's hut. A group now counts once there is a day's food of it for everyone.
- Goods in stores rotted every game minute, and herbs were topped up every minute after it. That made the performance
  test's year cost 6470 units of its 6250. Stores now rot once a day, as the yard does: 5770, against 5660 before this
  change.

## Balance

Four seeds, twelve years, [before](66-balance-4x12-before.txt) (master ea66619) and [after](66-balance-4x12.txt).
Every verdict is the same: M2, M3 and M5 pass, M4 and M6 fail. Twelve years is too short to judge those two, and
restoring them is a later step.

| | Before | After |
| --- | --- | --- |
| Average population in year 12 | 61.0 | 61.8 |
| Lowest food in store in any month | 751 kg | 1261 kg |
| Highest food in store | 6831 kg | 7799 kg |
| Deaths from hunger, cold or thirst | 0 | 0 |
| Deaths from disease | 27 | 35 |
| Deaths of infants | 15 | 21 |

Disease and infant deaths are up. Four seeds cannot tell whether that is chance, so the balance step should look at it.

The two towns that never had a store:

| | Storehouses and cellars in year 12, before | After |
| --- | --- | --- |
| Seed 42 | 0 and 0 | 2 and 2 |
| Seed 3 | 0 and 0 | 3 and 2 |

In year 1, seeds 1-10 keep the same people and end with 8-13% more food, most of them with one house fewer: the
storehouse and the cellar take that turn in the council's budget (`tests/same-towns.test.ts`, re-recorded).

## Checks

- `tests/sim/stores.test.ts`: the capacity limit, the hauling, the slower rot in a cellar, fire, ruin and saves.
- `tests/sim/council-storage.test.ts`: when the council orders each, and when it does not.
- `tests/ui/inspector.test.ts`: the stock and the room in both inspectors.

Four older tests watch a fixed day of a seeded town, or gave a town more food than now fits. Their days and stores
moved with the towns; what they check did not.
