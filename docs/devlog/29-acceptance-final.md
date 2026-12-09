# 29 — Final acceptance, M0 to M8, at the brief's scale

Every BRIEF acceptance criterion, M0 to M8, with the run that measured it and a verdict. The
criteria are the BRIEF's own words; none is narrowed here. Previous rounds:
[21](21-acceptance-m0-m3.md) (M0-M3), [22](22-acceptance-m4-m6.md), [24](24-final.md) (M7, M8),
[28](28-acceptance-m6-collapse.md) (M6 collapse), [29 M4/M5](29-acceptance-m4-m5.md),
[30](30-m3-growth.md) (M3 fix), [32](32-m4-birth-spacing.md) (M4 fix).

## Run size: 8 of 50 seeds x 50 years finished

The brief asks for 50 seeds x 50 years (M6). One command covers M2, M3, M4 (judged at year 40),
M5 (30 years) and M6 together:

```
npm run balance -- --seeds 50 --years 50 --jobs 4 --checkpoint out/final-50x50.jsonl
```

**It did not finish.** This is the second attempt. The first one (an earlier version of this doc)
got through 11 seeds, but it measured the sim from before the M3 fix (doc 30, migrants become
villagers) and the M4 fix (doc 32, births spaced 2-3 years and rationing). Its checkpoint was
lost when that step's worktree was removed. This round started a fresh checkpoint on the final
sim (commit 0989c2c) and ran for its full 2-hour limit on the 4 shared cores. **8 seeds (0-7)
finished.**

Towns are now 3-4 times larger than in the first attempt: peaks of 206-382 people, against 63-88
before (average 78 at year 15, 228 at year 40, 274 at year 50). The cost of a seed grows with
its population, so a 50-year seed now takes about 1 hour on one core (8 seeds in 2 hours on 4
workers). All 50 seeds would need about 12.5 hours on the 4 cores this plan may use. The
checkpoint makes that resumable: rerun the command above (it skips finished seeds), then the
`--report-only` one below.

Every M2-M6 number below is from `out/final-50x50-partial.txt`:

```
npm run balance -- --seeds 50 --years 50 --checkpoint out/final-50x50.jsonl --report-only
```

Seeds 0-7 are the first eight seeds in order, not a chosen sample. Each worker takes the next
seed when it finishes one, so the 2-hour cut fell on seed order, not on seed speed.

## Results

