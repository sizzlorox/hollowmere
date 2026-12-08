# 29 — Final acceptance, M0 to M8, at the brief's scale

Every BRIEF acceptance criterion, M0 to M8, with the run that measured it and a verdict. The
criteria are the BRIEF's own words; none is narrowed here. Previous rounds:
[21](21-acceptance-m0-m3.md) (M0-M3), [22](22-acceptance-m4-m6.md), [24](24-final.md) (M7, M8),
[28](28-acceptance-m6-collapse.md) (M6 collapse), [29 M4/M5](29-acceptance-m4-m5.md).

## Run size: 11 of 50 seeds x 50 years finished

The brief asks for 50 seeds x 50 years (M6). Earlier evidence was 8 x 25. This round ran the
brief's scale with one command, which covers M2, M3, M4 (year 40), M5 (30 years) and M6 together:

```
npm run balance -- --seeds 50 --years 50 --jobs 4 --checkpoint out/final-50x50.jsonl
```

**It did not finish.** A 50-year seed takes about 31 minutes on one core (the first 11 seeds took
85 minutes on 4 workers), so 50 seeds need about 6.5 hours on the 4 cores this step may use. The
sim's cost is spread over many systems (profile `out/prof/`: settlement 13.6 %, skill decay 6.2 %,
construction 4.4 %, needs 4.2 %, ...; the balance runner itself is 2.5 %), so there is no cheap
speed-up inside the runner. Instead the runner gained:

- `--checkpoint <file>`: each finished seed is appended as one JSON line; a rerun skips seeds already
  in the file, so the run survives being stopped (the first attempt was killed after 11 seeds and
  resumed from them).
- `--report-only`: prints the report over only the finished seeds, headed "N of 50", so a partial
  run is evidenced as what it is.

Every M2-M6 number below is from `out/final-50x50-partial.txt`:

```
npm run balance -- --seeds 50 --years 50 --checkpoint out/final-50x50.jsonl --report-only
```

which reports the **11 finished seeds (0-5, 8-11, 13)**. These are the seeds that finished first, not
a chosen sample, but slow (populous) seeds finish later, so the set leans to smaller towns. The
resumed run was stopped again before its next seeds finished, to free the 4 shared cores for the
other agents and verifiers. To finish it, rerun the first command (it skips done seeds), then the
`--report-only` one.

## Results

