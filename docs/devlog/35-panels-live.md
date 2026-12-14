# 35: the overlay, chronicle and statistics panels in a live four-season session

Up to now the gate's frames showed these three panels folded to their title bars. This
step opens each one in the running game, the way a person would, and checks what it
shows: `npm run check-panels` (`scripts/check-panels.mjs`, verdict in
`scripts/panel-check.js`).

## What the check does

It uses seed 42 at 12:00 in the middle of each season of year 2 (days 405, 495, 585 and
675), with villager 3 selected so the inspector has content. In headless Chromium at
1280x800 it:

1. presses **O**, **C** and **S**, then reads `<body data-collapsed>`. All three panels
   and the inspector must be unfolded;
2. clicks each of the eight overlay buttons, one at a time. The overlay layer now
   reports what it drew on the canvas (`data-overlays-drawn="fertility:441"`, from
   `overlayDrawReport` in `src/renderer/systems/overlays.ts`). Each overlay must tint
   at least one visible tile;
3. clicks the newest chronicle row that has a place and is not already selected. Each
   row now names its jump target (`data-jump="building:18"`, from `jumpTarget` in
   `src/ui/chronicle.ts`), and the canvas's `data-selection-marker` must then name the
   same target;
4. reads every BRIEF statistics chart. A chart must draw marks, except that a headline
   of exactly `0` counts as a real reading (no deaths yet);
5. measures the HUD and panel boxes for overlaps (`src/ui/layout.ts`);
6. fails on every console error, warning, grouped warning or page error. The only thing
   it ignores is software GL's "GPU stall due to ReadPixels" note, which the check's own
   pixel readback causes.

`wololo verify` runs it for summer only (step `app-panels`). The full run is
`npm run check-panels`.

## Result (`35-panels-live/check-panels.txt`)

All four seasons pass: `every panel opened with content, console clean`, exit 0.

| Season (day) | Chronicle rows | Jump click → canvas marker | Overlay tiles tinted (of 441 visible) |
|---|---|---|---|
| spring (405) | 41 | "Council orders tanner…" → building:15 | fertility 441, forestAge 86, temperature 441, disease 146, pathHeatmap 102, jobDemand 196, buildingCondition 37, councilSiteScoring 379 |
| summer (495) | 48 | "Council orders bridge…" → building:18 | 441, 90, 441, 145, 109, 196, 37, 379 |
| autumn (585) | 51 | "Council orders bridge…" → building:18 | 441, 93, 441, 145, 109, 196, 37, 379 |
| winter (675) | 65 | "Council orders bridge…" → building:18 | 441, 92, 441, 149, 133, 179, 38, 376 |

Charts drew the same marks in every season: population 2, age pyramid 16, food by type
16, stock and forecasts 24, health 2, mood 2, temperature 2, wildlife 4. Deaths by cause
drew 0 marks with a headline of 0. Seed 42 holds 17 villagers from Y2 M2 to Y2 M11 (HUD
and population chart in the frames), and the chronicle lists no deaths. No overlaps were found in any season.

## Frames (`35-panels-live/`)

- `<season>-panels.png`: all panels open with the inspector, for spring, summer,
  autumn and winter.
- `<season>-chronicle-jump.png`: after the chronicle click, with the camera on the
  subject and the gold marker on it.
- `spring-overlay-<id>.png`: each of the eight overlays.

## Bugs found and fixed

1. **Click-to-jump on a disaster flew the camera to the map corner.** Town-wide
   disasters (storm, wolf attack, famine, cold, flood, blight, livestock disease,
   accident, disease) were stamped with tile index 0, so the chronicle placed them at
   (0,0). The first run's summer frame showed the inspector on "Tile (0, 0)" over an
   empty black corner of the map. `DisasterEvent.x/y` are now `number | null`, and
   town-wide events carry `null` (`src/sim/disasters.ts`). Their rows have no jump
   target, so a click only moves the focus tick, as records already did. Test:
   `tests/disaster.test.ts` "a natural wolf attack carries no tile".
2. **Every page load logged three PixiJS v8 deprecation warnings**:
   `Texture.baseTexture` and `SCALE_MODES.NEAREST` in `src/renderer/atlas.ts`, and
   `baseTexture` plus the `view` init option in `src/renderer/Renderer.ts`. They now
   use `texture.source`, `scaleMode = 'nearest'` and `canvas`.

## Seen, not fixed here (queued)

- At 1280x800 the statistics panel shows 4 of its 9 charts. The rest are reached by
  scrolling the panel.
- Spring, year 2, month 2: "Council orders tanner: hide forecast shortfall — 0 kg stock
  vs 0 kg/month consumption". A 0-vs-0 forecast should not count as a shortfall.
- The repeated storm and wolf lines in the winter chronicle are separate events (for
  example storms on days 547 and 551), not duplicates.
