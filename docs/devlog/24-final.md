# 24 — Final acceptance: every BRIEF milestone criterion, current numbers

This is the one final table. It has a row for each acceptance criterion in BRIEF.md
("Milestones and acceptance criteria"), with today's verdict and the run it rests on. The M2-M6
rows were re-run on 2026-12-17 against the sim at commit 5c80608, after the M5 store fix (f51bf9c)
and the famine-collapse fix (15bbd39). [40](40-m4-m6-verdicts.md) records this run's verdicts.
The two earlier rounds ran against e99cd27 and f665066 and are superseded. The older
acceptance docs
([21](21-acceptance-m0-m3.md), [22](22-acceptance-m4-m6.md), [25](25-acceptance-m5.md),
[27](27-acceptance-m6.md), [28](28-acceptance-m6-collapse.md),
[29 M4/M5](29-acceptance-m4-m5.md), [29 final](29-acceptance-final.md)) are dated records of
earlier sims. Where they disagree with this table, this table is current.

## Run size: 8 of 8 seeds x 50 years

The brief asks for 50 seeds x 50 years (M6). One command covers M2, M3, M4 (judged at year 40),
M5 (judged on years 1-30) and M6. This round ran 8 seeds on HEAD 5c80608:

```
npm run balance -- --seeds 8 --years 15 --jobs 4 --stop-when-decided   # probe first: M2/M3 PASS, 245 s
npm run balance -- --seeds 8 --years 50 --jobs 4 --checkpoint D:/workspace/.v-sim-v2-balance-ckpt/113-8x50.jsonl > out/final-8x50.txt
```

All 8 seeds ran from year 0 in one pass, starting from an empty checkpoint: 5877 s (about 98
minutes on 4 shared cores). The full 50 seeds would need about 10 hours, which no single command
here can run, so 8 seeds is the size this round can measure. The output (npm's two preamble
lines dropped, the sim commit added as line 1) is committed as
[24-final-balance.txt](24-final-balance.txt), so the numbers below can be checked line by line
(`tests/docs-devlog-final.test.ts` does that for every M2-M6 row and every per-seed row).

The probe used `--stop-when-decided`, which ends a seed once M2 and M3 are decided (year 8-10
here). So it checks M2 and M3 only: no seed reaches year 30, 40 or 50, where M5, M4 and M6 are
judged. The full run did not use it.

## Results

