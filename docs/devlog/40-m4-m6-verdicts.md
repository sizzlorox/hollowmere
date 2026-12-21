# 40: M2-M6 verdicts on 5c80608, after the M5 store fix and the collapse fix

The previous record, [39](39-m6-balance-8x50.txt), was not one clean run. Seeds 0, 1, 2 and 7
came from a checkpoint with the older famine tuning (2 / 0.5), and only seeds 3-6 ran on the
shipped tuning. This is the first 8x50 run where every seed ran on one commit, after both
the M5 fix (f51bf9c: production stops when the store is full) and the collapse fix (15bbd39:
labour-bound harvest, `famineWorkShare` 0.35). `git diff --stat c486b9a 5c80608 -- src/sim data`
is empty, so this is also the sim that doc 39 described.

Same table shape as [22](22-acceptance-m4-m6.md) and [24](24-final.md). Each number below is
from [24-final-balance.txt](24-final-balance.txt). Its first line is the sim commit, and it is
the run's output with npm's two preamble lines dropped. `tests/docs-devlog-40.test.ts` checks
each row against that file.

## Run size: 8 seeds x 50 years, on HEAD 5c80608 (2026-12-17)

```
npm run balance -- --seeds 8 --years 15 --jobs 4 --stop-when-decided   # probe, 245 s -> out/probe-8x15.txt
npm run balance -- --seeds 8 --years 50 --jobs 4 --checkpoint D:/workspace/.v-sim-v2-balance-ckpt/113-8x50.jsonl
                                                                       # 5877 s -> docs/devlog/24-final-balance.txt
```

The probe ran first, to check M2 and M3 on HEAD before the long run. It printed "M2 first
winter: PASS 100.0% of 8 seeds survived" and "M3 growth: PASS 100.0% of 8 seeds reached 40+
within 15 years", with year-40 between 8 and 10. Those are the same years the full run printed.
The probe stops each seed at year 8-10, so it cannot judge M4 (year 40), M5 (years 1-30) or M6
(year 50). The full run started from an empty checkpoint, and all 8 seeds ran from year 0. The
brief's 50 seeds would take about 10 hours on the 4 shared cores, so that run is its own step
("Run the balance at the brief's 50 seeds x 50 years").

## Results

| Criterion | Verdict | Evidence |
| --- | --- | --- |
| M2: 8 settlers survive the first winter in >= 70% of seeds | **PASS: 8 of 8 seeds** on 5c80608 | "M2 first winter: PASS 100.0% of 8 seeds survived (need >= 70.0%)". 6 of 8 lost nobody in year one (mean year-one deaths 0.50) |
| M3: >= 60% of seeds reach 40+ people within 15 years | **PASS: 8 of 8 seeds** on 5c80608 | "M3 growth: PASS 100.0% of 8 seeds reached 40+ within 15 years (need >= 60.0%)". Year reaching 40: 8 to 10, median 9 |
| M3: every council decision has a logged reason | **PASS** (8435 of 8435) on 5c80608 | "M3 reasons: PASS 8435/8435 decisions logged with a reason" |
| M4: plausible age pyramid and life expectancy, 3+ generations by year 40 | **FAIL: 6 of 7 surviving seeds** (needs >= 90 %) on 5c80608 | "M4 lifecycle: FAIL 6/7 surviving seeds plausible at year 40 (need >= 90.0%)". Seed 5 collapsed before year 40, so it counts for M6 only. Seed 3 fails with a life expectancy of 9.1 y (the judge wants 15-60 y). It fell from 74 people after two famines (160 starvation deaths) and had 0 people over 60 at year 40. Every surviving seed has 3 or 4 living generations. Bug 1 |
| M5: every chain exercised in a 30-year run | **PASS: 13 of 13 chains in 8 of 8 seeds** on 5c80608 | Every "chain:" line reads "exercised in 8/8 seeds". The last to start are leather→hide and hide+cloth→clothing, "first in year 2-3" |
| M5: no resource sits permanently at zero or unbounded | **FAIL: 5 of 8 seeds** (needs all) on 5c80608 | "M5 economy: FAIL 5/8 surviving seeds exercised every chain within 30 years with no resource stuck at zero or unbounded (need all)". No resource is stuck at zero in any seed. The 3 failing seeds are the 3 towns that crashed (checkpoint `m5.unboundedResources`). Seed 3 has 8 unbounded resources (log, plank, charcoal, ironOre, iron, cloth, herbs, clay). Seed 5 has the same 8 plus grain. Seed 4 has flour. Food and bread, the seed 3 and 5 failures in the 24-final run of e99cd27, are now "unbounded in 0/8". Bug 2 |
| M6: each disaster occurs naturally | **PASS: 10 of 10 types in 8 seeds x 50 years** (below brief scale) on 5c80608 | "M6 disasters: PASS 10/10 types occurred across 8 seeds x 50 years". Census: fire 125, disease 7767, famine 70, cold 70, storm 2834, flood 78, wolf 68, blight 128, livestock 231, accident 67 |
| M6: towns collapse and some recover | **PASS: 1 collapsed, 2 recovered** on 5c80608 | "M6 collapse and recovery: PASS 1 collapsed, 2 recovered (need >= 1 of each)". Collapsed: seed 5 (peak 89, 0 at year 50). Recovered: seeds 3 and 4 |

