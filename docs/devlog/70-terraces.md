# 70: Terraces: hills read as raised ground

BRIEF: "Show elevation with cliff and slope tiles." Worldgen has hills, but a hillside rises only about
0.01 a tile, so no tile ever fell the half level that draws a cliff, and every screenshot was a flat plane.

| Before (seed 42, day 2) | After |
| --- | --- |
| ![before](70-terraces-before-seed42.png) | ![after](70-terraces-seed42.png) |

A bank on both sides of the camp in seed 7, and winter in seed 14:

![seed 7](70-terraces-seed7.png)
![seed 14 in winter](70-terraces-winter-seed14.png)

Seed 42 in autumn: the town and its fields stand on level ground, with banks beyond them:

![seed 42 in autumn](70-terraces-fields-seed42.png)

## What changed

- **The terrace step is in the renderer** (`src/renderer/terraces.ts`), not in worldgen: the heightmap also
  sets fertility, rivers and floods, so changing it would change how every town lives. The sim still walks,
  builds and farms on the heightmap as it is; a bank stops nobody.
- The ground is averaged, cut into levels of 0.125, and where the hill rises 0.007 a tile or more its edge is a
  bank, one to three courses high: the steeper the hill, the higher the bank. Gentler edges stay slopes,
  drawn as plain ground (there is no slope art).
- **A bank is one unbroken run** (`src/renderer/banks.ts`) of six tiles or more. It runs down into the ground at
  both ends and changes height by a course a tile at most, so no bank ends in a square cut. Shorter runs are
  dropped: where an edge runs down the screen only short slabs of wall face the viewer, lying apart on the grass.
- **High and low read apart**: a sunlit lip on the edge of the high ground, a shadow at the foot, and the low
  ground darker for four tiles in front of the bank, less so on snow.
- Roads, buildings, fields and the two tiles around a building or field have no bank, and the bank grows a
  course per tile away from them, so the camp and the town stand on level ground.
- **A bank is a sprite laid over the tile's own ground**. One set serves grass and worn earth, and one with a cap
  of snow serves snow. Nothing is lifted: feet, clicks and depth order are what they were. The highest bank ends
  above the feet of whoever stands on the low tile in front of it.

## Art

The old terrace sets painted their own darker grass and the rim of a slab into each tile, which drew as a dashed
stone ribbon. PixelLab painted one new picture instead: a bank zigzagging along the tile grid
(`assets/terrain/cliff/picture.png`, from the guide in `docs/devlog/cliff-art/`). `scripts/cliff-tiles.js` cuts
the wall out of it, pixel for pixel, and draws only the lip, the snow cap and the shadow at the foot. The picture
cost 20.1 generations (`art-budget.md`).

## Verified by

- `tests/renderer/terrain-tiles.test.ts`: ten seeds each draw five or more bank tiles within 20 tiles of the
  camp; no bank under a building, field or road.
- `tests/renderer/terraces.test.ts`: slope or bank by steepness, no short pieces, both ends of every bank at
  ground height, the low ground darker than the high, and in the drawn frame the bank shares its tile's foot,
  the ground lies under it and whoever stands there is drawn over it.
- `tests/art/cliffs.test.ts`: the files are what the scripts cut, hold no meadow, join from tile to tile, run
  out where a bank ends, and have a lip and a shadow.
- Screenshots of seeds 7, 14, 42 and 45 in spring, summer, autumn and winter: 0 placeholders.
