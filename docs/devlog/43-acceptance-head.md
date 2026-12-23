# 43: M0-M8 acceptance, with M2-M6 at 50 seeds x 50 years on 730d099

One verdict row per acceptance criterion in BRIEF.md. This replaces the verdicts in
[41](41-balance-50x50.md), which ran on f94b06d. The M2-M6 numbers come from
[43-balance-50x50-head.txt](43-balance-50x50-head.txt), and
`tests/docs-devlog-41-balance.test.ts` checks the rows against it.

**In short: M6 fails, because no town ever dies out. M8's frame rate has never been measured on a
real mid-range machine. The rest pass, but two passes are weak:** M4 sits exactly on its 90 %
floor, and M5 passes only under a judge that was changed after doc 41 (gaps 3 and 4).

**The M1-M6 verdicts are for 730d099, not for the newest sim.** The run took 16 hours, and sim
changes landed on the feature branch meanwhile (gap 5). M0, M7 and the M8 headless year were
checked again after merging that branch (at b871589), and still pass.

## Runs

| Run | Command | Output |
| --- | --- | --- |
| M2-M6, 2026-12-22, 58413 s (about 16 hours) | `npm run balance -- --seeds 50 --years 50 --jobs 4 --checkpoint D:/workspace/.v-sim-v2-balance-ckpt/116-730d099-50x50.jsonl` | [43-balance-50x50-head.txt](43-balance-50x50-head.txt): sim commit, then stderr, then the report |
| M1, 2026-12-22 | `npx tsx src/sim/balance.ts --m1 --seeds 50 --years 20` | [43-m1-50x20-head.txt](43-m1-50x20-head.txt) |
| M8 headless year, 2026-12-22, 3 runs | `npm run sim -- --seed 42 --years 1` | [43-headless-year-head.txt](43-headless-year-head.txt) |

All three ran in a worktree checked out at 730d099. The balance started from an empty checkpoint,
and every seed ran all 50 years.

## Results

| Criterion | Verdict | Evidence |
| --- | --- | --- |
| M0: same seed gives identical state hashes after 10,000 ticks in the browser worker and Node | **PASS** (4 of 4 checks) | [tests/determinism.test.ts](../../tests/determinism.test.ts), run 2026-12-22 on b871589: Node, the worker bundle, Node against the worker bundle, and seed sensitivity. The test loads the bundle in Node, not in a browser |
| M1: 20 years with no settlers shows plausible forest and animal cycles | **PASS: 49 of 50 seeds** (allows 5 soft misses) | [43-m1-50x20-head.txt](43-m1-50x20-head.txt): "M1 cycles: PASS 49/50 seeds plausible on every series; 0 hard failure(s)". The miss is seed 41, where boar has 1 population peak and needs 2. Chart from an earlier run: [24-final-m1-cycles.svg](24-final-m1-cycles.svg) |
| M2: 8 settlers survive the first winter in >= 70% of seeds | **PASS: 50 of 50 seeds** | "M2 first winter: PASS 100.0% of 50 seeds survived (need >= 70.0%)". "M2 strict: 44/50 seeds lost nobody in year one" |
| M3: >= 60% of seeds reach 40+ people within 15 years | **PASS: 50 of 50 seeds** | "M3 growth: PASS 100.0% of 50 seeds reached 40+ within 15 years (need >= 60.0%)". They get there in year 8 to 11, median 9 |
| M3: every council decision has a logged reason | **PASS** (89841 of 89841) | "M3 reasons: PASS 89841/89841 decisions logged with a reason" |
| M4: plausible age pyramid and life expectancy, 3+ generations by year 40 | **PASS: 45 of 50 seeds**, exactly the 90 % floor | "M4 lifecycle: PASS 45/50 surviving seeds plausible at year 40 (need >= 90.0%)". "mean living generations 3.4, mean life expectancy 41.0 y". Seeds 5, 29, 30, 32 and 37 fail. Gap 3 |
| M5: every chain exercised in a 30-year run | **PASS: 13 of 13 chains in 50 of 50 seeds** | Every chain line reads "exercised in 50/50 seeds". The last to start are leather→hide and hide+cloth→clothing, "first in year 2-4" |
| M5: no resource sits permanently at zero or unbounded | **PASS: 50 of 50 seeds**, under the judge changed since doc 41 | "M5 economy: PASS 50/50 surviving seeds exercised every chain within 30 years with no resource stuck at zero or unbounded (need all)". Doc 41's judge gives 45 of 50 on this same run. Gap 4 |
| M6: each disaster occurs naturally | **PASS: 10 of 10 types** | "M6 disasters: PASS 10/10 types occurred across 50 seeds x 50 years". Rarest: "famine=146" |
| M6: towns collapse and some recover | **FAIL: 0 collapsed, 10 recovered** | "M6 collapse and recovery: FAIL 0 collapsed, 10 recovered (need >= 1 of each)". Recovered: "recovered [0 4 5 15 29 30 34 37 43 45]". Gap 1 |
| M7: screenshot set across all four seasons, no placeholders left | **PASS** (0 placeholders and 0 stand-ins in 10 of 10 frames) | `npm run season-shots`, re-run 2026-12-22 on b871589: same table as [season-shots.md](season-shots.md). `node scripts/validate-manifest.js`, at the time: 693 assets, 0 stand-ins. The committed frames in [33-seasons.md](33-seasons.md) are from 2026-12-17 and still show older art |
| M8: 500 villagers at 60 fps on mid-range hardware | **NOT RUN on mid-range hardware**; passes on a throttled proxy | [41-p1-entity-state.md](41-p1-entity-state.md), 2026-12-17, not repeated for this doc: with the CPU throttled 4x on hardware GL, the slowest 1% of frames ran at 62.9-69.9 fps in 6 of 6 runs. On software GL they were below 60. Gap 2 |
| M8: 1 game-year headless in under 10 s | **PASS** (7.0-8.2 s) | [43-headless-year-head.txt](43-headless-year-head.txt): 8155, 7703 and 7355 ms on 730d099, including start-up. Again on b871589: 7551, 7362 and 7011 ms |