## What the balance report prints (8 seeds x 50 years)

```
Hollowmere balance — 8 seed(s) x 50 year(s), 4 job(s), 5877 s
M4 lifecycle: FAIL 6/7 ... left out 1 seed(s) whose town collapsed before year 40 (counted for M6 only): [5]; ... mean living generations 3.3, mean life expectancy 32.6 y
M5 economy: FAIL 5/8 ...
  log: min 41 max 3001, at zero 0.0% of months, stuck at zero in 0/8, unbounded in 2/8
  grain: min 0 max 2934, at zero 13.5% of months, stuck at zero in 0/8, unbounded in 1/8
  flour: min 0 max 201, at zero 1.3% of months, stuck at zero in 0/8, unbounded in 1/8
alive at end of run: 87.5% (7/8); median year reaching 40: 9
causes of death (all seeds): starvation=564, ... oldAge=17, infant=120, fire=15, disease=270, ... wolf=5, ... accident=13
```

The per-seed table is in [24-final.md](24-final.md). The towns that never crashed (seeds 0, 1,
2, 6 and 7) end at 153-178 people with life expectancies of 26.4-51.6 y, and they pass M5. The
crashed towns are seed 3 (74 → 31), seed 4 (109 → 30) and seed 5 (89 → 0, collapsed). Each one
fails M5, and seed 3 fails M4.

Against doc 39: M2, M3, M4 (6/7), M5 (5/8) and M6 (1 collapsed [5], recovered [3 4]) give the
same verdicts. Seeds 0, 1, 2 and 7 now ran on the shipped tuning, so the totals moved. Council
decisions went from 8493 to 8435, mean generations from 3.1 to 3.3, and mean life expectancy
from 32.5 to 32.6 y.

## After the M4 fix: 8 seeds x 50 years on 2f9b4c8 (2026-12-18)

The results table above records 5c80608 and stays as it was. This section records the run after
the M4 fix (Bug 1). Every number is from [40-m4-balance-2f9b4c8.txt](40-m4-balance-2f9b4c8.txt):
its first line is the sim commit, and it is the run's output with npm's preamble dropped.

```
npm run balance -- --seeds 8 --years 50 --jobs 4 --checkpoint D:/workspace/.v-sim-v2-balance-ckpt/114-2f9b4c8-8x50.jsonl
                                                     # 6388 s -> docs/devlog/40-m4-balance-2f9b4c8.txt
```

**The cause.** Starvation deaths spread evenly over all ages did not cause the low life expectancy.
A false famine did. `FoodSystem` rations the store so it lasts until the harvest. On the day
before the harvest, `daysToHarvest` was 1, so the town ate the whole store. On harvest day it
was 0 and the store was empty, because food runs at the day boundary, before the harvest tick.
Two things followed in every year the town rationed. Harvest day counted as a starving day,
with a roll for a starvation death. And the store sat below the 30-day famine reserve, so
`disasters.isFamine()` cut the next harvest to `famineWorkShare` (0.35), even though nobody had
eaten below the safe half ration. One lean year became a short harvest, then a real famine,
then a crash. Seed 3 fell 79 → 43 → 18 this way.

