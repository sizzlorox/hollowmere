# The HUD shows who lives in the town and what it has in store

The strip showed a head count and one food figure. It now has three rows:

1. date, season, time, weather, people (adults, children), buildings, then the
   map's animals and trees
2. food, firewood (and the winter days it lasts), building materials, tools,
   clothing
3. the mouse and keyboard controls

When a row is full, the map's counts and the per-material split give way. The
town's people, buildings and stock groups never do.

![Opening, seed 42](48-hud-stocks-opening.png)

![Second winter, seed 42 day 650](48-hud-stocks-winter.png)

## What each figure is

| Figure | Source |
| --- | --- |
| adults, children | living genealogy records, child under 13 |
| food | the food pool plus every edible stock, which is what the town eats from |
| firewood | the firewood stock; days = stock / (people x 0.1 kg) |
| building materials | every good a building can cost: log, plank, iron, stone |
| tools, clothing | their stocks, in units |

These are the town's store. Goods inside homes are not counted.

`tests/renderer/hud-town-stocks.test.ts` checks every figure against the
settlement each month for 18 months.

## Found on the way

The first winter screenshot read "27 people (20 adults, 0 children)". Children
born in the town have no needs or position, so the list of drawn villagers
leaves them out. The HUD now counts from the genealogy. The children are still
not drawn on the map (queue `manual:b46511ed`).

## Layout

`npm run check-layout` finds no overlap in any of its 20 states (1280x720 and
1920x1080). The strip ends at 58 px; it ended at 54 px with two rows.
