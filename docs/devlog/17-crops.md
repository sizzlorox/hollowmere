# 17: Crops by growth stage, fire and smoke sprites

Brief, rendering: "smoke from chimneys while hearths burn; fire effects; crops
visibly growing in stages".

![Spring: grain and vegetables sown and sprouting, a fallow plot](17-crops-spring.png)

![Autumn: grain growing and ripe, fallow stubble, vegetables growing and ripe, a fire, chimney smoke](17-crops-autumn.png)

## What was made (assets/manifest.d/crops-fire-smoke.json)

- **Crops**: `crop/<crop>/<stage>` for every crop in `data/sim.json`
  (`agriculture.growingDegreeDaysToMature`: grain, vegetables) x every stage
  the renderer is fed (`render-state` `CROP_STAGES`: sown, sprouting, growing,
  ripe), plus `crop/fallow`. Each is a 64x48 overlay standing on the field's
  own planted/tilled soil tile, anchored on the tile centre (32, 32):
  - grain: raked ridges with seed, then 3 px shoots, knee-high green tufts,
    and tall golden ears;
  - vegetables: dibbled mounds, two-leaf seedlings, leafy rosettes, then
    cabbage heads, beets and carrots showing their shoulders;
  - fallow: old stubble pairs and weed tufts.
- **No stubble or frost-damaged keys**: the sim has neither state. A harvest
  resets growth to 0, so the field draws as sown again; a frost kill or worn-out
  soil clears the crop to fallow (`src/sim/economy.ts` `growFields`). Fallow
  therefore carries the stubble look. Inventing keys the sim can never ask for
  would only be dead art.
- **Effects**: `effect/fire`, an 8-frame looping flame at 12 fps, anchored at
  its hot bed on the burning tile's centre. `effect/smoke` is one chimney puff
  over 8 frames, born small and dense, swelling, then thinning away.

## Budget: zero generations

`get_balance` read **404.5** generations against the fixed **400** floor
(docs/devlog/art-budget.md), so any paid generation would have broken the stop
rule. Everything here was made with the free subscriber tools:

- crops: `pixelart_workbench draw`, one locked-palette grid layer per sprite
  (plant stamps laid on the furrow rows of the tile diamond, back to front);
  each entry records its drawing id and the recipe URL;
- fire and smoke: `vfx_workbench` parts `campfire` and `smoke_puff`, recoloured
  to locked-palette ramps, then `pixelart_workbench` `edit map_colors` for the
  one off-palette outline colour each export carried, and `join` to lay the
  frames out in one row.

## Renderer

- `src/renderer/systems/effects.ts`: `fireSprites` puts a flame sprite on
  every burning tile, each tile at its own loop phase so a blaze does not
  flicker in step. `smokeSprites` puts a puff sprite on every live puff, with
  the frame picked from the puff's age. The puffs still rise and drift with
  the wind as before. `EffectsSystem` draws them from pooled sprites once the
  art is loaded. The old drawn triangles and circles only stand in without it.
- **Bug fixed, found by looking at the screenshot**: the crop placeholder
  atlas frames were named `crop/<crop>/<stage>`, exactly like the manifest
  keys. `frame-render` reads "texture equals placeholder name" as "no art", so
  crop art could never draw, and the first screenshot showed the placeholder
  furrows. The placeholders are now `field/...`. A new coverage test fails if
  any placeholder frame shares a name with a manifest key.

## Screenshots are staged

Nothing in the live sim creates economy fields: `EconomySystem.addField` has
no caller (queued finding, first noted in devlog 16). So a natural game shows
no field. Both shots were taken with a temporary, uncommitted hook in
`render-state.ts`, now reverted. It added five 3x3 fields just south-west of
the camp: grain, grain, fallow, vegetables, vegetables at growth 0.1 / 0.3
(spring, day 75) or 0.6 / 0.9 (autumn, day 230). In autumn it also lit two
burning tiles and set `hearth` on every built building.

`npm run screenshot -- --day 75|230 --hour 12 --width 1920 --height 1080`
saved `17-crops-spring-full.png` and `17-crops-autumn-full.png` as captured.
`17-crops-spring.png` and `17-crops-autumn.png` are the region (300, 290,
960x400) of those, scaled 2x nearest-neighbour so the plants can be seen;
nothing is redrawn.

## Verification

- `tests/art/crops-fire-smoke.test.ts` reads the real fragment and PNGs. It
  checks that exactly the crop x stage matrix plus fallow and two effects are
  registered, the locked palette, and every plant (8-connected blob) foot
  inside the tile diamond. It checks that each stage stands taller than the
  last, that sown has no green, that ripe grain is golden and ripe vegetables
  show produce, and that fallow is sparse stubble. Fire must have 8 distinct
  looping frames anchored at its base, and the smoke puff must swell then
  thin. It also checks provenance.
- `tests/renderer/manifest-coverage.test.ts` runs sim growth, then
  `cropStage`, then `buildEntities`, then the real art lookup. Each crop in
  `data/sim.json` at each stage must resolve to its own key with the file on
  disk. A harvested field must draw sown and a fallow field crop/fallow. No
  two keys may share a file, the effects must be animated, and no placeholder
  may be named like a key.
- `tests/renderer/effects.test.ts` checks that without art there are no
  sprites. With art there is one flame per burning tile, footed on the tile
  centre, cycling every frame within a second, and neighbours are out of
  phase. There is one smoke sprite per live puff, at the puff, and the
  youngest puff draws frame 0, earlier than the oldest.
- `npm run validate-art`: manifest OK. `npx tsc --noEmit`: clean.
