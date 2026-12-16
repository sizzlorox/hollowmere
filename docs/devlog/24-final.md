# 24 — Final acceptance: every BRIEF milestone criterion, current numbers

This is the one final table. It has a row for each acceptance criterion in BRIEF.md
("Milestones and acceptance criteria"), with today's verdict and the run it rests on. The M2-M6
rows were re-run on 2026-12-17 against the sim at commit e99cd27 (the first round, on
2026-12-16, ran against f665066). The older acceptance docs
([21](21-acceptance-m0-m3.md), [22](22-acceptance-m4-m6.md), [25](25-acceptance-m5.md),
[27](27-acceptance-m6.md), [28](28-acceptance-m6-collapse.md),
[29 M4/M5](29-acceptance-m4-m5.md), [29 final](29-acceptance-final.md)) are dated records of
earlier sims. Where they disagree with this table, this table is current.

## Run size: 8 of 8 seeds x 50 years

The brief asks for 50 seeds x 50 years (M6). One command covers M2, M3, M4 (judged at year 40),
M5 (judged on years 1-30) and M6. This round ran 8 seeds on HEAD e99cd27:

```
npm run balance -- --seeds 8 --years 50 --jobs 4 --checkpoint out/final-8x50.jsonl > out/final-8x50.txt
```

