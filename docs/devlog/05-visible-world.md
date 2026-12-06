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

Recaptured at tick 31 with the unpanned opening camera (zoom 1, centred on the
camp at (133,128)): the whole view is map, with no void at the edges.

- **Camp**: the planned building in the centre of the view, drawn as an outline only,
  because it is still in the `planned` stage.
- **8 villagers**: blue upright figures. Seven stand in the spawn line beside the camp,
  and one has already walked north toward the trees.
- **Trees**: hundreds of trees in spring colour, at mixed heights (young trees are
  visibly smaller), with a dense stand around a pond at the top.
- **Animals**: brown deer on the left, and small pale rabbits near the top left and
  bottom right.

## Camp placement

The founders used to spawn at `entity % 16` and the council's first site tied to
tile (0,0), so the camp sat in the map's top corner and half the view was void.
`src/sim/camp.ts` `campOrigin(world)` now picks the land tile nearest the map
centre. Settlers spawn around it, and until there are homes the council scores
sites by their distance to it (`tests/sim/camp-origin.test.ts`).

## Known issues (outside this step)

- At zoom 1 the rabbits are only a few pixels across. Zooming in does not help yet:
  at zoom >1 the sprites are not scaled (queued as a finding).