## Gaps

1. **M6: no town collapses in 50 seeds x 50 years.** Towns crash hard, then regrow from a handful
   of people: seed 15 fell from 73 to 3, seed 45 from 47 to 3, seed 37 from 81 to 4.
   [43-m6-collapse-subset.md](43-m6-collapse-subset.md) did record 3 collapses, on 2930ab8. That
   was before 36df353 let a famished town eat from its granary, and those towns had died with
   grain still in store. Queued: agent:4a37aafc.
2. **M8: 60 fps on real mid-range hardware is unmeasured.** The proxy slows only the main thread,
   not the GPU or the sim worker. This needs a person with such a machine.
3. **M4: the pass has no margin.** One more failing seed fails the milestone. Doc 41 had 47 of 50.
   Seeds 5, 29, 30 and 37 are crashed towns with a life expectancy of 8.6, 14.4, 14.4 and 13.4 years
   (the floor is 15), and seed 5 also has only 2 living generations. Seed 32 is over the 60-year
   ceiling at 61.6. Queued: agent:9cfe7b5e.
4. **M5: the pass depends on a judge change.** Since doc 41, "unbounded" requires a stock to climb
   both in total and per head ([m5-unbounded-judge.md](m5-unbounded-judge.md)). I re-judged this
   run with the f94b06d judge, and it flags 5 seeds: 5, 15, 34 and 37 (log, plank, charcoal and
   others) and 45 (food). A person should confirm that the new
   definition is what the brief means. Queued: agent:fdfd91a6.
5. **The sim has moved on since 730d099.** The feature branch now gives every field a farmer from
   spring to harvest (13a7195), which changes who works where. With M4 on its floor, that verdict
   in particular could flip. The planned reduced re-run on the newer HEAD should check it.

## What changed since doc 41

| | f94b06d (doc 41) | 730d099 (this run) |
| --- | --- | --- |
| M4 seeds passing | 47 of 50 | 45 of 50 |
| M5 seeds passing, judge of the day | 46 of 50 | 50 of 50 |
| M5 seeds passing, f94b06d judge | 46 of 50 | 45 of 50 |
| M6 collapsed / recovered | 0 / 9 | 0 / 10 |
| Starvation deaths | 1017 | 1348 |
| Disease deaths | 2033 | 1900 |

All 50 towns are alive at year 50, with 50 to 194 people. Of the 1348 starvation deaths, 951 are
in the 10 crash-and-recover towns. The smallest town is seed 4: it recovered from one crash, then
fell again from 126 to 12 in year 43, and ends at 50.

The crash depths, the per-seed M4 reasons and the f94b06d-judge result are not printed in the
report. I computed them from the run's checkpoint (`116-730d099-50x50.jsonl`, 10 MB, not committed)
using `judgeM4` and `judgeM5`. This step changed no sim code, data or judges.