**The fix (3625431, 2f9b4c8).** The ration now counts harvest day's meal. A harvest is weakened
only if the town actually ate below the ration safe share since the last harvest
(`starvedSinceHarvest`, which is saved; older saves read false). With the ratchet gone, toddlers
no longer need double famine frailty to protect the field hands. The weights are now 0-4: 1,
5-59: 0.5, 60+: 4. `tests/sim/famine-collapse.test.ts` has a case for a town that rationed at
70%: it was red before the fix (1006 kg against 1658 kg) and is green after.

| Criterion | Verdict | Evidence |
| --- | --- | --- |
| M2: first winter | **PASS: 8 of 8 seeds** on 2f9b4c8 | "M2 first winter: PASS 100.0% of 8 seeds survived (need >= 70.0%)" |
| M3: growth | **PASS: 8 of 8 seeds** on 2f9b4c8 | "M3 growth: PASS 100.0% of 8 seeds reached 40+ within 15 years (need >= 60.0%)" |
| M3: reasons | **PASS** (8967 of 8967) on 2f9b4c8 | "M3 reasons: PASS 8967/8967 decisions logged with a reason" |
| M4: lifecycle | **PASS: 8 of 8 surviving seeds** on 2f9b4c8 | "M4 lifecycle: PASS 8/8 surviving seeds plausible at year 40 (need >= 90.0%)". Mean living generations 3.3, mean life expectancy 40.0 y. Seed 3: 9.1 y on 5c80608, 44.6 y now. The thinnest margin is seed 5 at 16.6 y (the floor is 15 y): in a failed-harvest spell it fell from 89 to 19 (start-of-year counts, years 22-27, checkpoint `monthlyPopulation`), then regrew to 81 by year 40 |
| M5: no resource stuck or unbounded | **FAIL: 7 of 8 seeds** (needs all) on 2f9b4c8 | "M5 economy: FAIL 7/8 surviving seeds ...". The only failure is seed 5's wool ("wool: ... unbounded in 1/8"). Seed 5 is the town that crashed. Bug 2 |
| M6: each disaster occurs | **PASS: 10 of 10 types** on 2f9b4c8 | "M6 disasters: PASS 10/10 types occurred across 8 seeds x 50 years, below the brief's 50 x 50" |
| M6: collapse and recovery | **FAIL: 0 collapsed, 2 recovered** on 2f9b4c8 | "M6 collapse and recovery: FAIL 0 collapsed, 2 recovered (need >= 1 of each)". Bug 3 |

Starvation deaths across the 8 seeds fell from 564 to 247 ("causes of death (all seeds):
starvation=247"). The famine census fell from 70 to 30. All 8 towns are alive at year 50.

## Bugs found

1. **M4: a town that survives two famines before year 40 has a life expectancy below 15 y.**
   Seed 3: 9.1 y. With 8 seeds, M4's 90 % gate needs every surviving seed to pass. Starvation
   deaths are spread evenly over all ages, so a crash empties the adult cohort.
   Queued: agent:375bef10 (same cause as manual:fac708ab).
   **Fixed on 2f9b4c8** (see "After the M4 fix"). The root cause was the false famine ratchet,
   not the even spread of deaths.
2. **M5: every crashed town fails "unbounded", and every town that never crashed passes.**
   `judgeM5` measures stock per person. A store that stays full while its town shrinks from 74
   to 31 more than doubles per person, so the judge calls it unbounded growth. The M5 store
   fix (f51bf9c) did fix what it set out to fix: food and bread are no longer unbounded
   anywhere. The open question is whether a crashing town should still fill its stores, or
   whether the judge should ignore per-person growth while the population falls. That is for
   the fix to decide. The judge was not loosened here. Queued: agent:3c23a9f0.
   On 2f9b4c8 only one seed fails: seed 5, the one town that crashed, with wool unbounded.
3. **M6: on 2f9b4c8 no town collapses in 8 seeds x 50 years.** On 5c80608 the only collapse
   was seed 5 (89 → 0). It was driven in part by the false famine ratchet that the M4 fix
   removed. Seed 5 now crashes to 19 and recovers. Collapse has to come from a real spell of
   failed harvests, not from a rationing artefact. Whether 1 in 50 seeds still collapses is for
   the brief-scale run to show. Queued: manual:6ce07c83.

This step changed no sim code, data or judges. It replaced the report behind 24-final.md with
this run and restamped 24-final.md's M2-M6 rows.
