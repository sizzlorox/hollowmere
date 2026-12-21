# 25 — M5 acceptance: every production chain in every seed

> **Superseded.** This is a dated record of a 6 x 30 run on an older sim. The current M5
> verdict (FAIL: 6 of 8 seeds at 8 x 50, food and bread unbounded) is in
> [24-final.md](24-final.md), the one final table.

Follows [22-acceptance-m4-m6.md](22-acceptance-m4-m6.md), which left M5 at
**PASS on 4 of 6 seeds** (6 × 10): wool/cloth/leather/hide stuck at zero in 1 seed,
clothing in 2, food unbounded in 1. The judge is unchanged (`judgeM5` in
`src/sim/balance-report.ts`). Only economy data and rules changed.

## Results

| Criterion | Verdict | Evidence |
| --- | --- | --- |
| M5: every BRIEF chain within 30 years, no resource stuck at zero or unbounded | **PASS on 6 of 6 seeds** (needs all) | `out/m5-6x30.txt`, 6 seeds × 30 years, 1296 s: all 13 chains in 6/6 seeds. wool→cloth first in year 1, leather→hide and hide+cloth→clothing first in years 2–4. Every tracked resource is stuck at zero in 0/6 seeds and unbounded in 0/6 |
| M6: some towns collapse, some recover | **not evidenced** | Same run: 0 collapsed, 0 recovered. This is a later plan step (famine and collapse) |
| M2/M3/M4 regression | **no regression** | Same run: M2 PASS (6/6 survived, 5/6 lost nobody in year one), M3 PASS (6/6 reached 40, 4450/4450 decisions with a reason), M4 PASS (6/6 plausible at year 30, 3.0 living generations, life expectancy 31.1 y), M6 disasters 10/10 types |

## What the balance report prints (6 × 30)

```
food:     min 701 max 49368, at zero 0.0% of months, stuck at zero in 0/6, unbounded in 0/6
wool:     min 0 max 57.85,   at zero 1.9% of months,  stuck at zero in 0/6, unbounded in 0/6
cloth:    min 0 max 20,      at zero 7.1% of months,  stuck at zero in 0/6, unbounded in 0/6
leather:  min 0 max 117,     at zero 36.5% of months, stuck at zero in 0/6, unbounded in 0/6
hide:     min 0 max 21,      at zero 9.7% of months,  stuck at zero in 0/6, unbounded in 0/6
clothing: min 0 max 20.99,   at zero 7.7% of months,  stuck at zero in 0/6, unbounded in 0/6
milk:     min 0 max 462,     at zero 12.9% of months, stuck at zero in 0/6, unbounded in 0/6
cheese:   min 0 max 278,     at zero 17.6% of months, stuck at zero in 0/6, unbounded in 0/6
```

Food at year 30 is 35–44 t for 193–275 people (about 150–220 kg each, several
years of eating). The judge does not count that as unbounded, because food per
person no longer doubles from the middle third of the run to the final third. The
store is still large. If famine is going to happen (the next step), harvests or
the rot rate need to bite harder.

## Bugs found and fixed

1. **The food pool had no sink besides eating.** Harvests only went into
   `state.food`. Now `FoodSpoilageSystem` (runs before `FoodSystem`) removes
   `economy.foodPoolSpoilagePerDay[season]` each day, at half that rate while a
   cellar stands. The town board counts the rot as consumption, so the council
   plans farms around it.
2. **Dry and tanned goods rotted like fresh food.** Grain, flour and hide used
   fresh-food rates. Tanned hide never lasted from one autumn cull to the next, so
   the tailor never had hide and cloth in store together, and clothing stalled.
   The rates in `data/sim.json` were lowered (raw leather and milk still rot).
3. **A species that lost its breeding pair never came back.** Traders picked a
   random species. Now they bring the scarcest species, and they always bring
   livestock while some species has fewer than two head. Before this, the seed
   that lost its sheep had no wool, cloth, leather or hide for the rest of the run.
4. **Newborns had no `homeTile`.** Once they reached working age, `assignJobs`
   read `homeTile[0]` and threw, which killed 30-year runs around year 15. Now
   children copy their mother's tile (`tests/lifecycle.test.ts`).
5. The field harvest (`FIELD_YIELD_KG`) moved to `agriculture.fieldYieldKg` in
   `data/sim.json`.

## The runs

- `npm run balance -- --seeds 6 --years 30 --jobs 4 > out/m5-6x30.txt`: 1296 s.
  This is the full M5 size (the brief's 30 years, on the same 6 seeds as doc 22).
- The 6 × 10 runs (`out/fix*-6x10.txt`) were used while iterating. Over 10 years,
  capped stocks that refill late look "unbounded" (for example, clothing in 2
  seeds). That is a short-run artifact. The 30-year run is what decides.
