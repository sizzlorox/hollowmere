# 42: Does every job visibly work at its site? A watched Y3 day

![one row per job, frame A left and B right, 2x: farmer, woodcutter, miner, baker, smith, weaver, herder, hunter, builder](42-work-at-every-site/pairs.png)

The brief asks for villagers working with visible tool animations. I watched one game day at
Y3 and listed, for each job, whether its worker plays a work animation at its site. One job
stood idle: the hunter. It is fixed. The farmer had no site: farming orders filled the books
but laid no field on the map. That is fixed too, and the farmer now has a frame pair. The
miner had no site either: the council saw an iron-ore shortfall but had no project for it, so
no mine was ever built. That is fixed, and the miner now has a frame pair.

## How it was watched

- **Census (every tick).** Seed 3 and seed 2, day 1000 (Y3 M10 day 11), one game day from
  00:00, 1440 ticks. Each tick goes through the renderer's own path (`renderState` →
  `buildEntities` → `entityAnimation`). For each villager at `work at job` I recorded its
  workplace (`Villager.workplace`), the pose drawn, and its work-bar value (`workProgress`). The
  same census is `tests/renderer/job-work-poses.test.ts`, which now watches day 1500 (see the
  miner fix below).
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
| farmer | field (since the fix below) | v10, v17: farm 630 and 676, walk 8 each | `farmer-v10-a/b.png` (Kaelen) | 10:07 → 10:32, tick 1440607 → 1440632, next load 34% → 55% | stands with hoe → bent into the stroke; bar 572 px, body 6282 px |
| woodcutter | woodcutter | v2, v3: chop 1558, walk 16 (arrival steps) | `woodcutter-v2-a/b.png` (Cedric) | 10:33 → 11:03, tick 1440633 → 1440663, next load 20% → 45% | axe raised → swung down; bar 711 px, body 5174 px |
| miner | mine (since the fix below) | v5, v9 at the mine (seed 3, 10:00); census at day 1500: mine 1620 ticks seed 3, 2880 seed 2 | `miner-v5-a/b.png` (Freya) | 11:02 → 11:32, tick 1440662 → 1440692, next load 36% → 61% | hammer down → raised at the mine mouth; bar 108 px, body 4576 px |
| baker | bakery | v9: build 616, walk 9 | `baker-v9-a/b.png` (Jorah) | 10:00 → 10:26, 63% → 85% | hammer down → raised; bar 831 px, body 2611 px |
| smith | smithy | v11, v16: build 1226, walk 18 | `smith-v11-a/b.png` (Lira) | 10:47 → 11:17, 36% → 61% | hammer stroke; bar 283 px, body 1254 px |
| weaver | tailor | v7, v8: build 1575, walk 16 | `weaver-v7-a/b.png` (Hilda) | 10:01 → 10:26, 47% → 68% | hammer raised → struck; bar 56 px, body 2304 px |
| herder | dairy (no pasture is ever built) | v10: farm 585, walk 9 | `herder-v10-a/b.png` (Kaelen) | 10:00 → 10:25, 66% → 87% | bar 42 px; pose barely (body 342 px, facing south hides the side swing) |
| builder | an unfinished or damaged site (seed 2) | seed 2: woodenHouse repair v1, v7 build 710; hunterLodge repair v1, v7 build 618 | `builder-s2-v1-a/b.png` (Branwen, seed 2) | 10:12 → 10:38, 71% → 93% | hammering inside the lodge's timber frame; bar 300 px, body 2850 px |
| hunter (not in the task's list) | hunterLodge | v0, v1: **idle 1686** before the fix, **gather 1686** after | `hunter-v1-a/b.png` (Branwen, seed 3) | 10:01 → 10:26, 62% → 83% | crouch deepens; bar 52 px, body 1890 px |

The other jobs seen that day work too: herbalist (gather 1588), mill (build 701), potter (build 761),
charcoal kiln (chop 1238 in seed 2), bloomery (build 605 in seed 2). The only non-work pose at a site is
`walk`: that is the tick a worker steps onto its tile.

Full frames: [farmer B](42-work-at-every-site/farmer-v10-b-full.png) (Kaelen beside the plots,
one green and one ripe), [miner B](42-work-at-every-site/miner-v5-b-full.png) (Freya and Jorah
at the mine mouth, "Work: mine · next load 61%"),
[woodcutter A](42-work-at-every-site/woodcutter-v2-a-full.png),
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

## Fixed: farmers had no field to farm

The council's food projects are `expand-farming` and `sow-grain`. They added an economy field
and nothing on the map. `getFields()` lays field *i* on the *i*-th `field` building, and no
`field` building was ever built (seed 3 had 4 economy fields and 0 `field` buildings). So fields
had no tiles and no worker, though the `field` job and its `farm` pose existed. The census at
day 1000 found no `field` building in seeds 1–7, 18 or 42.

Now a farming order also takes a council-scored site (`purpose: 'field'`) and lays a field plot
there (`applyProject`). The books are unchanged: the economy still counts farms and fields, not
plots. Production runs on building counts, which never include `field`. Seed 3 at day 1000 has
the same 18 people and the same buildings, plus 4 active plots. The plots post jobs like any
workplace, so the labour market moves. Seed 3's two farmers (v10, v17) come from the tailor and
dairy, which nobody staffs that day. The weaver and herder pairs above were filmed before this
change. In the census, seed 2 still staffs the tailor, the dairy and a field.
`tests/renderer/job-work-poses.test.ts` now watches seeds 3 and 2 and requires `field` among the
sites, in a work pose with its bar moving. The workshop watch in `tests/sim/jobs.test.ts` moved
from seed 42 to seed 1. Seed 42's 13 villagers now farm two plots and leave its dairy empty,
while seed 1 works both on day 495, and the watch requires both.

## Fixed: miners had no mine to work

`quarry` and `mine` post jobs (`building` skill, `build` pose), but none was built in 9 seeds by
Y3. It is the same kind of gap as the farmer's: a missing link, not a missing system. Once a
bloomery stands, its ore use puts `ironOre-shortfall` on the council's problem list every month
(seeds 2 and 3 at day 1000: severity 1, "stock declining"). `projectForProblem` had no project
for ore, so the problem was dropped, though `data/sim.json` already costs `build-mine` at 6.

The council now answers an ore shortfall with `build-mine`. A mine adds nothing to the forecast
books: its ore arrives as work loads (`workLoads.products`), so the shortfall never clears. One
mine standing or underway therefore meets it (`SOURCE_SITES` in `council.ts`). Without that the
council would order a mine every month. `tests/council.test.ts` was red before (`expected
['townBoard'] to include 'build-mine'`) and is green after. It also checks that no second mine is
ordered while one stands or is underway. Seeds 1–9, 18 and 42 each build exactly one mine by
day 1000 and staff it.

Stone needs no quarry: it is stocked when a site is ordered (`startConstruction`) and never
appears in the board's stocks, so no stone shortfall is raised. No quarry is built, and a mine
is the miner's site.

**The cost: the labour market moved again.** There are more workplaces than people, and the
two miners come out of the same pool. At day 1000, no town of those 11 staffs its tailor all
day. Seed 3's Jorah (v9), the baker above, now works the mine. The farmer, baker, smith, weaver,
herder and hunter pairs above were filmed before this change, at day 1000. By day 1500 (Y4,
25–28 people) the towns grow into the work: seeds 3 and 2 staff the mine, the tailor, the
dairy, a field, the woodcutter and the lodge, and seed 3 also staffs the bakery and smithy.
`tests/renderer/job-work-poses.test.ts` now watches day 1500 and requires the mine as well.

## Not fixed: no pasture

- **Herder.** No `pasture` is built. The dairy worker is the herder, and the herd stands in the
  pens (devlog y1m3-herd).

## Seen, not fixed: workers hidden behind the town

- Doireann (seed 3 v3), the woodcutter's other worker, works the hut's north side tile. The house
  south of it, its chimney and its smoke stand in front of her. The depth order is right, but she is
  hard to see. Cedric (v2), on the open side, reads clearly.
- Lira (v11) works the smithy's side tile behind the bloomery. The bloomery draws see-through over the
  followed villager, and smoke drifts across. Her hammer still reads. The other smith (v16) is in plain
  view in `smith-v11-b-full.png`.

Both are queued.
