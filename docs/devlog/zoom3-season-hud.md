# Zoom 3 and the one-season HUD

Findings d8eadbed (zoom > 1 broken), f4ee7033 and 5c683e7b (HUD shows an art
season and a sim season).

## Zoom

![seed 42, day 100, villager 3 selected, zoom 3](zoom3-day100.png)

`npm run screenshot -- --day 100 --seed 42 --select villager:3 --zoom 3 --out docs/devlog/zoom3-day100.png`

The selected-tile diamond, the villager standing on it and the house next to it
are all drawn at 3x and line up: tiles and sprites scale together
(`spritePlacement` in camera.ts scales each sprite by the zoom and places it
by its foot anchor). Visible tiles go from 1241 at 1x to 217 at 3x, both with
0 placeholders. The zoom fix was already in the code; this capture confirms it.

## Season

Before: the overlay printed `art loaded  season <ctx.seasonIndex>` and the sim
feed printed `season <sim season>`. The `S` debug key cycled `ctx.seasonIndex`,
so the two could disagree until the next sim season change.

Now the HUD prints one season, the sim's (SimFeed). The overlay line reads only
`art loaded`. The `S` key is gone, so the drawn season (`ctx.seasonIndex`) is
always the sim's. tests/renderer/overlay-hud.test.ts checks this at day 100
(Summer). It also presses `s`/`S` and checks that neither the drawn season nor
the HUD season moves.
