# PixelLab tools for Hollowmere: key params, sizes and prices

Summarised from `search_help(tool="<name>")` on 2026-12-06 (the full references are free; re-read
one before using a tool if anything here looks off). Prices are in **generations** from the
Tier 1 plan allowance. Budget rules and the running ledger are in
[docs/devlog/art-budget.md](../devlog/art-budget.md): call `get_balance` before every batch,
block on a human for any batch over 50 generations or one that would leave fewer than 400.

## The style lock: pass it everywhere it is accepted

| Lock piece | Where | How to pass it |
|---|---|---|
| Palette (32 colours) | `assets/style/palette.json` → `colors` | `palette=<colors>`, `palette_name="Hollowmere Frontier"` |
| Style reference | `assets/style/reference.png` (128x128) | Pro Flash `style_image={"source_image_id": "85da2163-9ae0-5641-89fc-cb3dd9d93209"}`; `create_tiles_pro` `style_images`; `create_character` (pro) `style_image_url` |
| View | `manifest.style.view` | `view="high top-down"` for every character and object |

Two limits shape how the reference is used:

- **A Pro Flash `style_image` must fit inside the output canvas.** The full 128x128 scene only
  anchors canvases of 128x128 or more. For smaller canvases, crop the relevant part of
  `reference.png` (the hut for buildings, the pine for trees), upload it with `get_upload_url`,
  and record the crop box in that asset's manifest `params`. Never resize pixel art.
- **Not every tool takes the lock.** The table below says which do. Where a tool takes neither
  palette nor style, prefer the sibling tool that does (for example, Pro Flash objects over
  `create_map_object`), or snap the result onto the palette afterwards (`reduce_colors`, or
  `pixelart_workbench`) and say so in the manifest params.

