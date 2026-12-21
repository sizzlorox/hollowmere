# 27 — M6 acceptance: famine happens, towns crash and recover

> **Superseded.** This is a dated record of an 8 x 25 run on an older sim. The current M6
> verdicts (10 of 10 disaster types; 0 collapsed, 2 recovered at 8 x 50) are in
> [24-final.md](24-final.md), the one final table.

Follows [25-acceptance-m5.md](25-acceptance-m5.md) and
[22-acceptance-m4-m6.md](22-acceptance-m4-m6.md). Doc 22 left M6 at **9 of 10**:
famine never fired, because food never fell below 1314 kg against a fixed 400 kg
line, and no town collapsed or recovered at 6 × 10. The judges are unchanged
(`m6Lines`, `collapseAndRecovery`, `judgeM4` in `src/sim/balance-report.ts`).
Collapse means the population reached 0. Recovery means the town fell to half its
running peak (peak >= 10), then climbed back to 75% of that peak, alive at the end.

## Results

| Criterion | Verdict | Evidence |
| --- | --- | --- |
| M6: every disaster occurs naturally (50 × 50) | **PASS at 8 × 25** (below brief scale) | `out/m6-8x25.txt`: fire 89, disease 10077, **famine 13**, cold 41, storm 1404, flood 40, wolf 50, blight 81, livestock 107, accident 28. 10/10 types |
| M6: some towns recover | **PASS: 2 of 8 seeds** | Same run: recovered [0 1]. Three more crashed hard and are still alive at year 25 but below 75% of their peak: seed 3 (peak 106, end 14), seed 4 (53 → 26), seed 5 (144 → 28) |
| M6: some towns collapse | **FAIL: 0 of 8 seeds** | Same run: collapsed []. Every crash left survivors. The M6 line prints FAIL (needs >= 1 of each) |
| M2/M3 regression | **no regression** | Same run: M2 PASS (8/8 survived the first winter, 6/8 lost nobody in year one), M3 PASS (8/8 reached 40, 4125/4125 decisions with a reason) |
| M4 regression (life expectancy) | **FAIL: 5 of 8 seeds** (needs >= 90%) | Same run: the three famine crashes have life expectancy at birth of 6.7 y (seed 3), 11.0 y (seed 4) and 8.1 y (seed 5), against a 15–60 y range. Every seed has 3 living generations. Doc 25 passed 6/6 at 6 × 30 with no famine |
| M5 regression | **PASS on 7 of 8 seeds** (needs all) | Same run: seed 6 has cheese "unbounded". All 13 chains ran in 8/8 seeds |

## What the balance report prints (8 × 25)

```
M6 disasters: PASS 10/10 types occurred across 8 seeds x 25 years, below the brief's 50 x 50
M6 collapse and recovery: FAIL 0 collapsed, 2 recovered (need >= 1 of each) — collapsed [], recovered [0 1]
causes of death (all seeds): starvation=360, ... infant=141, fire=8, disease=194, wolf=3, accident=6
seed 3 done: peak 106, end 14, year40 19, winter ok
seed 4 done: peak 53, end 26, year40 3, winter ok
seed 5 done: peak 144, end 28, year40 3, winter ok
```

Starvation went from 14 deaths at 6 × 20 (before the hazard change) to 360 at
8 × 25. A per-year trace of seed 4 (`out/trace4.txt`, scratch `out/trace.ts`)
shows the shape: 50 people with 689 kg in store go into two failed harvests
(yields 0.33 and 0.45) and are 13 a year later, with 13 farms and 5.8 t in store
after that. Seed 0 (`out/trace0.txt`) crashed at year 7 with no failed harvest:
the town outgrew its fields. It then sat at 19–24 people for ten years while its
store climbed from 3 t to 13 t, so its slow recovery is not about food (queued as
a finding).

## Bugs found and fixed

1. **The famine line did not grow with the town.** A fixed 400 kg was weeks of
   eating for a hamlet and two days for a town of 200. `famineThresholdKg` is now
   `population × foodPerPersonPerDay × famine.reserveDays` (30 days).
2. **Harvests never failed.** `harvestWeather(seed, year)` gives most years
   0.9–1.1 of a normal crop. A year fails at 8%, or at 40% right after a failed
   year (weather comes in spells), and a failed year brings in 10–50%. It is pure
   in (seed, year), so it needs no save state.
3. **Blight, storm and flood took from the store.** They now damage the standing
   crop, so the loss lands on the next harvest. There is no crop to damage in
   winter.
4. **The council planned fields for rot.** Spoilage counted as consumption, and
   grain shortfalls built food farms, so stores grew to ten years of eating and no
   failed harvest could become a famine. Fields are planned for mouths, and a
   grain shortfall sows grain.
5. **Hunger killed one villager a day, whatever the town's size.**
   `starvationDeathsToday` expects `unfed person-days / starvationGraceDays`
   deaths a day (80-day mean survival), so a famine thins a town instead of
   wiping it out in a week.
6. **Three tests leaned on a chance early death.** The daily starvation roll
   shifted seed 1's RNG stream, and its day-30 death disappeared. The tests now
   use seed 5's day-97 wolf death and wait out the hunger grace period.

## Open: the famine is too lethal and not lethal enough

The crashes fail M4 (life expectancy under 15 y) because they are deep, 50–87%,
yet none reaches zero. The hazard limits itself: as people die, the food left
feeds the survivors. A collapse needs food production to fail with the
population, for example too few workers to bring in the harvest, which the sim
does not model as a spiral. Both are queued for the next step. At 8 seeds, M4's
90% bar (at most 0 failures) cannot hold alongside "some towns collapse". The
brief's 50 × 50 scale would allow 5 seeds to fail M4.

## The runs

- `npm run balance -- --seeds 8 --years 25 --jobs 4 > out/m6-8x25.txt`: 3981 s,
  run on this branch's code after the step's fixes and after the civic-buildings
  merge (commit `db2bfe3`). The brief's 50 × 50 would take roughly two days on the 4 shared cores
  this step had. A 12 × 30 run was started and stopped after 35 minutes, with 2
  seeds done.
- `out/m6-6x20.txt` (2361 s) came before bug 5's 80-day grace period: famine 3,
  collapsed 0, recovered 0.
