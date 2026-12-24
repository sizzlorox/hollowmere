# 54. Soft smoke, and wild dirt that is not a field

Two things were wrong in every town frame of seed 42.

| | Before | After |
|---|---|---|
| Day 495, 10:00 | [before](smoke-and-dirt/before-day495.png) | [after](smoke-and-dirt/after-day495.png) |

**Smoke** was a solid grey column of stacked, dark-rimmed knots, taller than a villager. It is now
2.5 small puffs a second (was 6), half see-through at birth and fading to nothing, from outline-free
art. Puffs rise at most 28 px above the chimney in the measured winter town; a villager is 41 px.
Over snow the puffs are shaded a darker grey: pale ones showed only their rims, like bubbles.
Six consecutive frames, 0.3 s apart, of one winter chimney (day 640, clock stopped, so only the smoke
moves): [1](smoke-and-dirt/smoke-1.png) [2](smoke-and-dirt/smoke-2.png)
[3](smoke-and-dirt/smoke-3.png) [4](smoke-and-dirt/smoke-4.png) [5](smoke-and-dirt/smoke-5.png)
[6](smoke-and-dirt/smoke-6.png), [the town](smoke-and-dirt/smoke-town.png).

**Kiln smoke** was painted into the bloomery and charcoal kiln pictures, so it never moved. Their
manifest entries now say how many top rows hold only smoke (`paintedSmokeRows`); the renderer leaves
those rows out and live puffs rise from the vent. The PNGs are unchanged.

**The campfire** was drawn over everyone, with its smoke starting inside the flames. The flame is
now sorted by depth among the villagers, the smoke starts at its tip, and a villager on the fire's
own tile is drawn beside it (`src/renderer/stand-beside.ts`, a list of such tiles every walk glide uses).

**Natural dirt** was a hard-edged brown block that read as an abandoned plot. Grass now grows back
over some corners of every patch (`src/renderer/bare-ground.ts`), and pale worn earth frays into the
grass in tufts and specks, in summer, [autumn](smoke-and-dirt/after-autumn-day570.png),
[spring](smoke-and-dirt/after-spring-day400.png) and winter. PixelLab's tilesets always drew a rim
or a grid between the two grounds (six tries), so at the time a script laid the edge tiles from two
of its solid tiles, flagged as stand-ins; [58](58-worn-earth-art.md) replaced them with PixelLab art.
Only field soil has furrows. The tiles are still dirt to the sim: nothing about movement or balance
changed.

## Not fixed

- The sim still lets a villager idle on the campfire's own tile; only the drawing steps aside.

## Checks

- `tests/renderer/smoke-plume.test.ts`, `kiln-smoke.test.ts`, `stand-beside.test.ts`,
  `natural-dirt.test.ts`, and `tests/art/worn-earth.test.ts`
- `npm run check-smoke`: the running game's chimney smoke moves between frames and stays below a
  villager's height.
