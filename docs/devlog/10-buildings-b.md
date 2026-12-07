# 10 — Building art B: crafts, care, community and the rest

Every building type in `data/sim.json` now has art for every state of the
sim's building state machine, plus winter. Part A drew 18. This step draws the
other 11: smithy, tailor, potter, herbalist (the brief's herbalist and healer),
well, tradingPost, and the types the brief does not name but the sim builds:
bloomery, tanner, dairy, charcoalKiln and field.

![The 11 new types beside the real camp, summer, seed 42 day 120](10-buildings-b.png)

![Same district in winter, day 290](10-buildings-b-winter.png)

## What was made, and why this way

The pool was at **453.5**, only 53.5 above the 400 floor. At part A's rate
(`create_object_state` at 10 a state) this step would cost about 500. So:

- **Actives (paid, 49):** 9 `create_object_pro_flash` objects with part A's
  settings: high top-down, locked palette, the same 64x64 reference crop as
  `style_image`, 128 px for 2x2 and 64 px for 1x1.
- **Stages and winter (free):** `pixelart_workbench` edits of each building's
  own active picture, so a scaffold, a damaged building and a ruin are
  recognisably that building on the same canvas and anchor:
  - winter: inside the roof outline, roof colours map to snow white and snow
    shade (the bloomery also gets its furnace shoulders, the well its rim, the
    potter its kiln dome);
  - under construction: the roof is erased and bare rafters and a purlin are
    brushed over the standing walls (the bloomery's stack is half built, the
    well is a stone ring with two bare posts);
  - damaged: the weather half of the roof goes a shade darker and dark holes
    are brushed through it (the bloomery goes cold, the well loses planks);
  - ruin (the generated nine): the roof is erased above a jagged break, with
    a few charred posts still standing. The fallen roof lies heaped inside the
    walls as ash, stone and charred timber; its own pixel pattern is
    colour-mapped, so the heap has texture. The walls are burnt black only at
    the break and keep their own colours below, the way part A's ruins read.
    The first pass charred the whole stump, and in the game it drew as a
    black rectangle.
- **charcoalKiln and field (free):** no room was left for a paid active, so
  both are drawn with locked-palette brushes from a blank canvas. The kiln is a
  turf-covered earth clamp with a vent, an ember glow, a log stack and a
  charcoal heap. The field is a plot marker, not a building: boundary pegs, a
  string and a scarecrow. The soil and crops come from terrain-tiles and crop
  art, so the marker leaves them visible.
- `planned`/`cleared` reuse part A's shared stake sites. `materials` reuses the
  scaffold and `abandoned` the damaged image, the same rules as part A.
- **Smoke points:** `chimney` on every standing entry of the smithy (forge
  chimney), bloomery (furnace mouth), potter (kiln vent), herbalist, dairy and
  charcoal kiln. Today the sim only lights housing hearths
  (`settlement.hearthBurning`), so these points smoke once the sim reports a
  workshop fire. The screenshots set `hearth` on them to show where the smoke
  rises.

`assets/buildings/buildings-b.spec.json` records every id, prompt and edit.
`node scripts/building-manifest.js assets/buildings/buildings-b.spec.json`
writes `assets/manifest.d/buildings-crafts-care-community.json` (99 entries).
The script now also takes `tool: "pixelart_workbench"` entries.

## In the engine

The screenshots come from a scratch Playwright script, not shipped. It
appends one of each new type, plus a row of stages, to the render state the
worker streams, beside the real seed 42 camp. The sim itself is unchanged.
`placeholderCount` is 0 in both shots (day 120 and day 290). The new art fixes the
two placeholders part A left in the real camp, the smithy and tailor sites.

## Still open (queued)

- Stages are pixel-tool edits, not `create_object_state` as the brief asks.
  Regenerating them (~440) and making real actives for the kiln and field (10)
  needs a human to raise the floor or wait for the 2026-12-21 reset.
- The brief's school, chapel/gathering hall, burial ground (grave markers),
  town board and bridge are not building types in `data/sim.json`, so the
  renderer never asks for them. Their art waits on the sim adding them.

Verified with `tests/art/buildings-crafts-care-community.test.ts` (keys, own
fragment, provenance edit -> own active, palette, footprint width, anchors,
more snow in winter, ruin lower than the building, smoke points on the
drawing) and the new block in `tests/renderer/manifest-coverage.test.ts`. That
block reads every type from `data/sim.json` and checks each sim state resolves
to its own key through sim-feed -> entityArt. Before this art it failed 99
cases.
