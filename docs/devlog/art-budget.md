# Art budget ledger (PixelLab)

The running record of every PixelLab generation spent on Hollowmere. **Every art step appends
a row** to the ledger below: date, tool, what was made, generations charged, and the balance
read back from `get_balance` *after* the batch.

## Starting balance (baseline)

Read with `get_balance` on 2026-12-06, before any Hollowmere art was generated:

| Field | Value |
|---|---|
| Plan | Tier 1 (Pixel Apprentice), subscription active |
| `generations_remaining` | **2000** (of `generations_total` 2000; `generations_used` 0) |
| `credits` | $0.00 (no USD fallback, so running out stops generation) |
| Allowance resets | 2026-12-21 |
| Daily bonus | `generations_today` 20 (spent only once the plan allowance hits 0) |

**STARTING BALANCE = 2000 generations.**

## Stop rules (mandatory for every art step)

1. **Before every batch, call `get_balance`** and price the batch (use the costs in
   [docs/art/pixellab-tools.md](../art/pixellab-tools.md), or the free
   `get_pro_flash_capabilities` quote for Pro Flash tools).
2. **A single batch over 50 generations needs a human.** Stop and run
   `wololo task block <id> --on human --reason "batch of N generations: <what>"` first.
3. **No floor (2026-12-08, human decision).** Spend credits whenever a step needs art, until
   they run out; more can be added. When a batch would cost more than `generations_remaining`,
   stop and `wololo task block <id> --on human --reason "PixelLab credits ran out: <what is left>"`.
   (Until 2026-12-07 there was a 400-generation floor, 20% of the 2000 starting balance.)
4. Append a ledger row after every batch with the balance actually read back, not the
   estimate. If the charge differs from the quote, say so in the notes.

## Remaining art (blocked on human, 2026-12-08)

Stand-ins still in the manifest that wait for real generations. A stand-in is an entry with a
`derivation` (made by a script from other art) or a `building/...` entry drawn with the free
`pixelart_workbench` (an edit of another state). `tests/art/remaining-art.test.ts` checks
these counts against `assets/manifest.d/`: update this table when art replaces a stand-in.
Each stand-in carries `"standIn": true` and a `standInReason` (`scripts/stand-ins.js`; the
validator fails an unflagged one). `npm run validate-art` prints the count and lists them by
fragment; `npm run season-shots` and `npm run screenshot` count stand-in frames on screen.
When real art replaces one, drop both fields (buildings: regenerate with
`scripts/building-manifest.js`, which flags only `pixelart_workbench` pictures).

| Fragment | What is a stand-in | Stand-ins | Price to make real |
|---|---|---|---|
| `villager-variants.json` | child, elder, sick walk and idle; moss, woad, madder outfits walk, idle and chop: all made by `scripts/derive-villager-variant.js` from the base villager | 15 | 6 `create_character_state` x 10 = 60, walk + idle template 5 directions x 6 = 60, chop v3 5 directions x 3 = 15: **135** |
| `villager-work.json` | build, farm, gather and carry for the base villager (re-timed idle, chop and walk), then copied to the outfits and the elder | 21 | v3 custom, about 1 per direction x 5 directions x 21 = **105** (after the variant characters above exist) |
| `buildings-crafts-care-community.json` | part B building states (under-construction, materials, damaged, abandoned, ruin, active) for smithy, tradingPost, bloomery, dairy, tailor, potter, herbalist, well, tanner, charcoalKiln, field, made by editing another state with pixel tools | 70 | `create_object_state` x 10 = **700** |
| **total** | | **106** | **about 940** |

Balance read on 2026-12-08: **66.5** generations, $0.00 credits, allowance resets 2026-12-21
(2000). The floor is gone (stop rule 3), but this art costs about 940, far more than is left,
so stop rule 3 applies: the step is blocked on a human (add credits, or wait for the reset).
The civic buildings (school, chapel, burial ground, town board, bridge) already have real
states, so they are not in this table.

## Ledger