Seeds 0-1 finished in a first attempt that was cut off; the checkpoint resumed the run and seeds
2-7 finished in 5192 s (about 87 minutes on 4 shared cores). The full 50 seeds would need about
10 hours, which no single command here can run, so 8 seeds is the size this round can measure.
The output (npm's two preamble lines dropped, the sim commit added as line 1) is committed as
[24-final-balance.txt](24-final-balance.txt), so the numbers below can be checked line by line
(`tests/docs-devlog-final.test.ts` does that for every M2-M6 row and every per-seed row).

**Every number is identical to the 2026-12-16 run on f665066.** That is expected: `git diff
f665066 e99cd27 -- src/sim data` is empty. Since f665066 only the renderer, UI, worker, tests
and docs changed (the animal-state and famine-spiral sim work is older than f665066), and the sim is
deterministic per seed (M0). So the M4, M5 and M6 failures still stand on HEAD.

`--stop-when-decided` was not used. It ends a seed once M2 and M3 are decided (by year 15), so
no seed would reach year 30, 40 or 50, where M5, M4 and M6 are judged.

## Results

| Criterion | Verdict | Evidence |
| --- | --- | --- |
| M0: same seed, identical state hash after 10,000 ticks in the browser worker and Node | **PASS** (4 of 4 checks) | `npx vitest run tests/determinism.test.ts` on 2026-12-16: 4 passed (Node, worker bundle, Node vs worker, seed sensitivity) |
| M1: 20 years with no settlers, plausible forest and animal cycles (chart) | **PASS: 49 of 50 seeds** (gate: 0 hard failures, <= 5 soft) | `npm run balance -- --m1 --seeds 50 --years 20` on 2026-12-16, about 50 min (`out/final-m1-50x20.txt`): "M1 cycles: PASS 49/50 seeds plausible on every series; 0 hard failure(s) (need 0), 1 seed(s) with a species missing a second peak (allow <= 5)". The soft one is seed 41: boar range 42-93 with 1 peak in 20 years. Chart for seed 0 (trees 14322 → 25619; rabbit 6 peaks, deer 5, boar 3, wolf 4 in 20 years): [24-final-m1-cycles.svg](24-final-m1-cycles.svg). Re-run because ecology code changed since doc 29's run |
| M2: 8 settlers with the camp survive the first winter in >= 70% of 50 seeds | **PASS: 8 of 8 seeds** (needs >= 70 %; 42 of 50 not run) | [24-final-balance.txt](24-final-balance.txt): "M2 first winter: PASS 100.0% of 8 seeds survived (need >= 70.0%)". 6 of 8 lost nobody in year one |
| M3: >= 60% of 50 seeds reach 40+ people within 15 years | **PASS: 8 of 8 seeds** (needs >= 60 %; 42 of 50 not run) | Same file: "M3 growth: PASS 100.0% of 8 seeds reached 40+ within 15 years (need >= 60.0%)". Year reaching 40: 8 to 10, median 9 |
| M3: every council decision has a logged reason | **PASS** (9713 of 9713) | Same file: "M3 reasons: PASS 9713/9713 decisions logged with a reason" |
| M4: plausible age pyramid and life expectancy, family trees 3+ generations by year 40 | **FAIL: 7 of 8 seeds** (needs >= 90 %) | Same file: "M4 lifecycle: FAIL 7/8 surviving seeds plausible at year 40 (need >= 90.0%)", mean living generations 3.4, mean life expectancy 45.6 y. The failing seed is 4: life expectancy 65.9 y against the judge's 15-60 y range, from only 18 deaths in 40 years (CSV row 4). Every seed has 3 or 4 living generations. Bug 2 |
| M5: every chain exercised in a 30-year run | **PASS: 13 of 13 chains in 8 of 8 seeds** | Same file: every "chain:" line reads "exercised in 8/8 seeds"; the last ones (leather→hide, hide+cloth→clothing) first run in year 2-3 |
| M5: no resource sits permanently at zero or unbounded | **FAIL: 6 of 8 seeds** (needs all) | Same file: "M5 economy: FAIL 6/8 surviving seeds exercised every chain within 30 years with no resource stuck at zero or unbounded (need all)". Seed 3: food unbounded (max 23,112 kg in 30 years). Seed 5: bread unbounded. No resource is stuck at zero in any seed (`m5.unboundedResources` in the checkpoint). Bug 1 |
| M6: each disaster occurs naturally across 50 seeds x 50 years | **PASS: 10 of 10 types in 8 seeds x 50 years** (below brief scale) | Same file: "M6 disasters: PASS 10/10 types occurred across 8 seeds x 50 years". Census: fire 130, disease 7397, famine 19, cold 74, storm 2893, flood 69, wolf 78, blight 142, livestock 202, accident 82. More seeds can only add events |
| M6: towns collapse and some recover | **FAIL: 0 collapsed, 2 recovered** (needs >= 1 of each) | Same file: "M6 collapse and recovery: FAIL 0 collapsed, 2 recovered (need >= 1 of each)", recovered seeds 5 and 6. All 8 towns are alive at year 50 (141-199 people). Bug 3 |
| M7: screenshot set across all four seasons | **PASS** (10 of 10 shots) | [season-shots.md](season-shots.md), table written by `npm run season-shots -- --set seasons` (last re-shot 2026-12-16): spring, summer, autumn, winter, night, villagers at work and four panels |
| M7: no placeholders left | **PASS for drawn placeholders (0 in 10 of 10 shots); FAIL for final art (106 stand-ins)** | Same table: 0 unflagged placeholders, 92 stand-in frames from 16 stand-in keys across the 10 shots. `node scripts/validate-manifest.js` on 2026-12-16: "manifest OK: 693 asset(s), every entry traced to PixelLab", "stand-ins: 106" (made without a paid PixelLab generation; blocked on a human for credits, [art-budget.md](art-budget.md)) |
| M8: inspector, chronicle, charts, overlays, follow camera | **PASS** (each opened and checked live) | [35-panels-live.md](35-panels-live.md): `npm run check-panels` opens the overlay, chronicle and statistics panels in all four seasons, clicks all 8 overlays and a chronicle row, and reads every chart. Frames: [33-seasons](33-seasons/) panels and the follow close-up [villagers-working](33-seasons/villagers-working.png). `npm run check-layout`: 18 of 18 states clear ([29](29-acceptance-final.md)) |
| M8: 500 villagers at 60 fps on mid-range hardware | **PASS for average fps on the 4x CPU-throttled proxy; FAIL for p1 (slowest 1% of frames) on the proxy; no real mid-range machine measured** | [34-throttled-fps.md](34-throttled-fps.md), re-measured 2026-12-16 on the full-art build: `npm run screenshot -- --bench 500 --throttle 4 --hour 7 --speed 1 [--gpu hardware]`, daytime window with 495 villagers drawn: average 144.2-174.5 fps in 4 of 4 throttled runs; p1 29.6-42.9 fps on hardware GL and 9.0-23.1 fps on software GL, below 60 in every throttled run. The throttle slows the main thread only, not the GPU or the sim worker; software GL p1 is 7 fps even unthrottled (SwiftShader) |
| M8: 1 game-year headless in under 10 s | **PASS** (6.3-6.6 s) | `npm run sim -- --seed 42 --years 1` on 2026-12-16, 3 runs, wall time including tsx start-up: 6.37, 6.59, 6.28 s, with the M1 run on another core (`out/final-headless-year.txt`). On a near-idle machine it was 4.6 s ([29](29-acceptance-final.md)) |

## What the balance report prints (8 of 8 seeds x 50 years)

From [24-final-balance.txt](24-final-balance.txt) (chain and resource lines cut, except the two
unbounded resources):

```
Hollowmere balance — 8 seed(s) x 50 year(s), 4 job(s), 5192 s
M2 first winter: PASS 100.0% of 8 seeds survived (need >= 70.0%)
M3 growth: PASS 100.0% of 8 seeds reached 40+ within 15 years (need >= 60.0%)
M3 reasons: PASS 9713/9713 decisions logged with a reason (9713 chronicle entries)
M2 strict: 6/8 seeds lost nobody in year one; mean year-one deaths 0.50
M4 lifecycle: FAIL 7/8 surviving seeds plausible at year 40 (need >= 90.0%); ... mean living generations 3.4, mean life expectancy 45.6 y
M5 economy: FAIL 6/8 surviving seeds exercised every chain within 30 years with no resource stuck at zero or unbounded (need all); ...
  food: min 43.04 max 23112, at zero 0.0% of months, stuck at zero in 0/8, unbounded in 1/8
  bread: min 0 max 31.62, at zero 73.1% of months, stuck at zero in 0/8, unbounded in 1/8
M6 disasters: PASS 10/10 types occurred across 8 seeds x 50 years, below the brief's 50 x 50
M6 collapse and recovery: FAIL 0 collapsed, 2 recovered (need >= 1 of each) — collapsed [], recovered [5 6]
alive at end of run: 100.0% (8/8); median year reaching 40: 9; 0 seed(s) stopped early once M2 and M3 were decided
causes of death (all seeds): starvation=243, ... oldAge=42, infant=130, fire=14, disease=235, ... wolf=6, ... accident=10
```

Per seed (from the CSV in the same file):

| seed | end pop | peak | year 40+ | starvation | disease | end food | life exp. (y) | generations | M5 |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|:--|
| 0 | 199 | 199 | 9 | 5 | 27 | 23021 | 56.9 | 3 | pass |
| 1 | 167 | 167 | 9 | 13 | 49 | 10385 | 39.7 | 3 | pass |
| 2 | 195 | 195 | 9 | 0 | 12 | 21404 | 59.1 | 4 | pass |
| 3 | 170 | 172 | 8 | 1 | 37 | 19022 | 46.3 | 3 | **fail** (food) |
| 4 | 147 | 163 | 8 | 86 | 21 | 41219 | **65.9** | 3 | pass |
| 5 | 141 | 141 | 9 | 64 | 31 | 12115 | 22.3 | 4 | **fail** (bread) |
| 6 | 150 | 150 | 9 | 74 | 29 | 23271 | 25.2 | 3 | pass |
| 7 | 186 | 186 | 10 | 0 | 29 | 11017 | 49.5 | 4 | pass |

Average population by year: 9.9 (year 1), 43.0 (10), 61.5 (15), 79.4 (20), 110.0 (30), 138.3
(40), 167.4 (50). Same seeds as doc 29's run on an older sim: towns are smaller now (peaks
141-199 against 206-382), starvation deaths fell from 549 to 243, and M4 went from 8 of 8 to 7 of
8, M5 from 7 of 8 to 6 of 8, recoveries from 1 to 2. Against the f665066 run of 2026-12-16 nothing
moved: same per-seed CSV, same summary lines, same 9713 council decisions.

