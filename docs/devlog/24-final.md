# 24 — Final evidence: every BRIEF milestone criterion

Each acceptance criterion in BRIEF.md ("Milestones and acceptance criteria"), with its
verdict and the evidence it rests on. M0 to M6 were measured in
[21-acceptance-m0-m3.md](21-acceptance-m0-m3.md) and
[22-acceptance-m4-m6.md](22-acceptance-m4-m6.md); I did not re-run them here (see "Runs").
M7 and M8 were measured in this step: [season-shots.md](season-shots.md) explains the
screenshot set and the provenance audit, and [23-performance.md](23-performance.md) holds
the performance work.

> **Re-verified after the sim changes:** [29-acceptance-final.md](29-acceptance-final.md),
> "UI and headless re-verification". The headless year now takes 4.6 s (it was 6.5 s). The
> season set was re-shot to [33-seasons](33-seasons/) with 0 placeholders, `check-layout` passes
> 18 of 18 states, and bugs 2, 3 and 4 below no longer show on screen.

## Results

| Criterion | Verdict | Evidence |
| --- | --- | --- |
| M0: same seed, identical state hash after 10,000 ticks in the browser worker and Node | **PASS** | 21, `tests/determinism.test.ts` (Node, worker bundle, Node vs worker, seed sensitivity) |
| M1: 20 years with no settlers, plausible forest and animal cycles (chart) | **PASS** (after tuning) | 21, `npm run balance -- --m1 --seeds 50 --years 20`, chart [m1-cycles.svg](m1-cycles.svg) |
| M2: 8 settlers with the camp survive the first winter in >= 70% of 50 seeds | **PASS** (100.0% of 50) | 21; no regression at 6 × 10 in 22 |
| M3: >= 60% of 50 seeds reach 40+ people within 15 years | **PASS** (98.0% of 50) | 21; no regression at 6 × 10 in 22 |
| M3: every council decision has a logged reason | **PASS** (3086 of 3086) | 21; 474/474 at 6 × 10 in 22 |
| M4: plausible age pyramid, life expectancy, 3+ generations by year 40 | **PASS** (1 seed) | 22, `out/final-1x40.txt`: 4 living generations, life expectancy 35.4 y |
| M5: every chain exercised in 30 years, no resource stuck at zero or unbounded | **PASS on 4 of 6 seeds** (needs all) | 22, `out/final-6x10.txt`: wool/cloth/leather/hide stuck at zero in 1 seed, clothing in 2, food unbounded in 1 |
| M6: each disaster occurs naturally across 50 seeds × 50 years | **9 of 10** at 6 × 10 | 22: famine 0 (food never below 1314 kg vs a 400 kg threshold) |
| M6: some towns collapse and some recover | **not evidenced** | 22: 0 collapsed, 0 recovered at 6 × 10 |
| M7: screenshot set across all four seasons | **PASS** | `npm run season-shots`, exit 0: [spring](24-seasons/season-spring.png), [summer](24-seasons/season-summer.png), [autumn](24-seasons/season-autumn.png), [winter](24-seasons/season-winter.png), plus [night](24-seasons/night.png) and [a villager at work](24-seasons/villagers-working.png) |
| M7: no placeholders left | **PASS** (0 in 10 of 10 frames, after fallbacks) | season-shots table below; the check fails with 3 placeholders when the animal art is removed. Every building seed 42 shows damaged now has its own winter art ("Art gaps fixed"); the fallbacks that remain are listed in bug 5 |
| M7: art comes from PixelLab (art pipeline) | **PASS** (649 of 649 ids traced) | `npm run audit-provenance`: 388 in [art-budget.md](art-budget.md), 261 more in PixelLab tool calls in the session transcripts; `npm run validate-art` passes (648 assets at the time) |
| M8: inspector, chronicle, charts, overlays, follow camera | **PASS** (each drawn) | [inspector](24-seasons/panel-inspector.png), [chronicle](24-seasons/panel-chronicle.png), [statistics](24-seasons/panel-statistics.png), [fertility overlay](24-seasons/panel-overlay-fertility.png); follow and selection centre the camera ([villagers-working](24-seasons/villagers-working.png)). Bugs 1 and 3 are visible in these frames |
| M8: 500 villagers at 60 fps on mid-range hardware | **PASS on a high-end GPU; PASS on the 4x CPU-throttled proxy (5 of 5 runs, 96.9-140.6 fps); no real mid-range machine measured** | Update, [34](34-throttled-fps.md): `npm run screenshot -- --bench 500 --throttle 4 [--gpu hardware]`, 100.5-102.5 fps hardware GL, 96.9-140.6 fps software GL. This step: `npm run screenshot -- --bench 500 --fps 10 --gpu hardware`: **321.0 fps** average, worst frame 14 ms, RTX 4090 ([bench-500.png](24-seasons/bench-500.png)). Software GL on 1 shared core: 36.1 fps (23). No mid-range machine was measured |
| M8: 1 game-year headless in under 10 s | **PASS** | this step: `npm run sim -- --seed 42 --years 1`, **6.5 s** wall including tsx start-up; 23: 6.0 s wall, 4.9 s tick loop |

## The season-shots run

`npm run season-shots`, full run after the new art, 5 min 2 s (other agents shared the 4
cores; 1 min 49 s alone), exit 0:

```
season-shots: frame | placeholders
  season-spring              0
  season-summer              0
  season-autumn              0
  season-winter              0
  night                      0
  villagers-working          0
  panel-inspector            0
  panel-chronicle            0
  panel-statistics           0
  panel-overlay-fertility    0
season-shots: PASS, 10 frames in docs/devlog/24-seasons, zero placeholders
```

