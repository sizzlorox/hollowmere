# 14: Work animations wired to villager actions

![in-game crops, 5x, one villager per pose: chop, build, build, farm, carry, idle](14-work.png)

Every tile is a nearest-neighbour 5x crop of a full 1280x720 `npm run screenshot` capture
(seed 42). The renderer has no zoom URL parameter. Each label gives the pose, the villager id
and the sim's `work` for that villager. All six are at plan action `work at job`:

| Tile | Capture | Villager |
|---|---|---|
| chop | `--day 4 --hour 11` ([14-work-day4.png](14-work-day4.png)) | v8 woodcutting, axe swung out to its side, partly behind a sapling |
| build | same capture | v2 building, crouched about 6 rows lower than chop, mallet held out |
| build | `--day 0 --hour 11` ([14-work-town.png](14-work-town.png)) | v4 crafting, crouched with mallet |
| farm | same capture | v7 farming, bent forward with the hoe's iron head in front of the chest |
| carry | `--day 0 --hour 7 --select villager:1` | v1 hauling, sack on the shoulder (her haul job is `carrying` from 04:30 to 08:30). The gold tint is the selection highlight; selecting her centres the camera on her |
| idle | `--day 0 --hour 11` | v3 hunting, which is explicit idle: upright, no tool |

I matched ids to sprites with `--select villager:2` and `--select villager:7` captures. The
camera centres on the selected villager, and the founders stand in a fixed row
(x = 130..136, y = 128). The founders stand still facing south, so the swing reads only on some
frames. The animation phase depends on wall-clock time, so each capture lands on a different
frame. In-game, chop and build look most alike: build is told apart by its crouch, more than
by the mallet's colour.

![base villager facing east: idle, walk, carry, chop, build, farm, gather](14-work-lineup.png)

`14-work-lineup.png` is cut from the checked-in sheets at 4x, facing east, left to right: idle,
walk, carry, chop, build, farm, gather. Facing south (as every founder in the town crop does,
because a villager keeps the facing of its last step) hides most of the side swing.

## What the sim says, and what it looks like

The sim emits ten plan action ids (`MIND_ACTION_IDS`, `src/sim/settlement.ts`), and `work at job`
covers every job. So the worker now also streams what decides a work pose:

- `work`: the skill the villager practises at `work at job` (`workSkill`, the same
  `skillForVillager` the skill system trains);
- `carrying`: true while the villager's haul job is past pickup.

`src/renderer/game-id.ts` decides each one:

| Sim action | Pose |
|---|---|
| `work at job` | by `work`: woodcutting `chop`, building and crafting `build`, farming `farm`, healing `gather` (herbs), hunting and teaching `idle` |
| `forage for food` | `gather` |
| everything else (`go home`, eat, drink, warm, shelter, sleep, rest, visit friends) | `idle` |
| any action while it moved since the last sim state | `carry` with a load, else `walk` |

`idle` in that table is a decision, not a gap. `tests/art/villager-work.test.ts` reads the sim's
own `MIND_ACTION_IDS` and `ALL_SKILLS`, and fails if one of them has no entry or if an entry names
an action the sim no longer emits.

Every working look has its own sheet, with no fallback: base, moss, woad, madder and elder ×
chop, build, farm, gather and carry. Children and the sick fall back to their own idle
(`candidateKeys`), so a child at work stands as a child.

## How the art was made: derived, not generated

`get_balance` read **404.5**, 4.5 above the 400-generation floor in [art-budget.md](art-budget.md),
so stop rule 3 rules out the brief's `animate_character` batch (four custom actions × 5
directions ≈ 20–25 generations, plus variants) unless a human approves it. I spent nothing.
Every sheet is derived from the base villager's real PixelLab sheets by
`scripts/derive-villager-variant.js`, with its recipe recorded in
`assets/manifest.d/villager-work.json`:

| Pose | From | Recipe |
|---|---|---|
| build | chop (v3 axe swing) | the head of the tool held out from the body (`map` with the new `beyond: 13`) recoloured to wood browns as a mallet; the body crouched 6 rows |
| farm | chop | tool head recoloured to dark iron as a hoe; bent 3 rows, leaning 3 px forward; 8 fps |
| gather | idle (breathing template) | head and torso bend 2, 5, 7, 5 rows and lean 2 px (new `sink.byFrame`) |
| carry | walk (walking template) | a 9×8 burlap sack in palette browns (new `stamp` op) on the shoulder, riding the walk's bob; behind the back side-on; 8 fps |

The outfit and elder sheets apply the variant recipes from `villager-variants.json` to these.
`tests/art/villager-work.test.ts` re-derives every sheet and compares bytes, checks the palette,
and checks that the poses differ from their sources (build, farm and gather change >15% of
pixels; carry adds 40+ sack pixels to every frame).

**Limits, honestly:** build and farm reuse the axe's motion and silhouette. The mallet and the
hoe are told apart from the axe by colour and posture, not by shape. Fishing has no art because
the sim has no fishing action. Real `animate_character` runs (hammering, hoeing, harvesting,
carrying a sack, then `mirror_animation`) are queued for a human, to run when the floor is raised
or the allowance resets on 2026-12-21.