| Criterion | Verdict | Evidence |
| --- | --- | --- |
| M0: same seed, identical state hash after 10,000 ticks in the browser worker and Node | **PASS** (4 of 4 checks) | `npx vitest run tests/determinism.test.ts` on 2026-12-16: 4 passed (Node, worker bundle, Node vs worker, seed sensitivity) |
| M1: 20 years with no settlers, plausible forest and animal cycles (chart) | **PASS: 49 of 50 seeds** (gate: 0 hard failures, <= 5 soft) | `npm run balance -- --m1 --seeds 50 --years 20` on 2026-12-16, about 50 min (`out/final-m1-50x20.txt`): "M1 cycles: PASS 49/50 seeds plausible on every series; 0 hard failure(s) (need 0), 1 seed(s) with a species missing a second peak (allow <= 5)". The soft one is seed 41: boar range 42-93 with 1 peak in 20 years. Chart for seed 0 (trees 14322 → 25619; rabbit 6 peaks, deer 5, boar 3, wolf 4 in 20 years): [24-final-m1-cycles.svg](24-final-m1-cycles.svg). Re-run because ecology code changed since doc 29's run |
| M2: 8 settlers with the camp survive the first winter in >= 70% of 50 seeds | **PASS: 8 of 8 seeds** (needs >= 70 %; 42 of 50 not run; sim 5c80608) | [24-final-balance.txt](24-final-balance.txt): "M2 first winter: PASS 100.0% of 8 seeds survived (need >= 70.0%)". 6 of 8 lost nobody in year one |
| M3: >= 60% of 50 seeds reach 40+ people within 15 years | **PASS: 8 of 8 seeds** (needs >= 60 %; 42 of 50 not run; sim 5c80608) | Same file: "M3 growth: PASS 100.0% of 8 seeds reached 40+ within 15 years (need >= 60.0%)". Year reaching 40: 8 to 10, median 9 |
| M3: every council decision has a logged reason | **PASS** (8435 of 8435; sim 5c80608) | Same file: "M3 reasons: PASS 8435/8435 decisions logged with a reason" |
| M4: plausible age pyramid and life expectancy, family trees 3+ generations by year 40 | **FAIL: 6 of 7 surviving seeds** (needs >= 90 %; sim 5c80608) | Same file: "M4 lifecycle: FAIL 6/7 surviving seeds plausible at year 40 (need >= 90.0%)", mean living generations 3.3, mean life expectancy 32.6 y. Seed 5 collapsed before year 40 and counts for M6 only. The failing seed is 3: life expectancy 9.1 y against the judge's 15-60 y range, after two famines (peak 74, 160 starvation deaths, 0 people over 60 at year 40). Every surviving seed has 3 or 4 living generations. Bug 1 |
| M5: every chain exercised in a 30-year run | **PASS: 13 of 13 chains in 8 of 8 seeds** (sim 5c80608) | Same file: every "chain:" line reads "exercised in 8/8 seeds"; the last ones (leather→hide, hide+cloth→clothing) first run in year 2-3 |
| M5: no resource sits permanently at zero or unbounded | **FAIL: 5 of 8 seeds** (needs all; sim 5c80608) | Same file: "M5 economy: FAIL 5/8 surviving seeds exercised every chain within 30 years with no resource stuck at zero or unbounded (need all)". The failing seeds are the three towns that crashed (`m5.unboundedResources` in the checkpoint). Seed 3: log, plank, charcoal, ironOre, iron, cloth, herbs and clay. Seed 5: the same plus grain. Seed 4: flour. Food and bread (last round's failures) are now unbounded in 0 of 8 seeds. No resource is stuck at zero in any seed. Bug 2 |
| M6: each disaster occurs naturally across 50 seeds x 50 years | **PASS: 10 of 10 types in 8 seeds x 50 years** (below brief scale; sim 5c80608) | Same file: "M6 disasters: PASS 10/10 types occurred across 8 seeds x 50 years". Census: fire 125, disease 7767, famine 70, cold 70, storm 2834, flood 78, wolf 68, blight 128, livestock 231, accident 67. More seeds can only add events |
| M6: towns collapse and some recover | **PASS: 1 collapsed, 2 recovered** (needs >= 1 of each; sim 5c80608) | Same file: "M6 collapse and recovery: PASS 1 collapsed, 2 recovered (need >= 1 of each)". Seed 5 collapsed (peak 89, 0 at year 50). Seeds 3 and 4 recovered (peaks 74 and 109; 31 and 30 alive at year 50) |
| M7: screenshot set across all four seasons | **PASS** (10 of 10 shots) | [season-shots.md](season-shots.md), table written by `npm run season-shots -- --set seasons` (last re-shot 2026-12-16): spring, summer, autumn, winter, night, villagers at work and four panels |
| M7: no placeholders left | **PASS for drawn placeholders (0 in 10 of 10 shots); FAIL for final art (106 stand-ins)** | Same table: 0 unflagged placeholders, 92 stand-in frames from 16 stand-in keys across the 10 shots. `node scripts/validate-manifest.js` on 2026-12-16 printed, at the time: "manifest OK: 693 asset(s), every entry traced to PixelLab", "stand-ins: 106" (made without a paid PixelLab generation; blocked on a human for credits, [art-budget.md](art-budget.md)) |
| M8: inspector, chronicle, charts, overlays, follow camera | **PASS** (each opened and checked live) | [35-panels-live.md](35-panels-live.md): `npm run check-panels` opens the overlay, chronicle and statistics panels in all four seasons, clicks all 8 overlays and a chronicle row, and reads every chart. Frames: [33-seasons](33-seasons/) panels and the follow close-up [villagers-working](33-seasons/villagers-working.png). `npm run check-layout`: 18 of 18 states clear ([29](29-acceptance-final.md)) |
| M8: 500 villagers at 60 fps on mid-range hardware | **PASS for average fps on the 4x CPU-throttled proxy; FAIL for p1 (slowest 1% of frames) on the proxy; no real mid-range machine measured** | [34-throttled-fps.md](34-throttled-fps.md), re-measured 2026-12-16 on the full-art build: `npm run screenshot -- --bench 500 --throttle 4 --hour 7 --speed 1 [--gpu hardware]`, daytime window with 495 villagers drawn: average 144.2-174.5 fps in 4 of 4 throttled runs; p1 29.6-42.9 fps on hardware GL and 9.0-23.1 fps on software GL, below 60 in every throttled run. The throttle slows the main thread only, not the GPU or the sim worker; software GL p1 is 7 fps even unthrottled (SwiftShader) |
| M8: 1 game-year headless in under 10 s | **PASS** (6.3-6.6 s) | `npm run sim -- --seed 42 --years 1` on 2026-12-16, 3 runs, wall time including tsx start-up: 6.37, 6.59, 6.28 s, with the M1 run on another core (`out/final-headless-year.txt`). On a near-idle machine it was 4.6 s ([29](29-acceptance-final.md)) |

## What the balance report prints (8 of 8 seeds x 50 years)

From [24-final-balance.txt](24-final-balance.txt) (chain and resource lines cut, except three
of the unbounded resources):

```
Hollowmere balance — 8 seed(s) x 50 year(s), 4 job(s), 5877 s
M2 first winter: PASS 100.0% of 8 seeds survived (need >= 70.0%)
M3 growth: PASS 100.0% of 8 seeds reached 40+ within 15 years (need >= 60.0%)
M3 reasons: PASS 8435/8435 decisions logged with a reason (8435 chronicle entries)
M2 strict: 6/8 seeds lost nobody in year one; mean year-one deaths 0.50
M4 lifecycle: FAIL 6/7 surviving seeds plausible at year 40 (need >= 90.0%); left out 1 seed(s) whose town collapsed before year 40 (counted for M6 only): [5]; ... mean living generations 3.3, mean life expectancy 32.6 y
M5 economy: FAIL 5/8 surviving seeds exercised every chain within 30 years with no resource stuck at zero or unbounded (need all); ...
  log: min 41 max 3001, at zero 0.0% of months, stuck at zero in 0/8, unbounded in 2/8
  grain: min 0 max 2934, at zero 13.5% of months, stuck at zero in 0/8, unbounded in 1/8
  flour: min 0 max 201, at zero 1.3% of months, stuck at zero in 0/8, unbounded in 1/8
M6 disasters: PASS 10/10 types occurred across 8 seeds x 50 years, below the brief's 50 x 50
M6 collapse and recovery: PASS 1 collapsed, 2 recovered (need >= 1 of each) — collapsed [5], recovered [3 4]
alive at end of run: 87.5% (7/8); median year reaching 40: 9; 0 seed(s) stopped early once M2 and M3 were decided
causes of death (all seeds): starvation=564, ... oldAge=17, infant=120, fire=15, disease=270, ... wolf=5, ... accident=13
```

Per seed (from the CSV in the same file; seed 5 collapsed before year 40, so it has no M4 numbers):

| seed | end pop | peak | year 40+ | starvation | disease | end food | life exp. (y) | generations | M5 |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|:--|
| 0 | 162 | 162 | 9 | 41 | 37 | 15468 | 31.4 | 4 | pass |
| 1 | 154 | 154 | 9 | 1 | 70 | 14622 | 41.9 | 4 | pass |
| 2 | 178 | 178 | 9 | 1 | 41 | 13428 | 42.3 | 3 | pass |
| 3 | 31 | 74 | 8 | 160 | 17 | 576 | **9.1** | 3 | **fail** (log, plank, charcoal, ironOre, iron, cloth, herbs, clay) |
| 4 | 30 | 109 | 8 | 187 | 9 | 763 | 25.3 | 3 | **fail** (flour) |
| 5 | 0 | 89 | 10 | 112 | 6 | 0 |  |  | **fail** (as seed 3, plus grain) |
| 6 | 153 | 153 | 9 | 60 | 42 | 14493 | 26.4 | 3 | pass |
| 7 | 170 | 170 | 9 | 2 | 48 | 6052 | 51.6 | 3 | pass |

Average population by year (seeds still running): 9.9 (year 1), 43.3 (10), 58.9 (15), 67.3
(20), 77.8 (30), 98.4 (40), 108.0 (50). Against the e99cd27 run, the famine-collapse fix made
famines deadlier. Starvation deaths rose from 243 to 564, peaks fell from 141-199 to 74-178, M6
collapse went from FAIL to PASS (1 collapsed, 2 recovered), and M4 went from 7 of 8 to 6 of 7. The
M5 store fix cleared food and bread, which are now unbounded in 0 of 8 seeds. M5 still fails 5 of
8, but now in the three crashed towns. Verdicts and the per-seed reading are in
[40](40-m4-m6-verdicts.md).

## Bugs found

Each failing criterion is queued as its own fix. None is fixed here: this step measures, and the
judges stay as they are. The e99cd27 round's bugs are closed by this run. M5 food/bread
(agent:03cd2fce) is fixed, food and bread are unbounded in 0 of 8 seeds. M6 no collapse
(agent:7624da6d) is fixed, seed 5 collapsed. M4 seed 4 too few deaths (agent:121d4b16) no longer
shows: seed 4's life expectancy is 25.3 y.

1. **M4: a town that survives two famines before year 40 has a life expectancy below 15 y.** Seed
   3: 9.1 y, from 160 starvation deaths, with 0 people over 60 at year 40. With 8 seeds, the 90 %
   gate needs every surviving seed to pass. Queued: agent:375bef10 (same cause as manual:fac708ab).
2. **M5: every crashed town fails "unbounded", and every town that never crashed passes.** The
   judge measures stock per person, so a store that stays full while the town shrinks (74 → 31,
   109 → 30, 89 → 0) more than doubles per person. Queued: agent:3c23a9f0.
3. **A brief-scale run costs about 10 hours on 4 cores**, so it cannot finish inside one 2-hour
   command. This run's checkpoint is kept outside any worktree
   (`D:/workspace/.v-sim-v2-balance-ckpt/113-8x50.jsonl`), so a 50-seed run can resume from seeds
   0-7 if the sim is unchanged.

## The runs

```
npx vitest run tests/determinism.test.ts                                     # out/final-m0-determinism.txt
npm run balance -- --m1 --seeds 50 --years 20 --svg out/final-m1-cycles.svg  # out/final-m1-50x20.txt
npm run balance -- --seeds 8 --years 15 --jobs 4 --stop-when-decided        # HEAD 5c80608 probe, out/probe-8x15.txt
npm run balance -- --seeds 8 --years 50 --jobs 4 --checkpoint D:/workspace/.v-sim-v2-balance-ckpt/113-8x50.jsonl  # HEAD 5c80608, 2026-12-17 -> docs/devlog/24-final-balance.txt
node scripts/validate-manifest.js
npm run sim -- --seed 42 --years 1        # x3, wall time               # out/final-headless-year.txt
```

M7's frames and M8's panel check and fps bench are quoted from their latest runs in their own
docs (season-shots.md, re-shot 2026-12-16; 35; 34). This step changed no code.

## History: the first round of this doc (M7 and M8)

The first version of this doc measured M7 and M8 for the first time. What it found and fixed is
kept below as a record. Its own numbers are from that date.

### The season-shots run

`npm run season-shots`, full run after the new art, 5 min 2 s (other agents shared the 4
cores; 1 min 49 s alone), exit 0, at the time:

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

Frames: [spring](24-seasons/season-spring.png), [summer](24-seasons/season-summer.png),
[autumn](24-seasons/season-autumn.png), [winter](24-seasons/season-winter.png),
[night](24-seasons/night.png), [a villager at work](24-seasons/villagers-working.png). The 500-villager
bench then gave 321.0 fps average on an RTX 4090 ([bench-500.png](24-seasons/bench-500.png)), and
`npm run audit-provenance` traced 649 of 649 ids (648 assets at the time).

### Art gaps fixed

A human lifted the 400-generation floor for this step (art-budget.md, stop rule 3) to fix the
art gaps found here, most visible first. To rank them by visibility I ran seed 42 headless to
each season-shot date and counted building type × stage. 11 to 14 of the town's 15 buildings
were **damaged** on every date from day 405 on (storms damaged them and nothing repaired them;
since fixed, see the plan's storm-repair step). damaged had no winter art, so the whole winter
town drew summer roofs. That was the biggest gap on screen, so it went first:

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

294.5 generations were left unspent on purpose then: no other missing art showed in the ten
frames. The art still missing at that point:

| Gap | Seen on seed 42? | Price |
| --- | --- | --- |
| real child, elder, sick and female villager states (now derived from the base) | children yes, at about 16 px; never close up | ~80 |
| real build, farm, gather and carry animations (now derived from chop, walk and idle) | then no villager was seen working in year 1 | ~20 |
| winter under-construction, ruin and site art for every building | no: no building is in these stages in winter on seed 42 | ~10 a state |
| stages for the 11 part B buildings as real states (now pixel-tool edits) | the damaged ones, in summer | ~10 a state |

These are among today's 106 stand-ins (the M7 row above).

### Bugs that round found, and where they stand

1. **The chronicle dated founder deaths decades in the future** (`deathTick()` guessed from
   `bornTick + ageDays`). Fixed: the sim records real death ticks.
2. **From year 1, no villager was seen out at work** ("Work: none"). Fixed: villagers are out at
   work in year 1 in [33-seasons](33-seasons/) ([29](29-acceptance-final.md)).
3. **The speed bar covered the statistics panel.** Fixed: `npm run check-layout` measures the
   panels at 1280x720 and 1920x1080 and fails on any overlap.
4. **No chimney smoke in the winter town.** Fixed: occupied buildings smoke and light their
   windows, and storm damage is repaired.
5. **Fallbacks can hide missing stages.** The placeholder count proves no entity is drawn
   without art. It does not prove every stage and season has its own art; stand-ins are now
   flagged and counted on screen instead (season-shots.md).
6. **Statistics oddities** (mood flat at 50 %, wildlife chart against the HUD total, no lit
   windows at night). Fixed by the statistics and lighting steps; checked live in
   [35](35-panels-live.md).
