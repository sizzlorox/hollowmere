# 05: The visible world (distinct, depth-sorted isometric placeholders)

Until the PixelLab art lands, every entity the sim streams is drawn as a coloured
isometric placeholder that is readable by kind and subtype.

## What changed

- `src/renderer/atlas.ts`: placeholder specs (pure data plus a draw function) for
  - villagers: small upright figures, `villager/adult`, and a shorter `villager/child`
  - every building type in `data/sim.json`: a box sized by its footprint (a 2x2 house
    is twice as wide as a 1x1 woodcutter) with its own roof colour; tents are a canvas
    pyramid; construction shows as `planned` (outline only), `construction`
    (half height) and `built`; damaged, abandoned and ruin get a tint
  - trees: one frame per age stage × season; height grows with the stage, and the
    colour follows the season
  - animals: each species (wild and livestock) has its own small shape and colour
- `src/renderer/frame.ts`: `entityDepth` sorts by foot position (screen row, then
  entity layer, then column). A building sorts on its footprint's front corner, so a
  villager standing in front of a 2x2 house draws over it, and one behind it draws
  under it. `campFocus` picks the centre of the camp. `glideCommand` re-projects
  and re-sorts a command at a fractional tile.
- `src/renderer/interpolate.ts`: `Glide` eases each villager and animal from its last
  drawn point to its new tile over one tick interval (300 ms). It snaps on jumps of
  more than 4 tiles (load, new world).
- `src/renderer/systems/frame-render.ts`: applies the glide each frame, and moves the
  camera to the camp once, when the first sim state arrives.

## Verified

- `tests/renderer/atlas.test.ts`: every building type × construction stage, and every
  wild and livestock species, has a frame. Building frames and roof colours are
  distinct per type, children are shorter than adults, trees grow by stage and
  change colour by season.
- `tests/renderer/interpolate.test.ts`: midpoint, arrival, retarget mid-glide,
  snapping on long jumps, and pruning.
- `tests/renderer/frame.test.ts`: depth cases for a villager in front of, behind, and
  beside a 2x2 house's front face.
- Eyes: `docs/devlog/05-visible-world.png` is a real capture of the dev server (Edge
  headless over the DevTools protocol, 1280x1600 viewport, seed 42, tick 133). The
  camera started on the camp at (5,0) and was panned 8 right and 9 down so the
  nearest animals fit in the same frame.

## What is visible in the screenshot

- **Camp**: the planned settlement building at the top, drawn as an outline only,
  because it is still in the `planned` stage.
- **8 villagers**: blue upright figures beside the camp.
- **Trees**: hundreds of trees in spring colour, at mixed heights (young trees are
  visibly smaller).
- **Animals**: rabbits, small pale shapes near the bottom left (a warren around tile
  (36,36)).

## Known issues (outside this step)

- The camp sits at the map's top corner: the sim spawns founders at
  `entity % 16` (src/sim/settlement.ts), not at a chosen camp site. The camera
  correctly centres on it, but half the view is off the map.
- At tick 133 the villagers are still standing in their spawn line. The glide is
  unit-tested, but this capture does not show the villagers walking, because the
  sim has not yet given them anywhere to go.
- At zoom 1 the rabbits are only a few pixels across.