I looked at every frame. All four seasons are clearly different (green grass with pines;
autumn ochre; winter snow with snow-laden pines and a winter road). Buildings sit on their
tiles at every stage, and none is a placeholder. In winter every roof in town now carries
white snow, holes and all. The bugs below are what is still wrong; each is queued.

## Art gaps fixed

A human lifted the 400-generation floor for this step (art-budget.md, stop rule 3) to fix the
art gaps found here, most visible first. To rank them by visibility I ran seed 42 headless to
each season-shot date and counted building type × stage. 11 to 14 of the town's 15 buildings
are **damaged** on every date from day 405 on. (Storms damage them and nothing repairs them:
a sim finding, queued.) damaged had no winter art, so the whole winter town drew summer
roofs. That was the biggest gap on screen, so it went first:

- **damaged/Winter for all 12 types seed 42 shows damaged:** woodenHouse, mill, bakery,
  dairy, smithy, woodcutter, potter, herbalist, tailor, tanner and bloomery as
  `create_object_state` of each building's own PixelLab object (3 batches: 50, 50 and 10,
  each with `get_balance` before it, charged as quoted, 404.5 → 294.5). The charcoal kiln has
  no PixelLab object, so it got a free `pixelart_workbench` snow edit of its damaged picture.
  abandoned/Winter reuses each of them. `tests/art/buildings-damaged-winter.test.ts` (36
  tests, red before the art) checks that each one resolves exactly, comes from its own
  building, carries clearly more snow than damaged/Summer, and stands on the active anchor.
- **The damaged tint is gone from art that shows the damage.** `frame.ts` multiplied every
  damaged building by a brown tint, which made the new snow beige next to the white ground.
  Its comment said the tint was for borrowed art. `buildingStageTint()` now tints only a
  placeholder, art borrowed from another stage, or abandoned (its picture is the damaged one,
  so the tint is all that tells them apart). Tested in `tests/renderer/stage-tint.test.ts`.

The new winter frame, at zoom 3, has each building standing on its footprint, with drifts at
the walls and holes in the snowy roofs.

**Not spent, on purpose: 294.5 generations left.** No other missing art shows in any of the
ten frames. Trees are not a gap: every pine has its own art at all 6 stages and 4 seasons
(24 files), and the sim has no other species. The art still missing, priced, for whoever
picks it up next:

| Gap | Seen on seed 42? | Price |
| --- | --- | --- |
| real child, elder, sick and female villager states (now derived from the base) | children yes, at about 16 px; never close up | ~80 |
| real build, farm, gather and carry animations (now derived from chop, walk and idle) | no: no villager is seen working in year 1 (bug 2) | ~20 |
| winter under-construction, ruin and site art for every building | no: no building is in these stages in winter on seed 42 | ~10 a state |
| stages for the 11 part B buildings as real states (now pixel-tool edits) | the damaged ones, in summer | ~10 a state |

## Bugs found

1. **The chronicle dates founder deaths decades in the future.** "Y39 M4 Gareth dies
   (disease) aged 38" sits at the top of every chronicle frame. It is already there on
   day 135. `deathTick()` (`src/ui/inspector.ts`) is `bornTick + ageDays × ticksPerDay`, and
   founders have `bornTick` 0 with an adult `ageDays`. The sim should record the death tick.
2. **From year 1, no villager is seen out at work.** At day 495, 10:00 and 12:00, no villager
   sprite is visible in town at zoom 2. Villagers v0 to v7 all show Goal work, Plan "work at
   job", Work: none, and their skills sit at 0.00 or 1.00 after 1.4 years. On day 135
   villagers are out working, so the close-up is from year 0.
3. **The speed bar covers the statistics panel**, hiding the Age pyramid and Food chart
   titles ([panel-statistics.png](24-seasons/panel-statistics.png)). The HUD line at the
   top runs under the Inspector box in every frame. **Fixed**: the full statistics panel
   starts below the speed bar's measured bottom edge (`--controls-bottom`, so a debug-menu
   row or a status line can't cover it) and hides the chronicle it used to cover; the
   inspector starts 8 px below the HUD. `npm run check-layout` measures the DOM bounding
   boxes (src/ui/layout.ts) at 1280x720 and 1920x1080 in nine panel states and fails on any overlap.
4. **No chimney smoke in the winter town** at −4.9 °C
   ([season-winter.png](24-seasons/season-winter.png)). The snowless damaged roofs are
   **fixed** (see "Art gaps fixed"). The smoke is a sim matter: a hearth only burns on a day
   firewood is burned. And the town stays damaged all year, because nothing repairs storm
   damage.
5. **Fallbacks can hide missing stages.** Removing all of `trees.json` still draws 0
   placeholders, because `tree/pine/mature/Summer` from the slice covers every stage and
   season. The placeholder count proves no entity is drawn without art. It does not prove
   every stage and season has its own art. Trees do have it (24 files). The building
   fallbacks still in use are listed in the table under "Art gaps fixed".
6. **Statistics oddities:** mood is flat at 50% for 18 months, the wildlife chart totals 96
   against the HUD's 332 animals, and the night frame has no lit windows.

## Runs

- `npm run season-shots` (10 frames) and `npm run audit-provenance`, both full, re-run after
  the new art.
- Building stages per date: seed 42 headless to days 135, 405, 495, 585 and 675 at 12:00,
  counting `renderState().buildings` by type and stage (a scratch probe, not checked in).
- Bench: 10 s at `--gpu hardware`, not 30 s as in 23; both runs agree (321.0 vs 327.2 fps).
- M0 to M6 were not re-run. Their full runs are minutes to hours, this step changed no sim
  code, and the merge gate runs the test suite. Their verdicts are carried over from 21 and
  22 as they stand, including the M5 and M6 gaps.
