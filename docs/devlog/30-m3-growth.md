# 30 — M3 growth: migrants are people

Follows [29-acceptance-final.md](29-acceptance-final.md), whose bug 1 left M3 at
**FAIL: 3 of 11 seeds** (27.3 %, median year to 40 was 21). The BRIEF's criterion: "in
≥60% of 50 seeds the town reaches 40+ people within 15 years". The judge is unchanged
(`reached40Within` in `src/sim/balance-report.ts`: `yearReached40 <= 15`).

## Results

| Criterion | Verdict | Evidence |
| --- | --- | --- |
| M3: >= 60 % of seeds reach 40+ people within 15 years | **PASS: 12 of 12 seeds** (100.0 %, needs >= 60 %); below brief scale (12 of 50 seeds) | `out/m3-final.txt`: "M3 growth: PASS 100.0% of 12 seeds reached 40+ within 15 years (need >= 60.0%)". Every seed reached 40 in year 4, 5 or 6; median year 5 |
| M3 before this change (same run size) | **FAIL: 3 of 12 seeds** (25.0 %) | `out/m3-base.txt`: "M3 growth: FAIL 25.0% of 12 seeds reached 40+ within 15 years". Seeds 5 (year 14), 9 (year 14), 10 (year 10) |
| M3: every council decision has a logged reason | **PASS** (4283 of 4283) | `out/m3-final.txt`: "M3 reasons: PASS 4283/4283 decisions logged with a reason" |
| M2: 8 settlers survive the first winter in >= 70 % of seeds | **PASS: 12 of 12 seeds** (100.0 %), unchanged | `out/m3-final.txt`: "M2 first winter: PASS 100.0% of 12 seeds survived"; "M2 strict: 10/12 seeds lost nobody in year one; mean year-one deaths 0.17", the same as `out/m3-base.txt` |

Run size: 12 seeds × 15 years, the size the step asked for (`npm run balance -- --seeds 12
--years 15 --jobs 4`). A full 50 × 15 run was not done: with bigger towns the 12-seed run
took 25 minutes on the 4 shared cores (the baseline took 7.5), so 50 seeds would take
well over an hour. That run belongs to the plan's 50 × 50 step.

## The limiter: admitted migrants never arrived

`npm run balance` showed slow towns, and a per-year trace of seed 11 (the seed that never
reached 40 in doc 29) showed why. The town admitted **4 migrant groups (8 newcomers) every
year**, and its population barely moved: 12 people in year 1, 24 in year 10. Its adults
fell from 8 to 5 while children piled up. `EconomySystem.admitMigrants` only added 10 grain
per newcomer to the stock and logged "admitted". No villager was ever created. The
chronicle said people came, but the town never got them.

So growth was births alone: four founding couples, about one child per couple a year, and
no new adults until the first children turn 16 in year 16. That cannot reach 40 by year 15
in most seeds. Births, housing, food and council build order were not the limiter: the
council built houses as occupancy rose, and food stayed in the thousands of kg.

## The change

1. **An admitted group becomes villagers** (`Settlement.admitSettlers`). Each newcomer, one
   man and one woman per group, aged like the founders (18-40), gets a genealogy record
   (`Genealogy.recordMigrant`: no parents, `bornTick` = arrival, like a founder whose
   `bornTick` 0 is the founding) and a villager entity built like a founder's (Position at
   the camp, Needs, Clothing, Knowledge, Hauling, Mind, Movement). They eat, work, marry,
   have children and die like everyone else. A save restores them, since
   `rebuildWorldFromGenealogy` already treats a parentless record as a founder.
2. **The intake rule is a small pure function with its knobs in data**
   (`src/sim/migrant-intake.ts`, `data/sim.json` `migrant`). A group of `groupSize` 2 needs
   a free bed for each newcomer and a food stock that feeds **the whole town, newcomers
   included, for `foodReserveDays` 180**. The old rule asked for one month of food for the
   two newcomers (6 kg), which any town has. At most `groupsPerYear` 1 group a year. With
   real people, the old cap of 4 groups a year grew seed 11 to 124 people by year 7, and a
   cap of 2 still grew seed 3 to 134 by year 11 (births drive it, not migrants, once there
   are more couples). So the cap is now 1 (traces in `out/diag/`).
   Every refusal still logs its reason.
