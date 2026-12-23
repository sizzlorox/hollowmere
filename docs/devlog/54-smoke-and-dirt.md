# 54. Soft smoke, and wild dirt that is not a field

Two things were wrong in every town frame of seed 42.

| | Before | After |
|---|---|---|
| Day 495, 10:00 | [before](smoke-and-dirt/before-day495.png) | [after](smoke-and-dirt/after-day495.png) |

**Smoke** was a solid grey column of stacked, dark-rimmed knots, taller than a villager. It is now
2.5 small puffs a second (was 6), half see-through at birth and fading to nothing, from outline-free
art. Puffs rise at most 27 px above the chimney in the measured winter town; a villager is 41 px.
Six consecutive frames, 0.3 s apart, of one winter chimney (day 640, clock stopped, so only the smoke
moves): [1](smoke-and-dirt/smoke-1.png) [2](smoke-and-dirt/smoke-2.png)
[3](smoke-and-dirt/smoke-3.png) [4](smoke-and-dirt/smoke-4.png) [5](smoke-and-dirt/smoke-5.png)
[6](smoke-and-dirt/smoke-6.png), [the town](smoke-and-dirt/smoke-town.png).

**Natural dirt** was a hard-edged brown block that read as an abandoned plot. Grass now grows back
over some corners of every patch (`src/renderer/bare-ground.ts`), and summer and
[autumn](smoke-and-dirt/after-autumn-day570.png) draw a new pale worn-earth tileset with ragged
edges. Only field soil has furrows. The tiles are still dirt to the sim: nothing about movement or
balance changed.

## Not fixed

- [Spring](smoke-and-dirt/after-spring-day400.png) and winter keep the old packed-dirt tiles, so a
  spring patch is broken up but still has straight edges. Four spring tilesets were generated and
  rejected: all drew a grid when laid side by side, and one also read as a puddle. Queued.
- A villager can idle on the campfire's own tile; the old smoke hid it, now a head shows above the
  flames. Queued.

## Checks

- `tests/renderer/smoke-plume.test.ts`, `tests/renderer/natural-dirt.test.ts`
- `npm run check-smoke`: the running game's chimney smoke moves between frames and stays below a
  villager's height.
