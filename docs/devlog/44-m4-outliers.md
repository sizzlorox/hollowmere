# 44: M4 outliers in seeds 3, 30 and 37

[41-balance-50x50.md](41-balance-50x50.md) passed M4 on 47 of 50 seeds (on f94b06d). Three seeds
failed `judgeM4`: seed 30 (life expectancy 14.7 y), seed 37 (13.7 y), both crashed and recovered,
and seed 3 (under-15s were only 14.4 % of the living, below the 15 % floor).

This step re-ran those three seeds on ae187bb with the balance harness (`runBalanceParallel`,
50 years, 3 jobs, 2708 s). All three now pass. No sim code changed in this step, and neither did
the `judgeM4` thresholds: `src/sim/balance-report.ts` is unchanged since f94b06d. Raw output:
[44-m4-outliers.txt](44-m4-outliers.txt).

## Results

| Criterion | Verdict | Evidence |
|---|---|---|
| M4: plausible age pyramid and life expectancy, 3+ generations by year 40 | **PASS on 3 of 3 seeds** (3, 30, 37; needs >= 90 %) on ae187bb | 44-m4-outliers.txt: "M4 lifecycle: PASS 3/3 surviving seeds plausible at year 40". Mean living generations 3.0, mean life expectancy 30.0 y |

| Seed | Doc 41 (f94b06d) | Now (ae187bb), year 40 | Deepest fall | Starvation deaths |
|---|---|---|---|---|
| 3 | FAIL: under-15s 14.4 % | PASS: 32 of 136 under 15 (23.5 %), 20 aged 60+, life expectancy 45.7 y | 164 -> 155 (year 50) | 0 |
| 30 | FAIL: life expectancy 14.7 y | PASS: life expectancy 19.5 y, 47 of 100 under 15 | 109 -> 45 (year 32) | 75 |
| 37 | FAIL: life expectancy 13.7 y | PASS: life expectancy 24.7 y, 33 of 96 under 15 | 74 -> 36 (year 26) | 40 |

Before the harness run, single-seed 40-year probes on the same commit gave the same year-40
snapshots, so the result is deterministic per seed.

## Cause

By year 50, starvation deaths fell from 105 to 75 (seed 30) and from 97 to 40 (seed 37), against
doc 41's CSV rows.

- **Seeds 30 and 37:** the crash killed so many people that the life table's life expectancy at
  birth dropped below 15 y. `FoodSystem` ate only the settlement food pool, so famished towns
  starved while the economy still held grain. 36df353 feeds a famished town from the granary
  first (most perishable stock first), and the famine body reserve (9e0d2e4, 2930ab8) lets
  villagers get through a short gap. Both towns still crash: seed 30 drops from 109 to 45 when
  food really runs out in year 32 (food 0, 75 starvation deaths). That crash is the
  collapse-and-recover behaviour M6 asks for. But fewer people die, so life expectancy stays
  above the floor.
- **Seed 3** never starved, in doc 41 or now (0 starvation deaths in both CSV rows). It failed
  narrowly: 18 under-15s at year 40, 14.4 % of the living. The famine and chore changes since
  f94b06d altered the whole run. By year 50 seed 3 had 52 disease deaths, against 73 in doc 41.
  At year 40 it now has 32 under-15s (23.5 %), with an even pyramid
  (5-year bands 12,14,6,8,10,10,13,...). This run does not isolate which of those commits made
  the difference.

## What is still close to failing

- Seed 30's life expectancy of 19.5 y is 4.5 y above the 15 y floor. Its pyramid
  (28,17,2,1,8,...) has a gap at ages 10 to 19: the children born just before the year-32 famine
  died in it. A deeper crash in a future sim change would push this seed back under the floor.
- This run is 3 seeds, not the brief's 50 x 50. The 50-seed M4 verdict in doc 41 needs a full
  re-run on ae187bb to replace it.

## Other findings in this run (not M4)

1. M5 fails on seed 3: grain is unbounded (max 3877 kg). The M5 steps own this, not this step.
2. M6 collapse has no collapsed seed among these three. That is expected: none of these seeds
   collapsed in doc 41 either.
