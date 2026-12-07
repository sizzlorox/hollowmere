# 12 — Animals: wild species and livestock, walking and idling

![deer and boar on a summer meadow](12-animals.png)

`npm run screenshot -- --day 120 --hour 12 --select animal:341 --out docs/devlog/12-animals.png`
(seed 42: a mixed deer and boar herd at tile 133,228; deer mid-stride while wandering, others idle while feeding).

## What exists

Every species the sim knows has its own PixelLab character, 8 directions, high top-down, with a
walk and an idle sheet in `assets/animals/<species>/`, registered as `animal/<species>/<action>`
in `assets/manifest.d/animals.json`:

| Species | Made with | Canvas | Idle clip |
|---|---|---|---|
| wolf | pro quadruped, `dog` template | 48 | `idle` |
| deer | pro quadruped, `horse` | 64 | `idle-shaking-head` |
| boar | pro quadruped, `bear` | 48 | `idle-long` |
| rabbit | pro quadruped, `cat` | 32 | `idle` |
| sheep | pro quadruped, `dog` | 48 | `idle` |
| pig | pro quadruped, `bear` | 48 | `idle-long` |
| cattle | pro quadruped, `horse` | 64 | `idle-shaking-head` |
| chicken | v3 rotation of a hen drawn in palette colours (`assets/animals/chicken/chicken_reference.png`) | 32 | `breathing-idle` |

Walks are the 6-frame templates. South, south-east, east, north-east and north are generated;
the other three are free `mirror_animation` flips.

The renderer maps the sim's animal behaviour to an animation (`animalAnimation` in
`src/renderer/game-id.ts`): **wander** and **flee** walk, **feed** and **breed** idle. Livestock
live in pastures and are not drawn yet; their art resolves through the same keys for when they are.

## Cleanup at assembly (deterministic, recorded per entry)

`scripts/assemble-character-sheet.js` gained three opt-in flags, all covered by
`tests/art/assemble-character-sheet.test.ts`:

- `--base-colours` snaps template drift only to palette colours the character's own rotations
  use. Without it the pig's north idle snapped its tan hide to a grey.
- `--drop #hex,...` removes a ground shadow or patch PixelLab baked into some rotations (the wolf's
  north-east, the sheep's grass under S/SE/E). The drop runs after the snap, so drifted shades go too.
- `--largest` keeps only each frame's largest connected shape, to clear the patch outline left behind.

## Verified by

- `tests/art/animals.test.ts`: real manifest and PNGs. Checks every species is present, provenance
  ties each sheet to its own character, every frame is drawn, facings are distinct, frames move,
  colours are on the locked palette, anchors sit at the feet, and a rabbit or a chicken is smaller
  than every other animal.
- `tests/renderer/manifest-coverage.test.ts`: a wandering or feeding wild animal resolves through
  `entityArt` to its own walk or idle key, and the frame advances with the clock.
- `npm run validate-art`: manifest OK.
- Cost: 153 generations, in four batches of 50 or less (see the ledger in `art-budget.md`).