| Criterion | Verdict | Evidence |
| --- | --- | --- |
| M0: same seed, identical state hash after 10,000 ticks in the browser worker and Node | **PASS** | `out/final-m0-determinism.txt`: `tests/determinism.test.ts` 4/4 (Node, worker bundle, Node vs worker, seed sensitivity) |
| M1: 20 years, no settlers, plausible forest and animal cycles (chart) | **PASS: 49 of 50 seeds** (gate: 0 hard failures, <= 5 soft) | Commit a03e376 (wolves hunt boar), `npm run balance -- --m1 --seeds 50 --years 20`: "PASS 49/50, 0 hard failures, 1 seed (10) missing a second peak". Before it, `out/final-m1-50x20.txt` had 48/50 (boar in seeds 18 and 42 had 1 peak). Not re-run here: M1 has no settlers, and since a03e376 only `lifecycle.ts`, `needs.ts` and `settlement.ts` changed, all of them settler code. The 4 cores were busy with the 50 x 50 run. Chart [29-final-m1-cycles.svg](29-final-m1-cycles.svg) |
| M2: 8 settlers with the camp survive the first winter in >= 70% of 50 seeds | **PASS: 8 of 8 seeds** (100.0 %); 42 of 50 not run | `out/final-50x50-partial.txt`: "M2 first winter: PASS 100.0% of 8 seeds survived (need >= 70.0%)"; "M2 strict: 7/8 seeds lost nobody in year one; mean year-one deaths 0.13" |
| M3: >= 60% of 50 seeds reach 40+ people within 15 years | **PASS: 8 of 8 seeds** (100.0 %, needs >= 60 %); 42 of 50 not run | Same file: "M3 growth: PASS 100.0% of 8 seeds reached 40+ within 15 years". Every seed reached 40 in year 7 or 8; median year 7. The first attempt (old sim) had 3 of 11 |
| M3: every council decision has a logged reason | **PASS** (12241 of 12241) | Same file: "M3 reasons: PASS 12241/12241 decisions logged with a reason" |
| M4: plausible age pyramid and life expectancy, family trees 3+ generations by year 40 | **PASS: 8 of 8 seeds alive at year 40** (needs >= 90 %) | Same file: "M4 lifecycle: PASS 8/8 surviving seeds plausible at year 40 … mean living generations 3.8, mean life expectancy 40.9 y". Life expectancy by seed: 40.2, 41.0, 54.1, 45.1, 42.5, 22.9, 34.1, 47.4 (judge range 15-60 y); generations 3-4 in every seed. Seed 4, the old outlier (1 generation, 9.9 y), now has 3 generations and 42.5 y. These equal doc 32's 12 x 40 values for seeds 0-7, as a deterministic sim judged at year 40 should |
| M5: every chain exercised in a 30-year run | **PASS: 8 of 8 seeds** (needs all) | Same file: all 13 chains "exercised in 8/8 seeds", the last (leather→hide, hide+cloth→clothing) by year 4 |
| M5: no resource sits permanently at zero or unbounded | **FAIL: 7 of 8 seeds** (needs all) | Same file: "M5 economy: FAIL 7/8"; "food: min 71.72 max 29283 … stuck at zero in 0/8, unbounded in 1/8". The failing seed is 3 (`m5Pass` 0 in the CSV; all its chains run). Food piles up without bound there. Every other resource is "stuck at zero in 0/8, unbounded in 0/8". Doc 32 found the same seed failing at 12 x 40. Bug 1 |
| M6: each disaster occurs naturally across 50 seeds x 50 years | **PASS: 10 of 10 types in 8 seeds x 50 years** (below brief scale: 8 of 50 seeds) | Same file: fire 129, disease 8921, famine 32, cold 72, storm 2917, flood 57, wolf 72, blight 155, livestock 183, accident 73. More seeds can only add events, so the full run cannot lose a type |
| M6: some towns collapse and some recover | **FAIL: 0 collapsed, 1 recovered** (needs >= 1 of each) | Same file: "M6 collapse and recovery: FAIL 0 collapsed, 1 recovered — collapsed [], recovered [5]". A collapse means the town dies out (`collapseAndRecovery`: population reaches 0). Seed 4 fell from 249 to 113 but did not die out. The first attempt (old sim) had 2 collapsed; rationing (doc 32) removed them. 42 seeds not run could still show one. Bug 2 |
| M7: screenshot set across all four seasons | **PASS** (not re-run this step) | [24](24-final.md): `npm run season-shots`, spring/summer/autumn/winter in [24-seasons](24-seasons/) |
| M7: no placeholders left | **PASS for drawn placeholders; FAIL for final art: 106 manifest entries are stand-ins** | [24](24-final.md): 0 coloured placeholders in the season set. `npm run audit-provenance` → `out/final-provenance.txt`: "694 entries … 0 unproven … PASS". But [art-budget.md](art-budget.md) lists 106 stand-ins (villager variants and work animations derived by script, part-B building states edited with pixel tools), blocked on PixelLab credits (bug 4) |
| M8: inspector, chronicle, charts, overlays, follow camera | **PASS** (not re-run this step) | [24](24-final.md): panel screenshots in [24-seasons](24-seasons/) |
| M8: 500 villagers at 60 fps on mid-range hardware | **PASS on a high-end GPU; not evidenced on mid-range** (not re-run) | [24](24-final.md): 321.0 fps average with 500 villagers on an RTX 4090; software GL on one core 36.1 fps ([23](23-performance.md)); see also [31](31-software-gl-fps.md). No mid-range machine was available |
| M8: 1 game-year headless in under 10 s | **PASS** (not re-run this step) | [24](24-final.md): `npm run sim -- --seed 42 --years 1`, 6.5 s wall. Not re-timed here: all 4 cores were busy with the 50 x 50 run, which would make a timing meaningless. The plan's next step re-times it after the sim changes |

## What the balance report prints (8 of 50 seeds x 50 years)

From `out/final-50x50-partial.txt` (the per-chain and per-resource lines are cut here, except
food):

```
Hollowmere balance — 8 of 50 (report-only, from checkpoint) seed(s) x 50 year(s), 4 job(s), 0 s
M2 first winter: PASS 100.0% of 8 seeds survived (need >= 70.0%)
M3 growth: PASS 100.0% of 8 seeds reached 40+ within 15 years (need >= 60.0%)
M3 reasons: PASS 12241/12241 decisions logged with a reason (12241 chronicle entries)
M2 strict: 7/8 seeds lost nobody in year one; mean year-one deaths 0.13
M4 lifecycle: PASS 8/8 surviving seeds plausible at year 40 (need >= 90.0%); left out 0 seed(s) whose town collapsed before year 40 (counted for M6 only): []; 0 seed(s) alive but did not reach year 40; mean living generations 3.8, mean life expectancy 40.9 y
M5 economy: FAIL 7/8 surviving seeds exercised every chain within 30 years with no resource stuck at zero or unbounded (need all); left out 0 seed(s) whose town collapsed before year 30 (counted for M6 only): []
  food: min 71.72 max 29283, at zero 0.0% of months, stuck at zero in 0/8, unbounded in 1/8
M6 disasters: PASS 10/10 types occurred across 8 seeds x 50 years, below the brief's 50 x 50
M6 collapse and recovery: FAIL 0 collapsed, 1 recovered (need >= 1 of each) — collapsed [], recovered [5]
alive at end of run: 100.0% (8/8); median year reaching 40: 7; 0 seed(s) stopped early once M2 and M3 were decided
causes of death (all seeds): starvation=549, cold=0, thirst=0, health=0, oldAge=39, infant=305, fire=11, disease=474, famine=0, storm=0, flood=0, wolf=7, blight=0, livestock=0, accident=13, other=0
```

