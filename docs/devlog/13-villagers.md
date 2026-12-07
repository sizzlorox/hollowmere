# 13 — Villager variants: child, elder, sick and three outfits

![a family group in the running game](13-villagers.png)

`npm run screenshot -- --day 0 --hour 11 --select villager:4 --out docs/devlog/13-villagers.png`
(seed 42: the eight founders, two families' worth of men and women, at zoom 1x. Men wear the
undyed and moss tunics, women woad and madder; the ones at work chop in their own colours.)

Seed 42 has **no children, elders or sick villagers** in reach of a screenshot: a headless run
to day 1800 (5 years) still has the eight founders aged 23 to 45, every one at full health. So the
child, elder and sick variants are shown from their checked-in sheets below; the renderer
picks them by the same `villagerVariant` call that dresses the founders above (covered by
`tests/renderer/sim-feed.test.ts`).

![every variant at 1x (default zoom) and 4x, south, east and north](13-villagers-lineup.png)

`13-villagers-lineup.png` is made from the checked-in sheets (frame 0 of walk: south, east, north),
left to right: base, child, elder, sick, moss, woad, madder.

## What exists

| Variant | Who draws it (`villagerVariant`, `src/renderer/game-id.ts`) | Look |
|---|---|---|
| `villager_child` | younger than `lifecycle.childMaxYears` (13), any sex or health | torso 4 rows shorter, whole body at 78%: about 28 px tall against an adult's 39, big head |
| `villager_sick` | `needs.health` below `SICK_HEALTH` (0.35), adults and elders | pale grey skin, slumped 2 rows, walk 6 fps / idle 3 fps (adults 10 / 5) |
| `villager_elder` | `lifecycle.elderMinYears` (60) and older | grey hair, head and shoulders sunk 3 rows and leaning 2 px forward side-on, walk 8 fps |
| `villager_base`, `villager_moss` | men, by villager id | undyed or moss-green tunic |
| `villager_woad`, `villager_madder` | women, by villager id | woad-blue or madder-red tunic |

Each has a walk and an idle sheet (8 directions, the base sheets' layout and anchors); the three dyed
outfits also have chop, so a dyed villager keeps its colours at work. The order is "most visible
trait first": a sick child is drawn as a child, a sick elder as sick.

A variant without an action uses its own idle before borrowing the base villager's action
(`candidateKeys`): a child at work stands as a child rather than chopping as an adult.

## How the art was made: derived, not generated

`get_balance` read **404.5** generations, 4.5 above the 400 floor in [art-budget.md](art-budget.md),
so stop rule 3 forbids any batch without a human. The plan's route (`create_character_state` for
child, elder, sick and a female body, then walk and idle on each: ~80 generations) is priced and
queued for a human instead.

Every sheet here is derived at zero cost from the base villager's real PixelLab walk, idle and chop
sheets by `scripts/derive-villager-variant.js`. Each manifest entry records the recipe it was made
with (`derivation.ops`: palette maps, a `sink` that drops the head and shoulders, a `scale` about the
foot) and the PixelLab animation and character the pixels came from. Re-derive any sheet with
`node scripts/derive-villager-variant.js --all`.

Known limits: women differ from men by outfit colour only, not by body; the sick face reads as
pale but the back view only by the slump and slower step. Both go away with the real states.

## Verified by

- `tests/art/villager-variants.test.ts`: every checked-in sheet is byte-for-byte its recorded recipe
  applied to the base sheet; all on the locked palette; a child is at most 80% of an adult's height
  and narrower; an elder is 2+ px shorter, leans forward side-on and has grey hair; the sick have no
  warm skin left and slower clips; each outfit has its own tunic colour and the base silhouette.
- `tests/renderer/game-id.test.ts`: the age / sex / health / outfit to variant mapping, its
  thresholds, and the own-idle-before-base-action fallback.
- `tests/renderer/sim-feed.test.ts`: the worker streams each villager's health, and the feed hands
  age, sex and health to the renderer.
- `npm run validate-art`: manifest OK.
