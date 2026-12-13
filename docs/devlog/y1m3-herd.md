# Animals in the opening view: the settlers' herd

The HUD counted hundreds of animals, yet the running sequence often showed
none. Wild herds range where their habitat is: at Y1 M3 the nearest wild
animal is 8 tiles from the camp on seed 42, but 38 or more on seeds 7 and 11.
The settlers' own herd (data/sim.json `livestock.startingHerd`: 6 chickens,
2 sheep, 2 cattle, breeding from there) only existed as head counts in the
economy's pasture, with no tile, so it was never drawn.

## Change

- `src/worker/render-livestock.ts`: every head gets a stable render id
  (from 1,000,000,000, apart from ecology ids) and a tile in a 5x4 pen of dry,
  unbuilt land (no building, camp tile, field or road), by the first standing
  pasture building, else by the camp fire. The pen goes where there are the
  fewest trees, and no more than 6 tile rows below the camp on screen, so the
  chronicle and statistics panels do not cover it. Heads walk one tile at a
  time to a new spot every 3 game hours, graze in between (`feed`), and lie
  still from 20:00 to 06:00 (`rest`). They are drawn walking only in the step
  after they moved, which the motion test checks.
- `render-state.ts` streams the herd with the wild animals; the inspector
  (`handlers.animal`, the client's render-state list) resolves herd ids, so
  click-to-inspect, `?select=animal:<id>` and follow work for them.
- HUD: `696 animals, 13 herd`. The animal count stays equal to the Wildlife
  chart's total.

## Evidence

`npm run screenshot -- --day 60 --hour 12 --width 1280 --height 800 [--seed 7] --out ...`

![seed 42, Y1 M3](y1m3-herd-seed42.png)
![seed 7, Y1 M3: no wild animal within 38 tiles, the herd in view](y1m3-herd-seed7.png)
![seed 42, a cow selected (`--select animal:1000100000`)](y1m3-herd-inspect.png)

`tests/worker/render-state.test.ts` "animals in the default camera view"
sets up the opening camera (1280x800, zoom 1, camp at 40% height), runs
`computeVisibleFrame` on the live Y1 M3 state for seeds 42, 7 and 3, and counts
the animals in the clear map between the HUD and the panels: at least 3, and
at least 3 of them from the herd. Before the change, seed 7 had 0.

Not done here: the inspector shows sex, age and home as "—" for every animal,
wild or herd. The client builds animal records from the render stream, which
does not carry those fields.
