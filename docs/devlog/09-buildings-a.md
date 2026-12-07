# 09 — Building art A: housing, storage, wood/stone and food

Every building in BRIEF's housing, storage, wood-and-stone and food groups now
has PixelLab art for every state the sim's building state machine can be in,
plus winter. Ids are data/sim.json's: tent, woodenHouse, stoneHouse,
stockpileYard, storehouse, cellar (the brief's cellar/barn), woodcutter,
forester, quarry, mine, orchard, pasture, hunterLodge, fisherHut, foragerHut,
mill, bakery, smokehouse.

![Staged district beside the real camp, summer, day 500](09-buildings-a.png)

![Same district in winter, day 660](09-buildings-a-winter.png)

## What was made

- **Active (summer):** 15 new `create_object_pro_flash` objects, high top-down,
  locked palette, the slice's 64x64 reference crop as `style_image`. Canvas
  follows the footprint: 64x64 for 1x1, 128x128 for 2x2 (every 2x2 drawing is
  wider than every 1x1). The tent, wooden house and storehouse keep their slice
  objects.
- **Stages:** `create_object_state` edits of each building's own object, so a
  scaffold, a damaged house and a ruin are recognisably the same building:
  under construction (frame, scaffolding, material piles), damaged (holed roof,
  broken shutters, moss), ruin (roofless, charred stumps, rubble; always lower
  than the building).
- **Seasons:** a winter snow-roof state for all 18; autumn for the orchard
  (orange leaves, heavy with apples). The other buildings read the same in
  autumn, so they fall back to summer.
- **Shared, not per building:** the sim states `materials delivered` and
  `abandoned` reuse the scaffold and damaged images. `planned` and `cleared`
  show one stake site per footprint size (1x1, 2x2): a pegged-out plot has no
  building of its own yet.
- **Chimneys:** every standing housing entry (active, damaged, abandoned,
  winter) has a `chimney` pixel for hearth smoke, set on the chimney top (the
  tent: the ridge-pole peak). The two slice entries in `world-slice.json` got
  theirs too.
- **Anchors:** states stand on their active object's anchor. They are edits of
  the same canvas, and snow drifts, rubble and material piles reach below the
  house (the stone house scaffold's piles reach 17 px lower). An anchor taken
  from each image's lowest row would make the house jump up between stages.

The 160 manifest entries are not hand-typed: `assets/buildings/buildings-a.spec.json`
records what PixelLab made (ids, prompts, seeds), and
`node scripts/building-manifest.js assets/buildings/buildings-a.spec.json`
writes `assets/manifest.d/buildings-housing-storage-food.json` (`--check`
fails when the fragment is stale). The next building step can reuse it with
its own spec.

## In the engine

- **Live sim, no staging (seed 42, day 500):** storms ("wind damages buildings")
  leave the camp's wooden houses damaged, and they draw the damaged state.
  Planned sites draw the stake plot.
- **Staged shots:** the sim only builds a few of these types, so the
  screenshots add one of each, plus a scaffold, a stake site, a damaged house
  and a ruin, on a cleared patch beside the real camp. This is a scratch
  Playwright script that edits the render state in the page. It is not
  shipped, and the sim is untouched. The UI panels are hidden for the shot.
  Everything stands on its footprint at the right depth. Hearth smoke rises
  from the house chimneys and the tent peak. Winter shows the snow roofs.
- `placeholderCount` 6 (summer) / 9 (winter): the smithy and tailor sites of
  the real camp, owned by building art B.

## Budget

826 generations (ledger rows in `art-budget.md`): 96 for
objects (including one discarded mill), 730 for 73 states. They ran in 17
batches of at most 50, each after a `get_balance` read. The pool ended at
524.5, with other steps drawing in parallel.

## Still open (queued)

- Winter has no snow on non-active stages: damaged, scaffold, ruin and stake
  sites fall back to summer art. Storms keep the sim's houses damaged much of
  the time, so a winter camp shows snowless damaged houses (visible in the
  winter shot). Priced at 60, but not generated so the pool stays clear of the
  floor for the remaining art steps.

Verified with `tests/art/buildings-housing-storage-food.test.ts` (every
building x every stage key, provenance chain state -> own object, palette,
footprint width, anchors, snow share in winter, ruin lower than the building,
chimneys on the roof), the buildings block of
`tests/renderer/manifest-coverage.test.ts` (each sim state draws its own key
through the real sim-feed -> art lookup), `npm run validate-art`, and the
screenshots above.