3. **The life table counts a migrant from the age they arrived** (`lifeTableE0`). Before
   that it would have counted them as at risk from birth, which inflates M4 life expectancy.
4. The inspector's life history says "Arrived as a migrant" for them, not "Arrived with the
   founders".

## What the balance report prints (12 × 15)

```
Hollowmere balance — 12 seed(s) x 15 year(s), 4 job(s), 1519 s
M2 first winter: PASS 100.0% of 12 seeds survived (need >= 70.0%)
M3 growth: PASS 100.0% of 12 seeds reached 40+ within 15 years (need >= 60.0%)
M3 reasons: PASS 4283/4283 decisions logged with a reason (4283 chronicle entries)
M2 strict: 10/12 seeds lost nobody in year one; mean year-one deaths 0.17
M6 collapse and recovery: FAIL 0 collapsed, 2 recovered (need >= 1 of each) — collapsed [], recovered [5 11]
alive at end of run: 100.0% (12/12); median year reaching 40: 5
causes of death (all seeds): starvation=199, infant=143, fire=4, disease=80, wolf=5, accident=6
average population by year (seeds still running): 1:14.5 2:21.4 3:27.7 4:35.3 5:42.5 6:47.3 7:51.8 8:58.4 9:66.1 10:72.8 11:70.0 12:78.3 13:85.6 14:94.6 15:102.8
```

Per seed (peak, end of year 15, year reaching 40): 0: 112, 112, 6 · 1: 123, 123, 4 ·
2: 110, 110, 5 · 3: 120, 120, 5 · 4: 134, 134, 4 · 5: 65, 65, 5 (recovered) ·
6: 92, 53, 4 · 7: 105, 105, 4 · 8: 122, 122, 5 · 9: 120, 120, 5 · 10: 128, 128, 4 ·
11: 79, 65, 5 (recovered).

The baseline (`out/m3-base.txt`, the same command before the change): peaks 20 to 47,
median year to 40 of 14, starvation 18, infant 53, disease 81.

At 15 years the M4 and M5 lines judge the wrong horizon (M4 is judged at year 40, M5 at
30), so they are not verdicts here. M6 collapse needs 50 years. All are in the output
file for the next steps.

## In the running game

`npm run screenshot -- --day 400 --seed 42 --panel statistics` →
[30-seed42-day400-stats.png](30-seed42-day400-stats.png): population 18 in year 1, and
the age pyramid shows 12 adults aged 20-49 against the 8 founders. The extra adults are
the migrants, living in the town. `tests/ui/inspector.test.ts` selects a migrant in the
live worker world: it has an agent (goal, plan, needs), and its life history starts
"Arrived as a migrant" on its arrival tick.

## Bugs and findings

1. **Fixed: admitted migrants never became villagers** (above). This was the M3 limiter.
2. **Growth is now fast, and towns are big by year 15** (mean 102.8). That is in line with
   earlier rounds ([21](21-acceptance-m0-m3.md): median year to 40 was 3; [28](28-acceptance-m6-collapse.md):
   seed 5 peaked at 144), but it makes runs slower: 12 × 15 took 25 minutes against 7.5.
   The brief-scale 50 × 50 run will take longer than doc 29's estimate.
3. **Starvation rose from 18 to 199 deaths** across the 12 seeds. Seeds 6 (92 → 53) and 11
   (79 → 65) had famines and recovered. Bigger towns now meet the doc 28 famine spiral
   within 15 years. M2 is unaffected (no famine in year one).
4. **M5's "unbounded" check flags more seeds at the 15-year window**: food in 3 of 12,
   cheese in 4, leather and herbs in 1 each (5 of 12 seeds pass at 15 years; the baseline
   had 10 of 12). M5 is judged at 30 years. Queued as a finding for the 30- and 50-year runs.

## The runs

```
npm run balance -- --seeds 12 --years 15 --jobs 4 --checkpoint out/m3-base.jsonl   # before: out/m3-base.txt
npm run balance -- --seeds 12 --years 15 --jobs 4 --checkpoint out/m3-final.jsonl  # after:  out/m3-final.txt
npx vitest run tests/sim/migrants.test.ts tests/sim/migrant-intake.test.ts tests/sim/balance-report-m4-m6.test.ts tests/ui/inspector.test.ts
```
