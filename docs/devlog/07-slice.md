# 07 — Vertical slice in the engine

![Camp in summer, day 100, seed 42](07-slice.png)

`npm run screenshot -- --day 100 --hour 12 --out docs/devlog/07-slice.png`

Before this step, every sprite in the running game was a coloured placeholder,
even though the PixelLab slice art was in `assets/`. Three things blocked it:
Pixi v8's `Texture.from(url)` never loads a file (only `Assets.load` does), the
frame compute used a hard-coded 48x48 frame layout whatever the manifest said,
and terrain never asked for art at all.

## Art lookup is data-driven now

`src/renderer/game-id.ts` maps an entity to a manifest key by convention:

| subject | key |
|---|---|
| terrain | `terrain/<type>/<season>` |
| building | `building/<type>/<stage>/<season>` |
| tree | `tree/<species>/<stage>/<season>` |
| static character | `character/<variant>` |
| villager animation | `animation/<variant>/<action>` |
| animal | `animal/<species>/<action>` |
| crop | `crop/<crop>/<stage>` |

Fallbacks: a missing season falls back to Summer. A missing stage falls back to the
nearest stage, same season first. A missing animation falls back to
`character/<variant>`, and a missing animal action to `idle`. When nothing matches,
the renderer draws the placeholder and counts it. `window.Hollowmere.placeholderCount`
holds the last frame's count (4 in the screenshot: the smithy and tailor sites).
A pegged-out site (`planned`, `cleared`) never borrows a finished building's art,
and a damaged building borrows `active` art but keeps its damage tint. The sim
has no tree species yet, so every tree is a pine.

Later art steps only add manifest entries. The slice keys were renamed to this
convention, and the snow tile is `terrain/grass/Winter`.

`src/renderer/art.ts` turns a key into a sprite:
- **Foot anchor:** the manifest anchor pixel lands on the tile centre (on the
  footprint centre for a 2x2 building).
- **Direction:** the sim's 8-way movement direction picks the sheet row named in
  `directionOrder`.
- **Animation:** walk while the villager moved since the last state, chop while
  standing at work, idle otherwise. Each villager's animation clock is offset by
  its id, so a crowd doesn't move in step.

Animation time is in milliseconds now. The ticker used to add frame counts, so
animations ran about 16x too slow. Textures use nearest filtering, and zoom
stays integer.

## Looking at it, and what I fixed

- **Seams: fixed by regenerating the terrain in PixelLab.** The first slice
  sheet (`create_tiles_pro`, 16 independent tiles) gave every tile a lighter or
  darker 1–3px edge band, and grass tufts poked past the diamond. Tiled
  together, they drew a grid over the whole map. A first attempt patched the
  pixels with a script. The human ruled that terrain comes straight from
  PixelLab, so the script is deleted and the tiles were redone:
  - Independent tiles are never drawn to join, so the new tiles are the
    **solid tiles of connectable tilesets** (`tile_feature: "tileset"`, corner
    rule). Grass and dirt are tile_15 and tile_0 of grass→dirt `ffe546c1`.
    Water comes from grass→water `fbf7e2aa` and snow from snow→dirt `1eb9d508`,
    and each set keeps the first set's grass or dirt pixel for pixel. So the
    16-tile transition sets that later terrain steps need already join these
    tiles.
  - Every PNG is saved exactly as PixelLab's storage URL serves it: 64x32,
    unedited. The real job id, tile and corner mask are in the manifest.
  - **Measured, not eyeballed only.** `tests/art/world-slice.test.ts` lays each
    tile on a 5x5 patch of the renderer's grid. It compares the brightness jump
    across tile boundaries with the jump inside a tile. A seam makes the ratio
    climb. The first sheet scored 7–10 and the script-patched tiles 2.5–5. The
    new grass, dirt, water and snow score 1.86, 1.48, 1.59 and 0.00. The limit
    is 2.
  - The first water and snow sets (`113e288b`, `c6789eaa`) failed that check
    and failed by eye too. The water had diagonal lines, and the snow tile was
    flat white with blue-grey shading along its SE edge, which drew a grid.
    Prompts that spread the texture evenly ("small even ripples spread over
    the whole surface", "speckles … spread evenly") fixed both. Snow is now
    very plain: a smooth field with a few faint speckles.
  - Cost: 50 generations (3 sets, 2 redos), 1919 → 1869. Logged in
    [art-budget.md](art-budget.md).
- **Season: fixed.** Terrain used the season found when the art loaded (Spring,
  before any sim state had arrived). It now follows the sim's season.
- **Art tiles are opaque and untinted.** The placeholder season wash and
  elevation transparency made PixelLab colours muddy and let the background show
  between tiles.
- **Anchors: good.** I measured the lowest foot pixel in every sheet row. The
  walk and idle anchors (24, 41) and the chop anchor (34, 53) match the
  south-facing foot exactly. Other directions reach 1–4px lower (a stride or
  turned foot), which reads as standing on the tile, not as floating. Villagers, pines and the three buildings stand on their tiles with
  no floating.
- **Palette: harmonious.** Muted greens, browns and cream cloth, all from the
  locked 32-colour palette.
- **Scale: acceptable for the slice, with one rule for later art.** The villager
  body (~36px) is right for a 64px tile and about a third of a pine. But the
  PixelLab wooden house door is ~16px, half a villager. Building art steps
  should size doors to the villager (queued as a finding).
- **Placeholders: 4, all expected.** The probe read
  `window.Hollowmere.placeholderCount = 4` on day 100. Selecting each
  building showed two smithies and two tailors, which have no art yet (later
  building steps). Terrain, villagers and trees draw no placeholders.

![Staged: the three slice buildings beside the real camp](07-slice-staged.png)

(The staged shot predates the terrain redo, so its ground shows the old sheet's grid.)

The sim never builds a tent, wooden house or storehouse: across seeds 42, 7 and
1234 the camp only plans smithies and tailors (queued as a finding). To judge the
building art in the engine, the staged shot above adds one of each next to the
real camp from the browser console (a debug patch, not shipped). They sit on
their footprints at the right depth.

## Still open (queued, owned by later steps)

- Dark contour lines are 1–2px gaps where neighbouring tiles differ slightly in
  elevation. They are in the placeholder baseline too. Fixing them needs
  elevation-edge art or tile skirts.
- The render state has no villager job, so all `work at job` is drawn as
  chopping.
- No walk frame was caught in a still: at the moments captured, the villagers
  were all standing at work. Walk selection is covered by
  `tests/renderer/art.test.ts`.

Verified with `tests/renderer/game-id.test.ts` (convention, fallbacks, frame
integration), `tests/renderer/art.test.ts` (anchor, direction row, animation
choice), `tests/art/world-slice.test.ts` (terrain provenance and the seam
ratio), `npm run typecheck`, `npm run validate-art`, and the screenshots above.
