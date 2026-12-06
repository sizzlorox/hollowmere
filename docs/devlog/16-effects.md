# 16 — Chimney smoke, fire and crop fields growing by stage

Brief, rendering: "smoke from chimneys while hearths burn; fire effects; crops
visibly growing in stages".

![Summer fields at four growth stages plus a fallow plot, and a debug fire](16-effects.png)

## What the sim now tells the renderer (`src/worker/render-state.ts`)

- **`RenderBuilding.hearth`**: the house's hearth burns today. From
  `Settlement.hearthBurning(typeId, state)`: only a standing (`active`) building
  in the `housing` category has a hearth, and it burns on days the economy
  burned firewood (`EconomySystem.getFirewoodBurnedTodayKg() > 0`, set at each
  day boundary from the daily heating draw). The economy draws firewood from the
  shared town stock for every household at once, so every standing house lights
  and goes dark together; a per-household draw is a sim change for later.
  `damaged` does not count: fire can mark a never-built site `damaged`.
- **`fires`**: every burning tile of the disaster system
  (`Disasters.burningTiles()`), as world tiles. The disaster grid is an abstract
  12x12 town with the well at (6, 6); `Settlement.getBurningTiles()` maps it onto
  the world with the well on the camp tile. **`RenderBuilding.burning`** is true
  when fire is on any footprint tile.
- **`fields`**: every economy field in economy order with `crop`, `growth`,
  `stage` (`sown` / `sprouting` / `growing` / `ripe` by growth quarter,
  `fallow` when nothing is planted), `fallow` and the world `tiles`: field i
  lies on the i-th `field` building. A field with no field building has no
  tiles.
- **`wind`**: today's wind vector (the one fire spreads along), for smoke drift.

New sim reads: `EconomySystem.getFirewoodBurnedTodayKg()`, `getFields()`;
`Disasters.burningTiles()`, `wind`, `gridWidth`; `Settlement.hearthBurning()`,
`getBurningTiles()`, `getFields()`, `getWind()`, and `debugIgnite()` (the
observer's debug fire: ignites the fire-grid tile under the first building on
the town grid, else the tile north-west of the well).

## Rendering

- **Fields** are entities of kind `field` (`src/renderer/sim-feed.ts`), one per
  field tile, drawn under everything else on the tile. Art key
  `crop/<crop>/<stage>` (`crop/fallow` when fallow); until crop art exists each
  key has its own placeholder in the atlas: a tilled soil diamond whose furrows
  grow from seed dots to 2, 5 and 8 px stalks and turn from green to gold.
- **Smoke and fire** (`src/renderer/systems/effects.ts`, registered in
  `bootstrap.ts`): puffs rise from the chimney of every house whose hearth burns,
  drift with the wind and fade over 3.2 s (pool capped at 600). The start point
  is the manifest entry's `chimney` pixel (new optional `AssetEntry.chimney`) when
  the house is drawn with art, else a point on the placeholder roof. Each visible
  burning tile gets three flickering flame tongues (red, orange, yellow).
- **A plume from the first frame.** A chimney the renderer sees for the first
  time (page just opened, house scrolled into view) has been smoking all
  along, so it gets a whole plume of puffs at every age at once instead of
  growing one from a single puff. Puffs are pale grey (`0xcfcfcf`), 2.5-4 px
  at birth and swell 2.5x, so the plume reads against dark roofs, grass
  and snow at the default zoom. Before this, a fresh screenshot showed only a
  few tiny grey dots per house.

![Winter: four houses with hearths lit, smoke rising](16-effects-smoke.png)

`16-effects-smoke.png` (`npm run screenshot -- --day 285 --hour 13`) is
staged: seed 42 has no house and no `active` building by its first winter
(the four built-looking buildings are in another standing state, likely
`damaged` after the storms in the chronicle), so a temporary, uncommitted edit to
`render-state.ts` set `hearth` on every built-looking building. The overlay
reads "4 chimneys smoking (76 puffs)".

## Balance

The hearth flag and the other reads change no balance: `firewoodBurnedTodayKg`
and `todayWind` are derived copies of values the sim already computed, are not
saved, and draw no random numbers. `npm run balance -- --seeds 2 --years 2` on
this branch and on the branch it is based on
(`feature/plan-read-brief-md-in-the-pro-fe2c7a5d`) print byte-identical
reports (`diff` empty). The default `npm run balance` (50 seeds x 15 years)
takes hours at the current ~20 s per game year and was not run in full.

```
Hollowmere balance — 2 seed(s) x 2 year(s), reached 40+: 0.0% (0/2), survived: 100.0% (2/2)
council decisions: 60 total, chronicle entries: 60 (audit: 100.0% logged)
causes of death (all seeds): starvation=0, cold=0, thirst=0, health=0, oldAge=0, infant=0, fire=1, disease=0, famine=0, storm=0, flood=0, wolf=0, blight=0, livestock=0, accident=1, other=0
disaster census (all seeds): fire=20, disease=88, famine=0, cold=3, storm=26, flood=0, wolf=2, blight=12, livestock=4, accident=1 | collapsed=0 recovered=0
```

## Verification

- `tests/worker/render-state.test.ts`: in a natural first year no hearth burns
  before winter, and on the first winter day standing houses (not sites, not
  workshops) light; a winter day with no firewood stays dark; debug fire shows up
  as burning world tiles near the camp and marks the building on them burning;
  fields carry crop, stage, fallow and their field building's tiles; the stage
  mapping; the wind is the sim's.
- `tests/renderer/effects.test.ts`: no smoke from cold hearths however long it
  runs; a lit hearth puffs smoke that rises and drifts downwind (and the other
  way in the opposite wind); smoke dies away when the hearth goes out; the
  manifest chimney anchor is used when present; flames only on burning tiles,
  on the tile centre, none off screen; flames animate.
- `tests/renderer/sim-feed.test.ts`: one field entity per field tile, keyed
  `crop/<crop>/<stage>`, each stage with its own placeholder.
- Screenshot `16-effects.png` (`npm run screenshot -- --day 121 --hour 13`):
  staged for the shot with a temporary, uncommitted hook that set five economy
  fields (growth 0.1, 0.3, 0.6, 0.9 and fallow) on five field sites next to the
  camp and called `debugIgnite()`. The overlay reads "1 tiles burning".

## Gaps found (queued, not fixed here)

- Nothing creates economy fields (`addField` has no caller), so in a natural
  game `fields` is empty and no crop grows per field; food comes from the
  aggregate `farms` count. Linking field buildings to `addField` changes balance.
- No house becomes `active` in seed 42's first year (council sites stall), so no
  chimney smokes in a natural game yet; smoke appears once houses get built.
- `Settlement.setState` drops every building entity (save/load loses the town).
  The debug disaster handler calls it before igniting, so after a debug fire the
  town's buildings are gone.
- The observer's debug fire (`triggerDisaster('fire')` in
  `src/worker/handlers.ts`) still only destroys food: another step owned that
  file. It should call `settlement.debugIgnite()` after its `setState`.
