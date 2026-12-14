# M3 population check, 2026-12-15: growth still reaches 40 within 15 years

Follows [30-m3-growth.md](30-m3-growth.md) (the last M3 evidence, before the famine
spiral, collapse, mood and council build-order changes in docs 28, 29, 32 and 34) and
[34-council-survival-order.md](34-council-survival-order.md). The BRIEF's criterion: "in
≥60% of 50 seeds the town reaches 40+ people within 15 years, and every council decision
has a logged reason". The judge is unchanged (`reached40Within` in
`src/sim/balance-report.ts`: `yearReached40 <= 15`).

The question came from the gate frames: seed 42 at Y2 M5 shows 13 people, 18 buildings
and 356 animals. Is 13 people at month 17 on track for 40 by year 15, or did the later
changes stall growth?

## Results

| Criterion | Verdict | Evidence |
| --- | --- | --- |
| M3: >= 60 % of seeds reach 40+ people within 15 years | **PASS: 12 of 12 seeds** (100.0 %, needs >= 60 %); below brief scale (12 of 50 seeds) | `out/m3-population-check.txt`: "M3 growth: PASS 100.0% of 12 seeds reached 40+ within 15 years (need >= 60.0%)". Every seed reached 40 in year 8, 9 or 10; median year 9 |
| M3: every council decision has a logged reason | **PASS** (1827 of 1827) | `out/m3-population-check.txt`: "M3 reasons: PASS 1827/1827 decisions logged with a reason (1827 chronicle entries)" |
| M2: 8 settlers survive the first winter in >= 70 % of seeds | **PASS: 12 of 12 seeds** (100.0 %) | `out/m3-population-check.txt`: "M2 first winter: PASS 100.0% of 12 seeds survived"; "M2 strict: 10/12 seeds lost nobody in year one; mean year-one deaths 0.33" |
| Seed 42 at Y2 M5 is in line with the balance seeds | **PASS**: 13 people, against 11 to 14 (11 of 12 seeds at 13 or 14) | App: [m3-population-seed42-y2m5.png](m3-population-seed42-y2m5.png), HUD "Year 2 M5 day 11 · 13 people · 18 buildings". Balance: `monthlyPopulation[16]` (start of month 17 = Y2 M5) in `out/balance_seed12_years15.json` |

Run size: 12 seeds × 15 years with `--stop-when-decided` (`npm run balance -- --seeds 12
--years 15 --stop-when-decided`, 4 jobs, 576 s). Each seed stops once year one is over and
it has reached 40, so its M2 and M3 outcomes can no longer change (`m2m3Decided`). A seed
that never reached 40 would have run to year 15 and counted as a failure. A 50-seed run
was not done: the step asked for 12 seeds, and the brief-scale run belongs to the 50 × 50
step. The criterion is not marginal: 12 of 12 seeds pass, with 5 to 7 years of slack each.

No code changed: the criterion holds, so there was nothing to fix.

## Per seed

From the CSV in `out/m3-population-check.txt` and `monthlyPopulation` in
`out/balance_seed12_years15.json`. "At stop" is the population when the seed stopped,
right after it reached 40, not at year 15.

| Seed | End of Y1 | Y2 M5 | End of Y5 | Year reached 40 | At stop | Houses | Farms | Council decisions | First winter |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| 0 | 10 | 14 | 24 | 9 | 41 | 15 | 6 | 158 | ok |
| 1 | 10 | 13 | 26 | 10 | 40 | 15 | 9 | 147 | ok |
| 2 | 10 | 13 | 26 | 9 | 40 | 15 | 10 | 114 | ok |
| 3 | 10 | 14 | 28 | 8 | 40 | 15 | 6 | 142 | ok |
| 4 | 10 | 13 | 28 | 8 | 40 | 15 | 11 | 119 | ok |
| 5 | 9 | 13 | 27 | 9 | 41 | 16 | 8 | 197 | ok |
| 6 | 10 | 12 | 27 | 9 | 41 | 15 | 7 | 152 | ok |
| 7 | 7 | 11 | 23 | 10 | 41 | 16 | 11 | 154 | ok |
| 8 | 10 | 13 | 26 | 9 | 41 | 16 | 7 | 127 | ok |
| 9 | 10 | 13 | 25 | 9 | 40 | 15 | 8 | 176 | ok |
| 10 | 10 | 13 | 27 | 10 | 40 | 15 | 8 | 162 | ok |
| 11 | 10 | 13 | 26 | 9 | 40 | 15 | 9 | 179 | ok |
| 42 (app) | | 13 | | | | | | | |

## What the balance report prints

```
Hollowmere balance — 12 seed(s) x 15 year(s), 4 job(s), 576 s, --stop-when-decided
M2 first winter: PASS 100.0% of 12 seeds survived (need >= 70.0%)
M3 growth: PASS 100.0% of 12 seeds reached 40+ within 15 years (need >= 60.0%)
M3 reasons: PASS 1827/1827 decisions logged with a reason (1827 chronicle entries)
M2 strict: 10/12 seeds lost nobody in year one; mean year-one deaths 0.33
alive at end of run: 100.0% (12/12); median year reaching 40: 9; 12 seed(s) stopped early once M2 and M3 were decided
causes of death (all seeds): starvation=0, cold=0, thirst=0, health=0, oldAge=0, infant=16, fire=7, disease=34, famine=0, storm=0, flood=0, wolf=3, blight=0, livestock=0, accident=3, other=0
average population by year (seeds still running): 1:10.1 2:15.1 3:17.8 4:22.8 5:26.1 6:29.0 7:32.6 8:35.0 9:37.5 10:39.0
```

The M4, M5 and M6 lines in the same output are not verdicts here: every seed stopped at
year 8 to 10, before the horizons those milestones are judged at (40, 30 and 50 years).

## In the running game

`npm run screenshot -- --day 490 --seed 42 --hour 12 --panel statistics`
→ [m3-population-seed42-y2m5.png](m3-population-seed42-y2m5.png). The HUD reads "Year 2
M5 day 11 · Summer · 13 people · 18 buildings · 322 animals" (the gate frame said 356
animals: a different hour, and wildlife moves). The population chart climbs from 8 at Y1
M1 to 13. The age pyramid shows the people are mostly adults aged 20 to 39, with 3 children
and teens, and the statistics panel shows 0 deaths. 13 at month 17 is what the balance
seeds show at the same date (11 to 14), and all of those reach 40 by year 10.

## Findings

1. **Growth is slower than in doc 30, but still inside the window.** The median year to
   40 went from 5 ([30](30-m3-growth.md), `out/m3-final.txt`) to 9, and the year-one
   average went from 14.5 to 10.1. Year-one deaths went from 0.17 to 0.33 on average.
   Doc 30 noted that its towns of 100+ by year 15 met the famine spiral. The changes
   since then (famine spiral, M4 birth spacing, the council building shelter first)
   moved growth to a pace that reaches 40 at year 8 to 10, with 5 to 7 years of slack.
   Not a failure, so no fix. A later change that slows growth by another 5 years
   would break M3. Rerun this check after any change to births, migrants or food.
2. **Every seed stopped with 15 or 16 houses.** At 40 people that is about 2.6 people per
   house, so housing was not the limiter.