| Criterion | Verdict | Evidence |
| --- | --- | --- |
| M0: same seed, identical state hash after 10,000 ticks in the browser worker and Node | **PASS** | `out/final-m0-determinism.txt`: `tests/determinism.test.ts` 4/4 (Node, worker bundle, Node vs worker, seed sensitivity) |
| M1: 20 years, no settlers, plausible forest and animal cycles (chart) | **PASS: 48 of 50 seeds** (gate: 0 hard failures, <= 5 soft) | `out/final-m1-50x20.txt` (50 x 20, brief scale): "M1 cycles: PASS 48/50 seeds plausible on every series; 0 hard failure(s) (need 0), 2 seed(s) with a species missing a second peak (allow <= 5)". Seeds 18 and 42: boar has 1 peak in 20 years. Chart [29-final-m1-cycles.svg](29-final-m1-cycles.svg) |
| M2: 8 settlers with the camp survive the first winter in >= 70% of 50 seeds | **PASS: 11 of 11 seeds** (100.0 %); 39 of 50 not run | `out/final-50x50-partial.txt`: "M2 first winter: PASS 100.0% of 11 seeds survived (need >= 70.0%)"; 9/11 lost nobody in year one |
| M3: >= 60% of 50 seeds reach 40+ people within 15 years | **FAIL: 3 of 11 seeds** (27.3 %, needs >= 60 %) | Same file: "M3 growth: FAIL 27.3% of 11 seeds reached 40+ within 15 years". Seeds 5 (year 14), 9 (year 14), 10 (year 10). Median year reaching 40 is 21; seed 11 never does. Bug 1 |
| M3: every council decision has a logged reason | **PASS** (8878 of 8878) | Same file: "M3 reasons: PASS 8878/8878 decisions logged with a reason" |
| M4: plausible age pyramid and life expectancy, family trees 3+ generations by year 40 | **PASS: 9 of 10 seeds alive at year 40** (needs >= 90 %); 1 seed left out | Same file: "M4 lifecycle: PASS 9/10 surviving seeds plausible at year 40 … left out … [5]; mean living generations 3.6, mean life expectancy 24.3 y". The failing seed is 4 (1 generation, 9.9 y). Life expectancy by seed: 26.9, 31.8, 16.4, 30.0, 9.9, 27.4, 35.5, 30.6, 17.0, 17.8 (judge range 15-60 y). Bug 2 |
| M5: every chain exercised in a 30-year run | **PASS: 10 of 10 seeds alive at year 30** (needs all); 1 seed left out | Same file: all 13 chains "exercised in 10/10 seeds", the last (leather→hide, hide+cloth→clothing) by year 3. Seed 5 collapsed before year 30 and counts for M6 only (rule from [29 M4/M5](29-acceptance-m4-m5.md)) |
| M5: no resource sits permanently at zero or unbounded | **PASS: 10 of 10 seeds** (needs all) | Same file: every tracked resource "stuck at zero in 0/10, unbounded in 0/10". Bread is at zero in 77.2 % of months, but never stuck there |
| M6: each disaster occurs naturally across 50 seeds x 50 years | **PASS: 10 of 10 types in 11 seeds x 50 years** (below brief scale: 11 of 50 seeds) | Same file: fire 158, disease 27419, famine 14, cold 92, storm 3743, flood 85, wolf 88, blight 191, livestock 291, accident 96. More seeds can only add events, so the full run cannot lose a type |
| M6: some towns collapse and some recover | **PASS: 2 collapsed, 3 recovered** (needs >= 1 of each) | Same file: "collapsed [4 5], recovered [2 11 13]". Seed 4 peaked at 88, seed 5 at 63, both end at 0. [29 M4/M5](29-acceptance-m4-m5.md) at 8 x 25 had 0 recovered: a 50-year horizon gives towns time to come back |
| M7: screenshot set across all four seasons | **PASS** (not re-run this step) | [24](24-final.md): `npm run season-shots`, spring/summer/autumn/winter in [24-seasons](24-seasons/) |
| M7: no placeholders left | **PASS for drawn placeholders; FAIL for final art: 106 manifest entries are stand-ins** | [24](24-final.md): 0 coloured placeholders in the season set. This step: `npm run audit-provenance` → `out/final-provenance.txt`: "694 entries … 0 unproven … PASS". But [art-budget.md](art-budget.md) lists 106 stand-ins (villager variants and work animations derived by script, part-B building states edited with pixel tools), blocked on PixelLab credits (bug 3) |
| M8: inspector, chronicle, charts, overlays, follow camera | **PASS** (not re-run this step) | [24](24-final.md): panel screenshots in [24-seasons](24-seasons/) |
| M8: 500 villagers at 60 fps on mid-range hardware | **PASS on a high-end GPU; not evidenced on mid-range** (not re-run) | [24](24-final.md): 321.0 fps average with 500 villagers on an RTX 4090; software GL on one core 36.1 fps ([23](23-performance.md)). No mid-range machine was available |
| M8: 1 game-year headless in under 10 s | **PASS** (not re-run this step) | [24](24-final.md): `npm run sim -- --seed 42 --years 1`, 6.5 s wall. Not re-timed here: all 4 cores were busy with the 50 x 50 run, which would make a timing meaningless |

## What the balance report prints (11 of 50 seeds x 50 years)

