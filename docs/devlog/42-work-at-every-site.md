# 42: Does every job visibly work at its site? A watched Y3 day

![one row per job, frame A left and B right, 2x: woodcutter, baker, smith, weaver, herder, hunter, builder](42-work-at-every-site/pairs.png)

The brief asks for villagers working with visible tool animations. I watched one game day at
Y3 and listed, for each job, whether its worker plays a work animation at its site. One job
stood idle: the hunter. It is fixed. Two jobs never appear in the sim at all: the farmer and the
miner. They have no site on the map, so there is nothing to animate. That is a sim gap, recorded
below, not fixed here.

## How it was watched

- **Census (every tick).** Seed 3 and seed 2, day 1000 (Y3 M10 day 11), one game day from
  00:00, 1440 ticks. Each tick goes through the renderer's own path (`renderState` →
  `buildEntities` → `entityAnimation`). For each villager at `work at job` I recorded its
  workplace (`Villager.workplace`), the pose drawn, and its work-bar value (`workProgress`). The
  same census is `tests/renderer/job-work-poses.test.ts` (seed 3).
- **Frames (tick-locked, in the browser).** `?seed=3&day=1000&hour=10&select=villager:<id>`, zoom 3,
  so the camera follows the worker. The clock runs at **3x** until the worker stands on the same
  tile at `work at job` for two polls, then pauses: that is **frame A**. It runs at 3x again for 25+
  ticks and pauses: that is **frame B**. A pair is kept only if B is still at work on the same tile.
  Each frame records its tick and the inspector's `Work: … · next load N%`. That way the frames are
  chosen by tick, not by wall-clock cadence, which aliases with the 120-tick load and the 1 s
  animation loops (see [dairy-work-cycle.md](dairy-work-cycle.md)).
- **Pixel check.** For each pair, the count of pixels that differ between A and B (summed RGB
  delta over 30) in the 220×220 crop round the foot. "Bar" is the band where the work bar sits,
  "body" is the figure.

## Per job

| Job | Site (building) | Census, seed 3 day 1000: ticks at work by pose | Frame pair | A → B | Differs |
|---|---|---|---|---|---|
| farmer | field | **no farmer exists** (no `field` building in any of 9 seeds) | none | | |
| woodcutter | woodcutter | v2, v3: chop 1558, walk 16 (arrival steps) | `woodcutter-v2-a/b.png` (Cedric) | 10:33 → 11:03, tick 1440633 → 1440663, next load 20% → 45% | axe raised → swung down; bar 711 px, body 5174 px |
| miner | quarry, mine | **no miner exists** (no quarry or mine in any of 9 seeds) | none | | |
| baker | bakery | v9: build 616, walk 9 | `baker-v9-a/b.png` (Jorah) | 10:00 → 10:26, 63% → 85% | hammer down → raised; bar 831 px, body 2611 px |
| smith | smithy | v11, v16: build 1226, walk 18 | `smith-v11-a/b.png` (Lira) | 10:47 → 11:17, 36% → 61% | hammer stroke; bar 283 px, body 1254 px |
| weaver | tailor | v7, v8: build 1575, walk 16 | `weaver-v7-a/b.png` (Hilda) | 10:01 → 10:26, 47% → 68% | hammer raised → struck; bar 56 px, body 2304 px |
| herder | dairy (no pasture is ever built) | v10: farm 585, walk 9 | `herder-v10-a/b.png` (Kaelen) | 10:00 → 10:25, 66% → 87% | bar 42 px; pose barely (body 342 px, facing south hides the side swing) |
| builder | an unfinished or damaged site (seed 2) | seed 2: woodenHouse repair v1, v7 build 710; hunterLodge repair v1, v7 build 618 | `builder-s2-v1-a/b.png` (Branwen, seed 2) | 10:12 → 10:38, 71% → 93% | hammering inside the lodge's timber frame; bar 300 px, body 2850 px |
| hunter (not in the task's list) | hunterLodge | v0, v1: **idle 1686** before the fix, **gather 1686** after | `hunter-v1-a/b.png` (Branwen, seed 3) | 10:01 → 10:26, 62% → 83% | crouch deepens; bar 52 px, body 1890 px |

The other jobs seen that day work too: herbalist (gather 1588), mill (build 701), potter (build 761),
charcoal kiln (chop 1238 in seed 2), bloomery (build 605 in seed 2). The only non-work pose at a site is
`walk`: that is the tick a worker steps onto its tile.

Full frames: [woodcutter A](42-work-at-every-site/woodcutter-v2-a-full.png),
[smith B](42-work-at-every-site/smith-v11-b-full.png),
[builder A](42-work-at-every-site/builder-s2-v1-a-full.png).

## Fixed: the hunter stood idle at the lodge all day

`work at job` takes its pose from the skill the job trains (`WORK_ANIMATION`,
`src/renderer/game-id.ts`). Hunting mapped to `idle` (devlog 14: "hunting and teaching `idle`"). Both
hunters in seed 3 stood upright at the lodge for 1686 ticks under a filling work bar (92 distinct
fill levels that day). Nothing in the sim sends them out after game: the lodge tile is where they work. So
hunting now draws `gather`: crouched at the lodge, dressing the catch. The fisher's hut trains hunting
too and gets the same pose. Teaching stays idle, because no building posts a teaching job.

`tests/renderer/job-work-poses.test.ts` was red before the change: `hunterLodge` and `fisherHut`
in the pose table, and `hunterLodge: {"idle":1686}` in the watched day. It is green after.

## Not fixed: farmers and miners do not exist on the map

- **Farmer.** The council's food projects are `expand-farming` and `sow-grain`
  (`applyProject`, `src/sim/settlement.ts`). They add an economy field and nothing on the map.
  `getFields()` lays field *i* on the *i*-th `field` building. No `field` building is ever built
  (seed 3 has 4 economy fields and 0 `field` buildings), so fields have no tiles and no worker. The
  `field` job and its `farm` pose exist (`jobs.ts` `JOB_SKILL`), and the pose test covers them.
  The census at day 1000 found no `field` building in seeds 1–7, 18 or 42.
- **Miner.** `quarry` and `mine` post jobs (`building` skill, `build` pose) but are never built in
  those 9 seeds by Y3. In `src/sim` only `jobs.ts` names them. `data/sim.json` has
  `build-quarry` and `build-mine` costs, but no council order for them showed up in these towns.
- **Herder.** No `pasture` is built either. The dairy worker is the herder, and the herd stands in the
  pens (devlog y1m3-herd).

Fixing these means the council placing field plots, quarries and mines on the map. That is
`src/sim/settlement.ts` and `src/sim/council.ts`, outside this step (settlement.ts is being changed
by the M4 step right now), and it moves the balance. It is queued for the planner.

## Seen, not fixed: workers hidden behind the town

- Doireann (seed 3 v3), the woodcutter's other worker, works the hut's north side tile. The house
  south of it, its chimney and its smoke stand in front of her. The depth order is right, but she is
  hard to see. Cedric (v2), on the open side, reads clearly.
- Lira (v11) works the smithy's side tile behind the bloomery. The bloomery draws see-through over the
  followed villager, and smoke drifts across. Her hammer still reads. The other smith (v16) is in plain
  view in `smith-v11-b-full.png`.

Both are queued.
