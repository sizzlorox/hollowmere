# 68: The books and the shelves agree, at every minute

Follow-up to [66](66-storehouses.md) and [67](67-one-way-into-the-books.md).

## What changed in the town

- **A camp fire burns what lies at the camp.** It took a quarter of all the town's food, the cellar's included.
- **Food eaten, rotten or lost leaves the shelves at once.** The books went down first, and the shelves followed at the
  next full hour.
- **A workshop never loses what it made.** In a town piled over its capacity, the inputs were used and the output was
  thrown away.
- **A worker takes as much as there is room for.** A quarry used to rest when a whole load did not fit; now it rests
  when one stone does not.
- **Goods going out to a home hold no room in the stores.**
- **Nobody jumps after a haul.** A hauler picked up its old route where it had left it, up to six tiles away.
- **A bucket line keeps its people in place** when someone joins. The whole line used to shuffle by villager number.
- **Rot compounds.** One day of rot is the same in one step or in 1440.
- **A save with an unknown good on a shelf, or an unknown kind of haul, is refused by name.** Older saves still load.

## One way each

- `src/sim/books.ts` holds how much the town has, the food pool included. Goods come in by `economy.putBack` and go out
  by `economy.withdraw`, which settles the shelves too. (The store rooms still wrote it as well, until
  [69](69-books-one-writer.md).)
- A haul says what it is for (`HaulJob.kind`: goods, home, coat or store). `sendOnTrip` starts the trips to homes and
  stores (every haul since 69).
- `workLoads.roomFor` is the one check for room. `systems.get(Class)` is the typed way to a running system.
- The rule `one-way-into-the-books` now catches every way to write `state.food`. `cold-stores-from-data` catches every
  way to quote the cellar.

## The deaths in 66

66 left open why disease deaths rose from 27 to 35 and infant deaths from 15 to 21. The answer is chance and more
babies, not the stores.

A sick villager's daily risk rises only when the town is short of food, and an infant's never changes. So the deaths to
expect follow from the days people spent sick and the days infants lived. Six seeds (0-5), twelve years, before the
stores (ea66619) and now:

| | Before | Now |
| --- | --- | --- |
| Days on short rations | 0 | 0 |
| Days spent sick | 14901 | 13994 |
| Disease deaths to expect | 37 | 35 |
| Disease deaths | 34 | 45 |
| Days lived by infants | 114305 | 129053 |
| Infant deaths to expect | 23 | 26 |
| Infant deaths | 19 | 23 |

People spend no more days sick than before, and each sick day is as dangerous as it was. The 45 deaths against 35 to
expect are 1.7 standard deviations, most of it one outbreak-ridden town (seed 1: 18 against 11). There is nothing to
tune here.

Still open, for the balance step: grain is at zero in 42% of months since 66, against 2% before.

## Checks

- `tests/sim/stores.test.ts` ("the books and the shelves", "a workshop in a town piled over its capacity", and the
  loads), `tests/sim/bucket-line.test.ts`, `tests/haul.test.ts`. Each new case failed first.
- Seeds 1-10 keep the same people and houses in year 1, with food within 0.5% (`tests/same-towns.test.ts`,
  re-recorded).
- Seed 3 for 200 days with a disaster every 17 days and a reload every 40: no shelf ever held more than the books.
- In the browser: a save made mid-haul and the same save in the older format both load field for field, and a fire on
  day 110 of seed 42 took none of the food in the storehouse.
- The performance year costs 5623 of its 6250 units.
