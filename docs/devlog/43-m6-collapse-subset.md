# 43: M6 collapse: a famished remnant can die out

[41](41-balance-50x50.md) recorded **M6 collapse and recovery: FAIL 0 collapsed, 9 recovered** at
50 seeds x 50 years. That is still true on HEAD before this step: seed 45 on 8789830 fell 47 → 6 over its
failed-harvest spell, then took in migrants and regrew.
Every number below comes from [43-m6-collapse-subset.txt](43-m6-collapse-subset.txt) (sim
2930ab8), unless a row says otherwise.

## Why no town died

Two rules together put a floor under every famine:

1. **Half rations were safe forever** (`rationSafeShare` 0.5). The Minnesota experiment backs
   six months at 55 %, not a five-year spell. A remnant whose own failed harvest gave it 60 % of
   its meals stopped dying.
2. **The dead leave their food to the living.** A town's harvest share did not depend on its
   size, so each failed year shrank it to a fixed share of itself and never to zero. With only
   the first fix, the deepest towns bottomed at 1-3 people and regrew (seeds 45 and 34 at 1,
   37 at 2, 15 at 3).

## What changed (src/sim/needs.ts, src/sim/settlement.ts, data/sim.json)

- **Body reserve** (`nextBodyReserve`, `famineSafeShare`; `WorldState.bodyReserveDays`, older
  saves restore full). It holds `starvationGraceDays` (80) days of full meals. Each day short of
  full meals spends the shortfall, and a day of full meals refills 1/160 of it
  (`bodyReserveRefillDays`). Half rations are safe while it lasts. Once it is spent, the safe
  share is `spentReserveSafeShare` 0.75: a wasted body burns less, but it still works the
  fields. A first try at 1.0 (full meals) emptied 5 of the 8 crashed towns, seed 25 among them,
  after it had sat at 13-21 people for ten years. The brief wants most of them to recover.
- **Chores take their hands first** (`harvestLabour.choreHands` 0.5 in `harvestHands`). Water,
  firewood, cooking and the sick take a fixed half hand, whatever the town's size. A town of 100
  loses under 3 % of its harvest hands. A famished lone survivor (0.35 of a hand) has none left
  for the fields, though a fed one still farms. This is the Allee effect that lets a remnant
  reach zero.

The judge (`balance-report.ts`) is unchanged.

## Run: the 8 crash seeds x 28 years, sim 2930ab8

```
tsx out/balance-subset.ts 28 4 45,34,37,15,25,0,5,18
```

`out/balance-subset.ts` (scratch, not committed) calls the harness's own `runBalanceParallel`
and `summaryLines` on a list of seeds. `npm run balance` has no seed-list flag on this branch.
The seeds are the ones whose failed-harvest spells (`harvestWeather`) fall before year 25 and
that crashed in earlier runs. A full 50 x 50 run takes about 11 hours on the 4 shared cores. It
is the next planned step ("Re-run 50x50 balance on HEAD").

| Criterion | Verdict | Evidence |
| --- | --- | --- |
| M6: towns collapse and some recover | **PASS on this subset: 3 collapsed, 1 recovered** (not yet at 50 x 50) | "M6 collapse and recovery: PASS 3 collapsed, 1 recovered (need >= 1 of each) — collapsed [45 37 15], recovered [25]" |
| M2: first winter | **PASS: 8 of 8** | "M2 first winter: PASS 100.0% of 8 seeds survived" |
| M3: 40+ within 15 years | **PASS: 8 of 8** | "M3 growth: PASS 100.0% of 8 seeds reached 40+ within 15 years" |
| M4 lifecycle | **not evidenced** | Judged at year 28 instead of 40, on seeds picked because they crash, 4-5 years after the crash: "FAIL 1/5 surviving seeds plausible at year 28". See risk 1 |

The "min 8" in the per-seed lines is the founders at month 0, not a crash floor. From the run's
`monthlyPopulation` (out/subset_45-34-37-15-25-0-5-18_y28.json): seed 25 fell 48 → 24 in years
11-12 and regrew to 82. Seeds 0, 5 and 18 crashed in years 23-24, from 98, 92 and 86 to 28, 13
and 11, and were regrowing at year 28 (ends 44, 28 and 17). The run ended before they could
count as recovered. Seed 34 fell from 79 to 2 and is still alive. Of the 8 crashed towns, 3 died
out and 5 lived.

## Risks for the 50 x 50 re-run

1. **M4 may fall below 90 %.** Towns that crash and live now crash deeper (seed 0: 98 → 17 in
   the 1.0 run, 98 → 28 here), and a deep crash pulls life expectancy down. The towns that die out leave M4.
2. **M2 strict** read 7/8 here (one seed lost someone in year one). M2 itself passed 8 of 8.
