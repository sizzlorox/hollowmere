# Y2 M5: follow shows the town, not a corner of it

Seed 42, day 495 (Y2 M5) 10:00 at 3x, Alden selected (`select=villager:0`),
1280x800, the inspector open from x 970. This is the URL of the wololo step
`app-day495-work-running`.

| Before (zoom 2) | After (zoom 1) |
| --- | --- |
| ![before](day495-follow-zoom-before.png) | ![after](day495-follow-zoom-after.png) |

Both frames are tick 713400.

## What was wrong

The HUD read 13 people and 18 buildings, but the frame showed about 8
buildings and a clump of 5 villagers by the dairy. The rest was forest.
The opening view frames the 8-settler camp at zoom 2 (`TOWN_MAX_ZOOM`).
The URL selection then started follow, which kept that zoom. Alden works
on the town's south-west edge, so a zoom-2 view centred on him held one
corner of the town.

## The fix

- When follow starts on a new villager or animal, it now zooms out to
  `FOLLOW_ZOOM` = 1 (`src/renderer/follow.ts`).
- It only does this while the zoom is still the framing's. The camera now
  counts the user's wheel zooms (`Camera.zoomCount`). Framing and follow set
  their zoom with `Camera.setViewZoom`, which is not counted.
- Once the user has wheeled to a zoom, a new selection keeps it. Follow
  never re-zooms frame to frame.

## Evidence

- `window.Hollowmere.villagers()` over 20 s of the live page counted the
  villagers whose foot is on the canvas:
  - Before: zoom 2, 6 to 10 of 12. Several of those were under the
    inspector.
  - After: zoom 1, 12 of 12. In the after frame, about 9 are left of the
    inspector, working at the dairy, the mill, the houses and the yard.
- `tests/renderer/follow.test.ts` uses these villager tiles. At zoom 2, 4 of
  the 12 fit in the clear map with their sprites. The test needs at least
  half.
- `npm run check-watch` still passes: 66.2% of villager pixels were
  identical across frames (the max is 80%), and 4/12 villagers changed tile.
- The same watch with `--select villager:0` passes too: 23.8% identical,
  with 6 distinct work-progress indicators.