## Bugs found

Each failing criterion is queued as its own fix. None is fixed here: this step measures, and the
judges stay as they are.

1. **M5: a stock still grows without bound in 2 of 8 seeds.** Seed 3: food (the same seed failed
   in docs 29 and 32). Seed 5: bread, which sits at zero in 73 % of months across all seeds yet
   piles up in that one. Queued: agent:03cd2fce.
2. **M4: seed 4 has too few deaths.** Life expectancy at birth 65.9 y, from 18 deaths in 40 years
   in a town of 163. Seed 4 has the most starvation deaths of the run (86), so most of its dying
   comes after year 40. Queued: agent:121d4b16.
3. **M6: no town dies out.** 0 of 8 here, 0 of 8 in doc 29. Rationing keeps every crashed town
   alive. Seeds 5 and 6 crash and recover; none falls to 0. 42 seeds were not run and could still
   hold a collapse. Queued: agent:7624da6d.
4. **A brief-scale run costs about 10 hours on 4 cores**, so it cannot finish inside one 2-hour
   command. The checkpoint resumes it, but it lives in the worktree's ignored `out/`. Doc 29 bug 5
   queued the sim stamp for checkpoint lines.

## The runs

```
npx vitest run tests/determinism.test.ts                                     # out/final-m0-determinism.txt
npm run balance -- --m1 --seeds 50 --years 20 --svg out/final-m1-cycles.svg  # out/final-m1-50x20.txt
npm run balance -- --seeds 8 --years 50 --jobs 4 --checkpoint out/final-8x50.jsonl  # HEAD e99cd27, 2026-12-17 -> docs/devlog/24-final-balance.txt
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
