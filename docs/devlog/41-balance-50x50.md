# 41: M2-M6 at the brief's scale, 50 seeds x 50 years on f94b06d

**Superseded** by [43-acceptance-head.md](43-acceptance-head.md), the same run on 730d099. The
verdicts below are a dated record of f94b06d.

Every balance record so far ran 8 seeds ([39](39-m6-balance-8x50.txt), [40](40-m4-m6-verdicts.md)).
The brief judges M2-M6 over 50 seeds x 50 years, and so does M6's own scale constant in
`balance-report.ts`. This is that run. Every number below comes from
[41-balance-50x50.txt](41-balance-50x50.txt). Its first line is the sim commit, then the run's
stderr (checkpoint and per-seed lines), then its stdout with npm's preamble dropped.
`tests/docs-devlog-41-balance.test.ts` checks every row against that file.

## Run: 50 seeds x 50 years, sim f94b06d (2026-12-18 to 2026-12-21)

```
npm run balance -- --seeds 50 --years 50 --jobs 4 --checkpoint D:/workspace/.v-sim-v2-balance-ckpt/115-f94b06d-50x50.jsonl
```

The run was resumed from its checkpoint. Seeds 0-44 ran on f94b06d (2026-12-18) and were
appended to the checkpoint one finished seed per line. Seeds 45-49 ran on bfa9dd3 (2026-12-20/21).
That last run took 5786 s, which is the time the report's header prints: it counts only the seeds
the final invocation ran. bfa9dd3 only adds this doc's test, and
`git diff --stat f94b06d bfa9dd3 -- src data` is empty, so all 50 seeds ran on the same sim.
Seeds 0-44 took about 9 hours across the earlier sessions.

The header reads "Hollowmere balance — 50 seed(s) x 50 year(s)", with no `--report-only` and no
`--stop-when-decided`. Every per-seed row has `yearsRun` 50.

## Results

| Criterion | Verdict | Evidence |
| --- | --- | --- |
| M2: 8 settlers survive the first winter in >= 70% of seeds | **PASS: 50 of 50 seeds** on f94b06d | "M2 first winter: PASS 100.0% of 50 seeds survived (need >= 70.0%)". 44 of 50 lost nobody in year one ("M2 strict: 44/50 seeds lost nobody in year one; mean year-one deaths 0.18") |
| M3: >= 60% of seeds reach 40+ people within 15 years | **PASS: 50 of 50 seeds** on f94b06d | "M3 growth: PASS 100.0% of 50 seeds reached 40+ within 15 years (need >= 60.0%)". Year reaching 40: 8 to 11, median 9 |
| M3: every council decision has a logged reason | **PASS** (100608 of 100608) on f94b06d | "M3 reasons: PASS 100608/100608 decisions logged with a reason" |
| M4: plausible age pyramid and life expectancy, 3+ generations by year 40 | **PASS: 47 of 50 surviving seeds** (needs >= 90 %) on f94b06d | "M4 lifecycle: PASS 47/50 surviving seeds plausible at year 40 (need >= 90.0%)". Mean living generations 3.3, mean life expectancy 40.9 y. The 3 seeds that fail `judgeM4`: seed 30 (life expectancy 14.7 y) and seed 37 (13.7 y), both crashed and recovered, and seed 3 (under-15s only 14.4 % of the living) |
| M5: every chain exercised in a 30-year run | **PASS: 13 of 13 chains in 50 of 50 seeds** on f94b06d | Every "chain:" line reads "exercised in 50/50 seeds". The last to start are leather→hide and hide+cloth→clothing, "first in year 2-7" |
| M5: no resource sits permanently at zero or unbounded | **FAIL: 46 of 50 seeds** (needs all) on f94b06d | "M5 economy: FAIL 46/50 surviving seeds exercised every chain within 30 years with no resource stuck at zero or unbounded (need all)". No resource is stuck at zero in any seed. The 4 failures are each one resource judged unbounded: seed 15 flour, seed 43 grain, seed 45 food (all 3 crashed and recovered) and seed 23 cheese (never crashed). Bug 1 |
| M6: each disaster occurs naturally | **PASS: 10 of 10 types at the brief's 50 x 50** on f94b06d | "M6 disasters: PASS 10/10 types occurred across 50 seeds x 50 years". Census: fire 749, disease 53038, famine 146, cold 478, storm 17794, flood 416, wolf 471, blight 1013, livestock 1369, accident 419 |
| M6: towns collapse and some recover | **FAIL: 0 collapsed, 9 recovered** on f94b06d | "M6 collapse and recovery: FAIL 0 collapsed, 9 recovered (need >= 1 of each)". Recovered: seeds 5, 15, 27, 29, 30, 36, 37, 43, 45. Bug 2 |

## What the run shows

All 50 towns are alive at year 50 ("alive at end of run: 100.0% (50/50)"), at 87-190 people.
The smallest is seed 31, which shrank from a peak of 146 to 87 without falling below half its
peak, so it does not count as a crash. The average town is 42 people at year 10, 101 at year 30
and 155 at year 50. Starvation is the second cause of death after disease ("causes of death (all
seeds): starvation=1017, ... disease=2033"). 713 of those 1017 deaths are in the 9
crash-and-recover towns, and 122 more are in seed 31.

The 9 recoveries are deep crashes, as a running-peak scan of each seed's `monthlyPopulation`
shows. Seed 45 fell from 47 to 2 in year 14 and regrew to 128. Seed 37 fell 93 → 14 (end 105),
seed 43 89 → 16 (end 103) and seed 30 113 → 19 (end 109). Two people are enough to restart a
town, so at this scale no seed dies out.

Against the 8x50 run on 2f9b4c8 (doc 40) the verdicts are the same: M2, M3, M4 and M6 disasters
pass, M5 and M6 collapse fail. With 50 seeds the M4 gate leaves room for failures: 3 seeds fail
and it still passes.

## Bugs found

1. **M5: 4 of 50 seeds have one resource judged unbounded.** Three are crash-and-recover towns:
   `resourceStats` measures stock per person, so a store that holds while the town shrinks
   (seed 43: grain 610 kg for 18 people after a crash from 89) reads as unbounded growth. That
   is the open agent:3c23a9f0. Seed 23 never crashed. Its cheese was empty in years 18-20, then
   refilled to a flat 25-31 kg. The empty spell drags the middle-third mean down, so a flat store
   scores as more than doubling. The judge was not loosened here.
   Queued: agent:72997640 (seed 23), agent:3c23a9f0 (crashed seeds).
2. **M6: no town collapses in 50 seeds x 50 years.** This is the brief-scale answer to doc 40's
   question: still 0 collapses, not 1 in 50. Even a town of 2 regrows (seed 45). For a town to
   collapse, a real spell of failed harvests has to be able to finish a small town.
   Queued: agent:c6ad209e (follows manual:6ce07c83).

This step changed no sim code, data or judges. It records the brief-scale run.

**The record is for f94b06d, not today's master.** While this run finished, master landed
762b296 ("Show crops growing in the bare town fields"). It changes `src/sim/economy.ts` and
`src/sim/settlement.ts`: fields are now sown only in `SOWING_MONTH` and lie bare until then. That
moves the harvest calendar, so these verdicts may not hold on master. Re-running 50 x 50 takes
about 11 hours on the 4 shared cores. Queued: agent:eb70bd6d. It waits for the M5 and M6 fixes, so one run judges all of them.