Per seed (from the CSV in the same file):

| seed | end pop | peak | year 40+ | starvation | disease | end food | life exp. (y) | generations | M5 |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|:--|
| 0 | 296 | 296 | 8 | 78 | 79 | 37439 | 40.2 | 4 | pass |
| 1 | 321 | 321 | 7 | 1 | 86 | 24577 | 41.0 | 3 | pass |
| 2 | 382 | 382 | 7 | 9 | 32 | 25633 | 54.1 | 4 | pass |
| 3 | 319 | 322 | 8 | 13 | 55 | 16567 | 45.1 | 4 | **fail** |
| 4 | 113 | 249 | 7 | 196 | 77 | 47324 | 42.5 | 3 | pass |
| 5 | 206 | 206 | 7 | 79 | 36 | 13829 | 22.9 | 4 | pass |
| 6 | 303 | 308 | 7 | 74 | 51 | 21390 | 34.1 | 4 | pass |
| 7 | 264 | 310 | 7 | 99 | 58 | 22875 | 47.4 | 4 | pass |

Average population by year: 12.8 (year 1), 53.0 (10), 78.4 (15), 104.1 (20), 162.0 (30),
228.0 (40), 273.5 (50). It is still rising at year 50.

## Bugs found

1. **M5 fails: food grows without bound in seed 3.** The judge flags a resource whose final value
   is well above its mid-run value and still peaking in the last year. Seed 3 is the seed doc 32
   saw fail at 12 x 40, so this is not new to the 50-year horizon. End-of-run food stores are
   14k-47k in every seed, which suggests the cap on food storage, or the town's appetite, does
   not keep up with towns of 300. Not fixed here (this step owns this doc). Queued as a finding.
2. **M6 fails: no town dies out in 8 seeds.** Rationing (doc 32) stopped the famine spiral that
   used to kill towns. Seed 4 halves (249 → 113) but holds. Doc 32 already left "should a
   crashed town ever die out?" open for this step. 42 seeds were not run, so a full run could
   still find one, but 0 of 8 against 2 of 11 before is a real shift. Queued as a finding.
3. **Starvation next to full granaries.** Seed 4 has the most starvation deaths (196) and the
   largest food store at the end (47324). Starvation is still the top cause of death (549, ahead
   of disease 474). Either food is not reaching people (distribution or hauling to a town of
   250+), or the store holds food types the ration does not count. Worth a trace of seed 4's
   worst years. Queued as a finding.
4. **106 art stand-ins remain** (M7). They are derived from real PixelLab art, so nothing on screen
   is a coloured placeholder, but they are not final generations. Blocked on a human for PixelLab
   credits ([art-budget.md](art-budget.md), "Remaining art").
5. **A brief-scale run now takes about 12.5 hours on 4 cores** (about 1 hour per 50-year seed,
   twice the first attempt's cost, because towns are 3-4 times larger). Within a 2-hour run
   limit only 8 seeds finish. The checkpoint lives in the worktree's `out/`, so it is lost when
   the worktree is removed (the first attempt's 11 seeds were). It does not record which sim
   produced each line either, so resuming an old checkpoint after a sim change would quietly mix
   two sims in one report. Queued as a finding (stamp lines with a hash of `src/sim` and
   `data/`).

Fixed since the first version of this doc: M3 (3 of 11 → 8 of 8, [30](30-m3-growth.md)) and the
M4 life-expectancy outlier (seed 4, 9.9 y → 42.5 y, [32](32-m4-birth-spacing.md)).

## The runs

```
npx vitest run tests/determinism.test.ts                                     # out/final-m0-determinism.txt
npm run balance -- --m1 --seeds 50 --years 20 --svg out/final-m1-cycles.svg  # out/final-m1-50x20.txt (before a03e376)
npm run balance -- --seeds 50 --years 50 --jobs 4 --checkpoint out/final-50x50.jsonl   # resumable; log out/final-50x50.log
npm run balance -- --seeds 50 --years 50 --checkpoint out/final-50x50.jsonl --report-only  # out/final-50x50-partial.txt
npm run audit-provenance                                                     # out/final-provenance.txt
```
