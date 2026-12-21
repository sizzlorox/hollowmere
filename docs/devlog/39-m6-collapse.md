# 39: M6 collapse: a town can now die out

Before this change no town ever reached zero (docs 24-final, 29: 0 collapsed;
seed 4 fell 249 to 113 and stopped). Rationing stopped starvation once the
survivors ate half rations, and a famished town's own hands always brought in
that much, even in a failed year. So every famine ended at a floor.

## What changed (all in the famine spiral)

- **Labour-bound harvest** (`needs.ts harvestHands`, `fieldsBroughtIn`): a field
  needs `harvestLabour.workersPerField` hands to bring in. Children, elders and
  starving people count for less (`childWorkShare`, `elderWorkShare`,
  `famineWorkShare`).
- **Malnutrition from rations** (`needs.ts malnutritionShare`): a rationing town
  is malnourished before its store is empty, and malnutrition raises disease
  case fatality (`disasters.ts diseaseCaseFatalityPerDay`,
  `disease.malnutritionFatalityMultiplier` 2).
- **Tuning** (`data/sim.json settlement.harvestLabour`): `workersPerField` 2,
  `famineWorkShare` 0.35. `tests/disaster.test.ts` pins the shape. A fed town
  feeds itself at the poorest normal harvest. A famished town gets back above
  half rations on a normal harvest, so it can recover. In an average failed year
  it has no floor. In the mildest failed year it still has one.

## Evidence: `npm run balance -- --seeds 8 --years 50 --jobs 4`

These runs use 8 seeds, a subset of the brief's 50. One 8x50 run takes about
2 hours on 4 cores.

| tuning (workersPerField / famineWorkShare) | M2 | M3 | M4 | M6 collapse and recovery |
| --- | --- | --- | --- | --- |
| 3 / 0.5 (previous builder) | PASS | PASS | FAIL 4/6 | PASS: collapsed [3 5], recovered [6]; starvation in every seed (884 deaths) |
| 2 / 0.5 | PASS | PASS | FAIL 7/8 (seed 5 e0 11.0 y) | **FAIL**: 0 collapsed, recovered [4 5]; seed 5 bottomed at 12 people |
| **2 / 0.35 (shipped)** | PASS | PASS | FAIL 6/7 (seed 3 e0 9.1 y) | **PASS**: 1 collapsed, 2 recovered: collapsed [5], recovered [3 4] |

In the shipped run, seeds 0, 1, 2 and 7 reuse their results from the 2 / 0.5
run through the checkpoint. Those towns never went hungry (1 to 24 starvation
deaths each), so `famineWorkShare`, which only applies in a famine, made little
difference to them. Seeds 3 to 6 were re-run at 2 / 0.35. Output:
`docs/devlog/39-m6-balance-8x50.txt`.

Seed 5 (shipped): it grew to 88, a failed spell took it to 12, it climbed back
to 22 and a second spell emptied it by year 37. Seed 4 fell from 98 to 35 in
year 25 and regrew to 109. It fell again to 19 in year 42 and ended alive at 30.

## Open: M4 at 8 seeds

M4 needs 90% of surviving seeds plausible at year 40. With 8 seeds that means
every one. A town that survives two deep famines before year 40 (seed 3: 74 to
11, then 33 to 5) has a life-table e0 below 15 y. This was already failing at
2 / 0.5 (seed 5), so this change does not cause it. It is the cost of famines
that can kill. Two ways to close it: run the brief's 50 seeds, where up to 5 may
fail, or bias famine deaths by age (genealogy `recordDeath` picks uniformly).
M5 failed 5/8 in the same runs (unbounded grain, cheese). That is step 106's
area.
