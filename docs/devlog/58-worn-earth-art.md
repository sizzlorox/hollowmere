# 58. Worn earth drawn by PixelLab

The 42 grass-to-worn-earth edge tiles of natural dirt were laid by a script ([54](54-smoke-and-dirt.md))
and counted as stand-ins. They are now PixelLab art, and `node scripts/validate-manifest.js` prints
`stand-ins: 0`.

The dirt patch south-east of the seed 42 camp, 11:00, clock stopped, same place in every pair:

| | Before (script) | After (PixelLab) |
|---|---|---|
| Spring, day 400 | ![](worn-earth-art/before-spring.png) | ![](worn-earth-art/after-spring.png) |
| Summer, day 495 | ![](worn-earth-art/before-summer.png) | ![](worn-earth-art/after-summer.png) |
| Autumn, day 570 | ![](worn-earth-art/before-autumn.png) | ![](worn-earth-art/after-autumn.png) |
| Winter, day 1710 | ![](worn-earth-art/before-winter.png) | ![](worn-earth-art/after-winter.png) |

Autumn draws the summer tiles, as all autumn ground does. In winter snow hides this patch on most
days, so that pair is from the start of Year 5's winter, when the snow is still thin. The frames are
800x360 crops of a 3400x2700 window, because the town no longer reaches the patch in a normal one.

**Winter had a second fault**: where a snow-covered tile met bare earth, the earth stopped on a
straight tile line (the lower right sides in the before frame). Snow is drawn as grass in winter, but the tile picker
folded the dirt away before the snow. It now folds the snow first (`groundPick` in
`src/renderer/terrain-tiles.ts`), so snow frays into the earth like any grass. In spring and autumn,
earth touching a snow-covered tile still stops on a tile line: there is no snow-to-earth art.

Beside water the earth stopped on a straight tile line too: a tile touching water draws its dirt as
grass (there is no dirt-water art), but its neighbour still drew the corners they share as earth.
Those corners are now grass to both (`nearWater` in the same file).

## How the rim was avoided

A connectable tileset asks for an edge, so it gets one. Instead each season is one 256x128 piece of
meadow on the tile grid, holding all 14 mixed corner tiles, and `inpaint_image` paints only the band
between the two grounds:

1. The guide ([spring](worn-earth-art/guide-spring.png), [summer](worn-earth-art/guide-summer.png))
   shows the season's own PixelLab grass and earth with the band blanked to flat grey, and a
   [mask](worn-earth-art/guide-mask.png) for that band. With a border left in the guide, the tool
   kept it.
2. The band's two sides wander. With smooth sides the edge came out straight along the tile grid.
3. Winter is the spring picture with its grass turned to snow by `edit_image`, colours locked by
   `reduce_colors`. Inpainting snow directly drew a blue rim, a grey band, or stringy threads.

`scripts/worn-earth-tiles.js` cuts the 42 tiles from the three pictures, pixel for pixel, and writes
their manifest entries. `scripts/derive-worn-earth.js` is gone.

Seventeen results were rejected on the way. The step cost 182.1 generations and left 582.9
([art-budget.md](art-budget.md)).

## Checks

`tests/art/worn-earth.test.ts`: the tiles are what the script cuts; none is a stand-in; locked
palette; each corner shows its ground; neither ground changes shade by more than 5 grey levels where
they meet (no rim; the firm-edged field soil set fails the same measure); a pixel row changes ground
more than 3 times on average (frayed); no grid when laid out. `tests/renderer/terrain-tiles.test.ts`:
winter snow frays into bare earth.
