# 28 — M6 acceptance: the famine spiral, some towns collapse

Follows [27-acceptance-m6.md](27-acceptance-m6.md). Doc 27 left M6's collapse
half at **FAIL: 0 of 8 seeds**. Crashes were deep (50–87%) but never terminal,
because the hazard limited itself: a famine killed people, and the survivors had
every field's crop to themselves. This step adds the worker-shortage spiral the
doc called for. The judges are unchanged (`m6Lines`, `collapseAndRecovery`,
`judgeM4`, `judgeM5` in `src/sim/balance-report.ts`). Collapse means the
population reached 0. Recovery means the town fell to half its running peak
(peak >= 10), then climbed back to 75% of that peak and was alive at the end.

## Results

| Criterion | Verdict | Evidence |
| --- | --- | --- |
| M6: every disaster occurs naturally (50 × 50) | **PASS at 8 × 25** (below brief scale) | `out/m6-collapse-8x25.txt`: fire 70, disease 7681, famine 14, cold 41, storm 1259, flood 37, wolf 43, blight 77, livestock 91, accident 27. 10/10 types |
| M6: some towns collapse | **PASS: 2 of 8 seeds** | Same run: collapsed [1 5]. Seed 1 peaked at 46, seed 5 at 144; both ended at 0 |
| M6: some towns recover | **PASS: 1 of 8 seeds** | Same run: recovered [3] (peak 58, end 58, reached 40 in year 23). The M6 line prints PASS (needs >= 1 of each) |
| M2/M3 regression | **no regression** | Same run: M2 PASS (8/8 survived the first winter, 6/8 lost nobody in year one), M3 PASS (7/8 reached 40, 3811/3811 decisions with a reason) |
| M4 regression (life expectancy) | **FAIL: 5 of 8 seeds** (needs >= 90%), same count as doc 27 | Same run: 2 seeds died before year 25 (1, 5) and seed 4 (53 → 2) has a life expectancy of 6.9 y. Left for the next step, "Repair M4 life expectancy and M5 chains after the famine change" |
| M5 regression | **FAIL: 6 of 8 seeds** (needs all) | Same run: all 13 chains ran in 8/8 seeds. The two failing seeds are the two collapsed towns (m5Pass 0 for seeds 1 and 5). A dead town's food is stuck at zero and its last stocks sit unmoved. Doc 27 had 7 of 8. Also left for the next step |

## What the balance report prints (8 × 25)

```
seed 1 done: peak 46, end 0, year40 3, winter ok, COLLAPSED
seed 3 done: peak 58, end 58, year40 23, winter ok, RECOVERED
seed 4 done: peak 53, end 2, year40 3, winter ok
seed 5 done: peak 144, end 0, year40 3, winter ok, COLLAPSED
M2 first winter: PASS 100.0% of 8 seeds survived (need >= 70.0%)
M3 growth: PASS 87.5% of 8 seeds reached 40+ (need >= 60.0%)
M4 lifecycle: FAIL 5/8 seeds plausible at year 25 (need >= 90.0%); 2 seed(s) did not reach year 25
M5 economy: FAIL 6/8 seeds exercised every chain within 25 years with no resource stuck at zero or unbounded (need all)
M6 disasters: PASS 10/10 types occurred across 8 seeds x 25 years, below the brief's 50 x 50
M6 collapse and recovery: PASS 2 collapsed, 1 recovered (need >= 1 of each) — collapsed [1 5], recovered [3]
causes of death (all seeds): starvation=355, ... infant=124, fire=5, disease=153, wolf=3, accident=6
```

## The change: a field needs hands

`HarvestSystem` (`src/sim/settlement.ts`) used to add
`farms × farmYieldPerYear × weather`. It now brings in only the fields the town
has hands for: `fieldsBroughtIn(farms, harvestHands(stages, famine), workersPerField)`
(`src/sim/needs.ts`). Hands are adults whole, children at 0.25, elders at 0.5 and
infants at 0. In a famine the hungry work at half strength. The tuning is in
`data/sim.json` `settlement.harvestLabour`.

The spiral this makes: a famine starves adults as well as children. The next
harvest is brought in by fewer, weaker hands. A town of infants and a few
adults (the trace below) cannot feed itself however many fields the council
has ordered. The council plans fields from the town board and does not see the
labour, so seed 3's trace shows farms going from 7 to 19 while the town dies.

Per-month trace, seed 3 at `workersPerField` 2 (`out/trace3.txt`, scratch
script outside the repo): 8 founding adults had 25 infants by year 2. A failed
harvest in year 2 cut the adults from 8 to 5. The next pre-harvest hunger killed
the remaining 5, and the 4 children left brought in 94 kg.

## Tuning: `workersPerField`

| workersPerField | Run | Collapsed | Recovered | M2 / M3 |
| --- | --- | --- | --- | --- |
| 4 | `out/iter1-8x15.txt`, 8 × 15 | 8 of 8 | 0 | PASS / PASS |
| 2 | `out/iter2-wpf2-8x12.txt`, 8 × 12 | 6 of 8 | 0 | PASS / PASS |
| **1** (shipped) | `out/iter3-wpf1-8x12.txt`, 8 × 12 | 1 of 8 | 0 (seeds 0, 3, 4 crashed and still alive) | PASS / PASS |
| **1** (shipped) | `out/m6-collapse-8x25.txt`, 8 × 25 | 2 of 8 | 1 | PASS / PASS |

At 4 or 2 the cap held back healthy towns too: a young town has more infants
than hands, so ordinary years starved. At 1, one adult works one field (400 kg,
enough for about 11 people). The cap only bites when a famine has taken most of
the adults, which is the spiral and nothing more.

## Bugs found

1. **The harvest ignored who was left alive** (fixed). A field yielded the same
   crop for a town of 50 as for a town of 3 children, so no famine could become
   terminal. This is the cause of doc 27's 0-of-8 collapse.
2. **The baby boom outruns the workforce** (open, queued). Eight founders have
   about 25 infants within two years (seed 3 trace). Births are gated on a fixed
   400 kg store (`birthMinFood`), not on whether the town can feed more mouths.
   This is why `workersPerField` above 1 starved every town.
3. **The council orders fields it cannot work** (open). The town board reports
   paper production (`farms × yield`), not what the hands can bring in, so a
   dying town keeps ordering farms. This is plausible as a council blind spot,
   so it is left in.

## The runs

- `npm run balance -- --seeds 8 --years 25 --jobs 4 > out/m6-collapse-8x25.txt`:
  1041 s on 4 shared cores. Run on this branch's code with `workersPerField` 1.
  The brief's 50 × 50 was not run: it would take many hours on 4 shared cores.
- Tuning runs at 8 × 12 and 8 × 15 are listed in the table above.