| Tool | `palette` | Style reference | Notes |
|---|---|---|---|
| `create_character` | mode=`pro` only | mode=`pro`: `style_character_id`, `style_image_url` | standard refuses palette; v3 ignores it |
| `animate_character` | v3, pixminimax, skeleton-v3 | inherits the character | **template mode refuses palette** (uses the character's own colours, which are already locked) |
| `create_character_state` | yes | inherits the source character | or `use_color_palette_from_reference=true` (not with palette) |
| `mirror_animation` | n/a | n/a | flips existing frames, so they stay on the palette |
| `create_tiles_pro` | yes | `style_images` (not with `tile_feature="tileset"`) | tilesets: palette only |
| `create_isometric_tile` | **no** | **no** | weak style hints only; prefer `create_tiles_pro` |
| `create_path_tiles` | yes | no | |
| `create_map_object` | **no** | `background_image` (inpaint into a map crop, not a style ref) | prefer `create_object_pro_flash` |
| `create_object_pro_flash` | yes | `style_image` (must fit the canvas) | |
| `create_object_state` | yes | inherits the source object | |
| `create_image_pro_flash` | yes | `style_image` | made the style reference itself |

## Characters

### `create_character`
Queues a 4- or 8-direction character; poll `get_character` (~2–5 min). No seed.
- Key params: `description`, `view` (**use `"high top-down"`**, ~35°; default is low top-down),
  `size` (default 48; max 128 in standard/pro, 256 in v3), `mode` (`v3` default / `pro` /
  `standard`), `n_directions` (4|8), `body_type` (`humanoid`|`quadruped` + `template`: `bear`,
  `cat`, `dog`, `horse`, `lion`), `style_character_id` (pro), `reference_image_url`,
  `outline`/`shading`/`detail` (soft hints), `palette`/`max_colors` (**pro only**).
- Quadrupeds: standard, pro, or v3 *with* a south-facing reference sprite. `dog` → wolf,
  `horse` → horse/deer-ish; deer, sheep, boar need a reference image.
- Cost: **standard 1** (any size, 4 or 8 dirs). **v3 from text 2** for 16–90 px (3 for
  91–128, rising to 9 at 256). v3 from a reference: ceil(w·h·8/65536), min 1 (64x64 = 1).
  **pro 10** up to 85 px, 15 for 86–113, 25 for 114–128.
- For Hollowmere: base villager in **pro** at 48 px (10) so it takes the palette and style
  image; then reuse it with `create_character_state` / `style_character_id`.

### `animate_character`
Queues an animation; ~2–4 min. Queue right after creating the character, without waiting.
- Key params: `character_id`, `template_animation_id` (e.g. `walking`, `walk`,
  `breathing-idle`, `picking-up`, `pull-heavy-object`; call `get_character` for
  `available_animations`), `action_description` (custom: chopping, hoeing, hammering, carrying
  a sack, fishing), `mode` (`template`|`v3`|`pixminimax`|`skeleton-v3`), `directions`
  (template default: all; custom default: **south only**), `frame_count` (v3 4–16 even),
  `animation_group_id` + `animation_name` to add directions to an existing animation,
  `keep_first_frame`, `palette` (not template mode).
- Cost: **template 1 per direction** up to ~92 px canvas (8 dirs = 8). **v3**
  ceil(w·h·frames/65536) per direction on the grown canvas: 64 px ≈ 1/dir, 96 px ≈ 3/dir.
  pixminimax 1/dir for 4–8 frames at 64 px. skeleton-v3 2–4/dir.
- Template frame counts: `breathing-idle` 4, `walking` 6, `walk` 6, `walking-8-frames` 8,
  `picking-up` 5.

### `create_character_state`
A variant (outfit, child, elder, sick) of the **same** individual across all rotations; poll
`get_character`. For a different person in the same style use `create_character` (pro) with
`style_character_id`.
- Key params: `character_id`, `edit_description`, `state_name`, `seed`,
  `use_color_palette_from_reference`, `palette`, `max_colors`, `override_width/height`.
- Cost: **one charge per state: 10** for art up to ~70 px (a 48x48 character is always 10),
  15 to ~93 px, 25 above. Leave 25 headroom.

### `mirror_animation`
**Free, immediate.** Flips one direction of an animation into its opposite (east↔west,
south-east↔south-west, north-east↔north-west); not south/north.
- Key params: `asset_id`, `animation_group_id`, `source_direction`.
- Use it to fill the 3 mirrored directions of every animation and halve directional costs
  (asymmetric details such as an axe hand swap).

## Terrain

### `create_tiles_pro`
Up to 16 tiles of one shape per call; poll `get_tiles_pro` (~1–2 min). Tier 1+.
- Key params: `description` (**number the tiles**: `1). grass 2). dirt ...`), `tile_type`
  (`isometric`), `tile_size` (32 recommended; 16–128), `tile_view_angle=30` +
  `tile_depth_ratio=0` (**flat 2:1 ground**), `outline_mode="segmentation"` (**no visible
  grid**), `tile_feature="tileset"` (grass↔dirt / water / snow / field soil transitions: 16
  corner tiles with placement rules), `keep_terrain_from` + `keep_terrain` (share a terrain
  between tilesets), `boundary_amplitude` (0–0.3), `elevation` (≤12 px) + `step_slope`,
  `style_images`, `palette`, `seed`.
- Cost: **10** for 16–48 px sheets and 64 px isometric (15 for flat top-down 64 px and for
  80 px and up). Tilesets: same to 64 px, 15–25 at 96 px+. 16 tiles at 32 px for 10 is the best
  value. Reserve 15 free before the call.
- Our 64x32 tiles: `tile_size=64`, angle 30, depth 0 → **10 per sheet**.

### `create_isometric_tile`
One isometric block; poll `get_isometric_tile` (~1–3 min).
- Key params: `description`, `size` (16–64, >24 better), `tile_shape` (`thin tile` ~10%,
  `thick tile` ~25%, `block` ~50% height), `outline`, `shading`, `detail`,
  `text_guidance_scale`, `seed`. **No palette, no style reference.**
- Cost: **1**. For single blocks only (cliff or elevation pieces); ground uses `create_tiles_pro`.

### `create_path_tiles`
A connectable road set (18 pieces: straights, corners, T-junctions, crossroads, dead ends,
plain ground) with N/E/S/W edge bitmasks; poll `get_tiles_pro`.
- Key params: `description` (ground **and** path: "muted grass with a dirt road"),
  `tile_type="isometric"`, `tile_size` (**48–96** isometric), `tile_view_angle=30`,
  `tile_depth_ratio`, `outline_mode="segmentation"`, `palette`, `seed`.
- Cost: isometric **48 px 10** at any angle, 64 px 10 (15 at 90°), 96 px 25 unless near-side.

## Buildings and props

### `create_map_object`
A single-direction object on a transparent background; ~30–90 s; poll `get_map_object`.
- Key params: `description`, `width`/`height` (32–400; basic mode area ≤160,000 px), `view`
  (default `high top-down`), `outline`, `shading`, `detail`, `background_image` +
  `inpainting` (style-match by inpainting into a map crop; area ≤36,864 px).
  **No palette, no style image.**
- Cost: not listed in its reference; read the job receipt and `get_balance` after one call
  before batching.

### `create_object_pro_flash`
A Pro Flash object, 1 or 8 directions; poll `get_object`.
- Key params: `description`, `width`/`height` (default 64; native 24, 32, 32x48, 48, 64, 96x64,
  96, 128; custom 16–256 in multiples of 4), `view` (**set `"high top-down"`**; default is low
  top-down), `n_directions` (1|8), `style_image` (`source_image_id`/`url`/`base64`, **must
  fit inside the canvas**), `style_options` (color_palette/outline/detail/shading), `palette`,
  `max_colors`, `seed`, `source_image_id` (rotate an existing image for only the rotation price).
- Cost: **1 direction: 5** up to 96 px, 6 for 100–208, 9 for 212–256 (longest side).
  8 directions add rotations: total 6 for 16–88, 7 for 92–96, 8 for 100–128, ... 17 at 256.
  `get_pro_flash_capabilities(operation="object", width, height, n_directions)` quotes it free.
- For Hollowmere: buildings and trees are 1-direction (5–6 each).

### `create_object_state`
A state of an existing object (construction stage, season, burnt); poll `get_object`.
- Key params: `object_id`, `edit_description` ("snow on the roof", "half-built timber
  frame"), `state_name`, `seed`, `palette`.
- Cost: **one charge per state.** 1-direction objects: **10** up to a 256x256-equivalent
  canvas, 15 to 341x341, 25 above. 8-direction from text: 10 up to 84 px, 15 to 112, 25 above.
- Each building has 3 stages × 4 seasons: states dominate the building budget (10 each), so
  generate the summer complete building first, then only the states the renderer shows.

## Status, results and budget (all free)

| Tool | Use | Key params |
|---|---|---|
| `get_character` | status, rotations, `available_animations`, `[group: ...]` ids; download `/mcp/characters/{id}/download` (ZIP: `<state>/rotations/<dir>.png`, `animations/<name>/<dir>/frame_NNN.png`, `metadata.json`) or `/spritesheet` (ZIP: sheet + layout JSON) | `character_id`, `include_preview` |
| `get_object` | status, rotations, animations; `/mcp/objects/{id}/download` (1-direction object = bare PNG) | `object_id`, `include_preview` |
| `get_tiles_pro` | tile images and placement rules (edge/4 bits N,E,S,W; corner/4 NW,NE,SW,SE) | `tile_id` |
| `get_isometric_tile` | tile image | `tile_id` |
| `get_map_object` | map object image (retries a failed save) | `object_id` |
| `get_image` | raw image result (Pro Flash images) + no-auth download URL | `job_id`, `index` |
| `wait_for_jobs` | block until jobs finish instead of polling | `timeout_seconds` (≤540; default 240), `min_finished` |
| `list_jobs` | active jobs (and recent ones) to find stuck jobs for `cancel_job` | `include_recent` |
| `get_balance` | `generations_remaining`, `generations_used`, reset date, credits | none |
| `get_pro_flash_capabilities` | native sizes and an exact free price quote for Pro Flash | `operation`, `width`, `height`, `n_directions` |

Downloads are no-auth `/mcp/.../download` (ZIP or PNG) and `/spritesheet` endpoints. On 423 or
503, wait for `Retry-After` and retry.

## What the style reference cost

`create_image_pro_flash`, 128x128, `no_background=false`, seed 1207, locked palette: quoted
6, charged 6. The full params and job id are in `assets/manifest.json` under
`style.reference`.