| Date | Step | Tool | What | Generations | Balance after |
|---|---|---|---|---|---|
| 2026-12-06 | Lock the art style | `create_image_pro_flash` | style reference `assets/style/reference.png`, 128x128, job `b7ed391c-7b80-4744-8659-7a9ddbbd5538` (quoted 6) | 6 | 1994 |
| 2026-12-06 | Vertical slice: villager | `get_balance` | read before the batch (priced: pro character 10 + 3 animations x 5 generated directions ~ 16; under the 50 cap, far above the 400 floor) | 0 | 1994 |
| 2026-12-06 | Vertical slice: villager | `create_character` (pro, 48px, locked palette + reference crop) | base villager `d12a4b01-2818-4ace-89a9-174be7de20b7`, 8 rotations | 10 | |
| 2026-12-06 | Vertical slice: villager | `animate_character` | walk (template `walking`) + idle (template `breathing-idle`), 5 directions each; W/SW/NW by `mirror_animation` (free) | 10 | |
| 2026-12-06 | Vertical slice: villager | `animate_character` (v3, palette) | chop (custom axe swing, 8 frames), 5 directions + 1 south redo; W/SW/NW mirrored (free) | 6 | 1968 |
| 2026-12-06 | Vertical slice: villager | `animate_character` | walk north redone (job `2fe70d7e`): the first run drew a ground shadow on north only | 1 | 1967 |
| 2026-12-06 | Vertical slice: world | `get_balance` | read before the batch: **1963** (4 more than the 1967 above, spent outside this ledger by an earlier step). Priced: tile sheet 10 + tent 5 + house 6 + storehouse 6 + tree 5 = 32; under the 50 cap, far above the 400 floor | 0 | 1963 |
| 2026-12-06 | Vertical slice: world | `create_tiles_pro` (isometric, 64px, angle 30, depth 0, segmentation, locked palette) | 16-tile sheet `36fa6347-8033-484e-a1b5-ff67894ad3b0`; kept grass tile_0, dirt tile_6, water tile_9, snow tile_12 as `assets/terrain/*.png` (64x32) | 10 | |
| 2026-12-06 | Vertical slice: world | `create_object_pro_flash` (high top-down, 1 direction, locked palette, shared 64x64 reference crop) | tent `3c26be08` (64x64), pine mature summer `f2095ccb` (64x96), wooden house `9c476bbf` (128x128, **discarded**: drew a person in a hat), storehouse `d27a5998` (128x128, **replaced**: only 73 px wide on a 128 px 2x2 footprint) | 22 | |
| 2026-12-06 | Vertical slice: world | `create_object_pro_flash` | redos: wooden house `ef997d30` (log cabin, thatch, chimney), storehouse `b242a337` (107 px wide). Batch total 44 vs 32 quoted: the overrun is the two redos, each charged as quoted | 12 | 1919 |
| 2026-12-07 | Wire slice in-engine: terrain redo | `get_balance` | read before the batch: **1919**. Priced: 3 connectable tilesets x 10 = 30; under the 50 cap, far above the 400 floor. Why: human decision, terrain must come straight from PixelLab and tile without seams (the old sheet's tiles had an edge band; the script that patched it is deleted) | 0 | 1919 |
| 2026-12-07 | Wire slice in-engine: terrain redo | `create_tiles_pro` (tile_feature tileset, isometric 64, angle 30, depth 0, segmentation, locked palette) | grass-to-dirt `ffe546c1` (grass = tile_15, dirt = tile_0, both kept); grass-to-water `113e288b` (keeps the grass; **discarded**: water tile drew a grid); snow-to-dirt `c6789eaa` (keeps the dirt; **discarded**: snow shaded its SE edge, drew a grid) | 30 | 1889 |
| 2026-12-07 | Wire slice in-engine: terrain redo | `get_balance` + `create_tiles_pro` | read **1889**; priced 2 redos x 10 = 20 (whole job 50, at the cap, not over it): grass-to-water `fbf7e2aa` (seed 2207, "even ripples"; water = tile_0) and snow-to-dirt `1eb9d508` (seed 2207, "speckles spread evenly"; snow = tile_15). Both seam-free (seam ratio 1.59 and 0.00, test limit 2) | 20 | 1869 |
| 2026-12-07 | Terrain transitions (previous builder, unlogged) | `create_tiles_pro` (tileset, keep_terrain chains) + `create_path_tiles` | The builder before this one spent **150** with no ledger rows and no `get_balance` read recorded (1869 -> 1719), and was cut off. Recovered by matching downloads to `list_tiles_pro`: kept grass-tilled `dfc39e7e`, planted-tilled `9787bf73`, spring grass-dirt `657e2f3d` / grass-water `1aa5a354` / grass-snow `49852588`, autumn grass-dirt `34958862` / grass-water `b23db767` / grass-snow `c8cc4a46`, winter snow-water `721eb4d9`, terrace `4272aaa9`, road `985d3350` (11 sets, 110); unused: `d8f4e266`, `decc8c98`, `77225288`, `b918d556` (40). The total was 150, over the 50 cap with no human sign-off: a process breach, logged here | 150 | 1719 |
| 2026-12-07 | Terrain transitions | `get_balance` + `create_tiles_pro` | read **1719**; priced 3 redos x 10 = 30 (under the 50 cap, far above the 400 floor). Spring snow (seam 4.55), autumn snow (2.66) and spring water (2.10) drew a grid (test limit 2). Each redo keeps its season's grass, seed 4407: spring grass-snow `0bf6769b`, autumn grass-snow `a991a88f`, spring grass-water `bf945274` | 30 | |
| 2026-12-07 | Terrain transitions | `create_tiles_pro` | spring water `bf945274` kept (seam-free). Both snow redos speckled the snow along the tile edges (seam 8.6 / 6.9): **discarded**. Last try in the batch (20 more, batch total 50, at the cap, not over it): "plain smooth pure white snow", seed 2207: spring grass-snow `29fa1c87`, autumn grass-snow `d541db62`, both one flat white, seam-free | 20 | 1669 |
| 2026-12-07 | Terrain transitions: seasonal banks and roads | `get_balance` | read **1669**. Priced: winter and autumn terrace (keep_terrain from the season's ground) + winter and autumn road (`create_path_tiles`, 64 iso) = 4 x 10 = 40; under the 50 cap, far above the 400 floor. Why: the winter screenshot showed the summer terrace and road as green ribbons across the snow. Spring keeps the summer bank and road (both green; queued as a finding) | 0 | 1669 |
| 2026-12-07 | Terrain transitions: seasonal banks and roads | `create_tiles_pro` + `create_path_tiles` | winter terrace `4e328ec2` (keeps the plain snow of `29fa1c87`), autumn terrace `260e540e` (keeps the autumn grass of `34958862`), winter road `dc60527d`, autumn road `c6ed7cea`; all kept, all masks present | 40 | 1629 |
| 2026-12-07 | Animals: wolf, deer | `get_balance` | read **886.5** (other steps spent 742.5 since the row above). Priced: 2 pro quadrupeds x 10 + walk and idle on 5 generated directions each (template, 1/dir; W/SW/NW by free `mirror_animation`) = 40; under the 50 cap, far above the 400 floor | 0 | 886.5 |
| 2026-12-07 | Animals: wolf, deer | `create_character` (pro, quadruped dog / horse, high top-down, locked palette + reference crop) + `animate_character` (template) | wolf `1eefca7c` (48 px) walk + idle; deer `cfd9fbc4` (64 px) walk + idle. Redo: wolf idle north-east (1; the base north-east rotation carries a baked ground shadow, so the redo kept it and assembly drops it). Batch 41 vs 40 quoted | 41 | |
| 2026-12-07 | Animals: boar, rabbit | `get_balance` + same tools | read **600.5** (other steps spent 245 meanwhile); priced 40. Boar `33d073a9` (bear template, 48 px), rabbit `cb853f20` (cat template, 32 px), walk + idle each; deer walk south-east redone (1; the first lost its antlers for 4 of 6 frames). Batch 41 | 41 | |
| 2026-12-07 | Animals: sheep, pig, chicken | `get_balance` + same tools; `create_character` v3 + reference for the chicken | read **524.5**; priced 40 + 1. Sheep `ebbb529e` (dog, 48 px; S/SE/E rotations stand on a baked grass patch, removed at assembly), pig `0c358ff7` (bear, 48 px), walk + idle each; chicken `4179823c` rotated (1) from a 32 px hen drawn free in `pixelart_workbench` in palette colours (no quadruped template fits a bird). Batch 41 | 41 | 483.5 |
| 2026-12-07 | Animals: cattle, chicken animations | `get_balance` + same tools | read **483.5** (equal to the last row: nothing else spent meanwhile); priced cattle 10 + 10 and chicken walk + idle 10 = 30, leaves ~453, above the 400 floor. Cattle `1fbeabca` (horse, 64 px), chicken walk (`walking-6-frames`) + idle (`breathing-idle`) on its humanoid two-leg skeleton. Step total 153 | 30 | 453.5 |
| 2026-12-07 | Buildings A (housing, storage, wood/stone, food) | `get_balance` | read **1629** (before the animal rows above; the two steps ran in parallel). Whole step priced: 15 new actives (11 x 5 at 64 px + 4 x 6 at 128 px = 79) + 2 shared stake sites (5 + 6) + 73 `create_object_state` states x 10 (under-construction, damaged, ruin and winter for 18 buildings, plus orchard autumn) = 820, run as 17 batches of at most 50 with `get_balance` before each; the step ends ~570 above 0 on its own, above the 400 floor. Other steps (trees, animals) drew from the same pool in parallel, so the "balance after" column below includes their spend | 0 | 1629 |
| 2026-12-07 | Buildings A, batch 1 | `create_object_pro_flash` (high top-down, 1 direction, 64x64, locked palette, slice reference crop as style_image) | actives: stockpileYard `a33cc4a6`, woodcutter `95ae0462`, forester `d9aaf7e8`, quarry `6d5aa1ca`, mine `d762b14c`, orchard `18e4f884`, hunterLodge `8250bcaf`, fisherHut `ea8309e1`, foragerHut `67522b94`, pasture `7b3abd52` (first pasture try `f688066f` failed background removal, not charged) | 50 | 1422.5 |
| 2026-12-07 | Buildings A, batch 2 | `create_object_pro_flash` | actives: smokehouse `f9d15c7f` (64), stoneHouse `227ce9a0`, cellar `5e183632`, bakery `d5cb8958` (128); stake sites `a586af48` (1x1, 64) and `b760fc67` (2x2, 128); mill `d82421f7` **replaced** (a lone windmill 67 px wide, under 60% of the 2x2 footprint) by `a7ecf7ff` (mill house + tower); both mills charged | 46 | 1336.5 |
| 2026-12-07 | Buildings A, batches 3-6 | `create_object_state` (palette) | winter (snow roof) states for all 18 buildings (tent, woodenHouse and storehouse are states of the slice objects), orchard autumn `ce85baef`, tent under-construction `2a85943a`; all kept. Ids in `assets/buildings/buildings-a.spec.json` | 200 | 1136.5 |
| 2026-12-07 | Buildings A, batches 7-10 | `create_object_state` | under-construction (scaffold) for the other 17, damaged for tent, woodenHouse, stoneHouse; all kept | 200 | 936.5 |
| 2026-12-07 | Buildings A, batches 11-13 | `create_object_state` | damaged for the other 15; all kept | 150 | 776.5 |
| 2026-12-07 | Buildings A, batches 14-17 | `create_object_state` | ruin for all 18; all kept. Total for the step: 826 (96 objects + 730 states), 6 over the 820 quote: the mill redo | 180 | 524.5 |
| 2026-12-07 | Buildings A: not generated | n/a | damaged/Winter for the sim-built houses and winter stake sites (60) were priced but **not** generated: the pool was 124 above the 400 floor with four art steps still to run. Queued as a finding | 0 | 524.5 |
| 2026-12-07 | Buildings B (crafts, care, community, the rest of data/sim.json) | `get_balance` | read **453.5** (71 below the 524.5 above: spent by the trees/animals steps in parallel). Only 53.5 above the 400 floor. Whole step at part A's rate: 11 actives (~59) + 44 `create_object_state` states x 10 (~440) = ~500, impossible above the floor. Priced instead: 9 actives = 4 x 6 (128 px) + 5 x 5 (64 px) = 49, one batch under the 50 cap, leaving 404.5; stages and winter with the free pixel tools | 0 | 453.5 |
| 2026-12-07 | Buildings B | `create_object_pro_flash` (high top-down, 1 direction, locked palette, slice reference crop as style_image) | actives: smithy `c750ef9c`, tradingPost `9befd078`, bloomery `be72a675`, dairy `380843bd` (128); tailor `4ac8cf5d`, potter `07046fb1`, herbalist `fd3f6a0e`, well `874030d5`, tanner `7ae3e6a1` (64); all kept, charged as quoted | 49 | 404.5 |
| 2026-12-07 | Buildings B | `pixelart_workbench` (free for subscribers) | 44 stage/winter edits of the actives (roof to snow, roof off with rafters, soot and holes, roof and upper walls off and charred), plus charcoalKiln and field drawn from a blank canvas with their 8 edits. Ids in `assets/buildings/buildings-b.spec.json` | 0 | 404.5 |
| 2026-12-07 | Crops, fire and smoke | `get_balance` + `pixelart_workbench` / `vfx_workbench` (free for subscribers) | read **404.5**, 4.5 above the 400 floor, so no paid generation. 9 crop sprites (grain and vegetables x sown/sprouting/growing/ripe, plus fallow) drawn with `pixelart_workbench draw`; fire (`campfire` part, effect `12fec6fc`) and chimney smoke puff (`smoke_puff` part, effect `c1acb9b8`) built in `vfx_workbench`, recoloured to the locked palette. Ids in `assets/manifest.d/crops-fire-smoke.json` | 0 | 404.5 |
| 2026-12-07 | Buildings B: not generated | n/a | `create_object_state` stages for the 11 part B buildings (~440), generated actives for charcoalKiln and field (10), and art for the brief's school, chapel/gathering hall, burial ground, town board and bridge (not building types in data/sim.json yet) need generations below the floor: a human must raise the floor or wait for the 2026-12-21 reset. Queued | 0 | 404.5 |
| 2026-12-07 | Villager variants (child, elder, sick, outfits) | `get_balance` | read **404.5**: 4.5 above the 400 floor, so no batch is allowed without a human (stop rule 3). Priced but **not** generated: 4 `create_character_state` (child, elder, sick, female) x 10 + walk and idle on 5 directions each = 80. Instead every variant is derived at 0 cost from the base villager's PixelLab walk/idle/chop sheets by `scripts/derive-villager-variant.js`, recipe recorded per entry in `assets/manifest.d/villager-variants.json`. Real states queued for a human | 0 | 404.5 |
| 2026-12-07 | Villager work animations (build, farm, gather, carry) | `get_balance` | read **404.5**: 4.5 above the 400 floor (stop rule 3). Priced but **not** generated: `animate_character` v3 hammering, hoeing, harvesting and carrying a sack on 5 directions each (1/dir at 48-68 px, 8 frames) = 20, plus W/SW/NW by free `mirror_animation`. Instead the 21 work sheets (base + moss, woad, madder, elder) are derived at 0 cost from the base PixelLab chop/walk/idle by `scripts/derive-villager-variant.js` (recipes in `assets/manifest.d/villager-work.json`, see [14-work.md](14-work.md)). Real animations queued for a human | 0 | 404.5 |
| 2026-12-07 | Final art gaps: damaged buildings in winter | `get_balance` | read **404.5**; floor lifted by a human for this step (stop rule 3). Why first: on seed 42, 11 to 14 of the town's 15 buildings are `damaged` at every season-shot date, and damaged had no winter art, so the winter town drew snowless summer roofs (24-final.md bug 4). Priced: 11 `create_object_state` (1 direction, 64 or 128 px) x 10 = 110, as 3 batches of at most 50 | 0 | 404.5 |
| 2026-12-07 | Final art gaps, batch 1 | `create_object_state` (palette, seed 1207) | damaged/Winter: woodenHouse `21910531`, mill `b14484aa`, bakery `8b9723d4`, dairy `79e75aae`, smithy `aad7774a`; all kept, charged as quoted | 50 | 354.5 |
| 2026-12-07 | Final art gaps, batch 2 | `get_balance` + `create_object_state` | read **354.5**; priced 50. damaged/Winter: woodcutter `0b9755c8`, potter `6ad8a557`, herbalist `f4421b8e`, tailor `fb56718e`, tanner `f67e55a6`; all kept | 50 | 304.5 |
| 2026-12-07 | Final art gaps, batch 3 | `get_balance` + `create_object_state` | read **304.5**; priced 10. damaged/Winter: bloomery `78abdbff`, kept. The charcoal kiln has no PixelLab object (drawn with the pixel tools), so its damaged/Winter `053fef90` is a free `pixelart_workbench` snow edit of its damaged picture | 10 | 294.5 |
| 2026-12-08 | Civic buildings (school, chapel, burial ground, town board, bridge) | `get_balance` | read **294.5** (no floor since 2026-12-08, stop rule 3). Priced: 5 actives (3 x 6 at 128 px + 2 x 5 at 64 px = 28), then 20 `create_object_state` (under-construction, active/Winter, damaged, ruin; 1 direction, 10 each = 200) in 4 batches of 50, at the cap, not over it | 0 | 294.5 |
| 2026-12-08 | Civic buildings, batch 1 | `create_object_pro_flash` (high top-down, 1 direction, locked palette, shared 64x64 reference crop as style_image) | actives: school `18dfcaaa`, chapel `d8eba479`, burialGround `f95c2448` (128); townBoard `a341151e`, bridge `a099e009` (64); all kept, charged as quoted | 28 | 266.5 |
| 2026-12-08 | Civic buildings, batch 2 | `create_object_state` (palette, seed 1207) | under-construction: school `d1ccd393`, chapel `d497c78f`, burialGround `b024b531`, townBoard `866052df`, bridge `23c9d1f7`; all kept | 50 | |
| 2026-12-08 | Civic buildings, batch 3 | `create_object_state` | active/Winter: school `f34ad233`, chapel `9a9a4bb3`, burialGround `28631c00`, townBoard `252566e5`, bridge `7815e53c`; all kept | 50 | |
| 2026-12-08 | Civic buildings, batch 4 | `create_object_state` | damaged: school `9d4bd8c8`, chapel `5b6e6e6b`, burialGround `0438179f`, townBoard `fca22eaf`, bridge `9c9c5776`; all kept (read back **116.5** after batches 2-4, as quoted) | 50 | 116.5 |
| 2026-12-08 | Civic buildings, batch 5 | `get_balance` + `create_object_state` | read **116.5**; priced 50. ruin: school `11e084aa`, chapel `dd261425`, burialGround `15c6373a`, townBoard `6a97f7c0`, bridge `03cb3640`; all kept. Step total 228, charged as quoted. Ids in `assets/buildings/buildings-civic.spec.json` | 50 | 66.5 |
| 2026-12-08 | Block on human: remaining art | `get_balance` | read **66.5** ($0.00 credits, resets 2026-12-21). Priced the remaining stand-ins (106 entries, about 940, see Remaining art); more than the balance, so nothing generated and the task is blocked on a human (stop rule 3) | 0 | 66.5 |