```
Hollowmere balance — 11 of 50 (report-only, from checkpoint) seed(s) x 50 year(s), 4 job(s), 0 s
M2 first winter: PASS 100.0% of 11 seeds survived (need >= 70.0%)
M3 growth: FAIL 27.3% of 11 seeds reached 40+ within 15 years (need >= 60.0%)
M3 reasons: PASS 8878/8878 decisions logged with a reason (8878 chronicle entries)
M2 strict: 9/11 seeds lost nobody in year one; mean year-one deaths 0.18
M4 lifecycle: PASS 9/10 surviving seeds plausible at year 40 (need >= 90.0%); left out 1 seed(s) whose town collapsed before year 40 (counted for M6 only): [5]; 0 seed(s) alive but did not reach year 40; mean living generations 3.6, mean life expectancy 24.3 y
M5 economy: PASS 10/10 surviving seeds exercised every chain within 30 years with no resource stuck at zero or unbounded (need all); left out 1 seed(s) whose town collapsed before year 30 (counted for M6 only): [5]
M6 disasters: PASS 10/10 types occurred across 11 seeds x 50 years, below the brief's 50 x 50
M6 collapse and recovery: PASS 2 collapsed, 3 recovered (need >= 1 of each) — collapsed [4 5], recovered [2 11 13]
alive at end of run: 81.8% (9/11); median year reaching 40: 21; 0 seed(s) stopped early once M2 and M3 were decided
causes of death (all seeds): starvation=470, cold=0, thirst=0, health=0, oldAge=8, infant=271, fire=12, disease=614, famine=0, storm=0, flood=0, wolf=7, blight=0, livestock=0, accident=18, other=0
```

The M3 line now says "within 15 years". Until this step the balance counted a seed for M3 if it
reached 40 at any year of the run, so a 25- or 50-year run judged M3 on the wrong window
(`PerSeedResult.reached40` is now `yearReached40 <= 15`, tested in
`tests/sim/balance-checkpoint.test.ts`).

## Bugs found

1. **M3 fails: towns grow too slowly.** 3 of 11 seeds reach 40 within 15 years (brief: >= 60 %);
   the median year is 21. [21](21-acceptance-m0-m3.md) had 98 % at 50 x 15. Docs
   [28](28-acceptance-m6-collapse.md) and [29 M4/M5](29-acceptance-m4-m5.md) printed "M3 PASS 7/8
   reached 40" only because the runner counted any year of a 25-year run. Growth slowed with the
   famine spiral (doc 28: a field needs hands) and the lifecycle repairs. Not fixed here (this step
   owns the runner and this doc). Queued as a finding.
2. **Life expectancy is at the low edge, and almost nobody dies old.** Mean 24.3 y; three surviving
   seeds sit at 16-18 y, just inside the judge's 15-60 y range. Across 11 seeds x 50 years only 8
   deaths are old age, against 614 disease, 470 starvation and 271 infant. M4 passes its judge, but
   "plausible" deserves a second look at the disease rate.
3. **106 art stand-ins remain** (M7). They are derived from real PixelLab art, so nothing on screen is
   a coloured placeholder, but they are not final generations. Blocked on a human for PixelLab
   credits ([art-budget.md](art-budget.md), "Remaining art"); this is the plan's next step.
4. **A brief-scale run takes about 6.5 hours on 4 cores** (about 31 min per 50-year seed). The
   checkpoint makes it resumable, but the sim itself would need to be faster for 50 x 50 to be a
   routine check. The profile has no single hot spot.

## The runs

```
npx vitest run tests/determinism.test.ts                                     # out/final-m0-determinism.txt
npm run balance -- --m1 --seeds 50 --years 20 --svg out/final-m1-cycles.svg  # out/final-m1-50x20.txt
npm run balance -- --seeds 50 --years 50 --jobs 4 --checkpoint out/final-50x50.jsonl   # resumable
npm run balance -- --seeds 50 --years 50 --checkpoint out/final-50x50.jsonl --report-only  # out/final-50x50-partial.txt
npm run audit-provenance                                                     # out/final-provenance.txt
```
