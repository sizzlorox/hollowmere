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
3. **The 20% floor is 400 generations** (20% of the 2000 starting balance). If a batch would
   leave `generations_remaining` below 400, stop and `wololo task block <id> --on human` first.
   The allowance refills on the reset date, but the floor stays fixed at 400 until a human
   changes it here.
4. Append a ledger row after every batch with the balance actually read back, not the
   estimate. If the charge differs from the quote, say so in the notes.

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
