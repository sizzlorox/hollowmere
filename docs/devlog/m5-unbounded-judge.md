# M5 "unbounded": absolute AND per-head (seeds 15, 23, 43, 45)

Follows [41-balance-50x50](41-balance-50x50.md), where M5 failed 46/50. In those 4 seeds the
failing resource was flour (15), cheese (23), grain (43) and food (45).

## What changed

- Economy fixes earlier in this step (f8edbb3): grain fields bring in only what the store wants,
  and a spring market restocks herds that a standing workshop needs.
- Judge decision 1 (fa47ec7): judge the absolute stock trend, not per-head amounts. Result 2/4:
  seeds 23 and 45 failed because those towns were still growing at year 30, and their workshops
  hold stocks at a fixed amount per head (firewood at exactly 19.5 kg/head).
- Judge decision 2 (coordinator, from BRIEF M5 "no resource sits permanently at zero or
  unbounded"): "unbounded" now needs BOTH the absolute stock AND the per-head stock to keep
  rising. That means each of the last 3 whole-year windows is +5% on the one before, and the
  peak falls in the final year. A plateau in either one counts as bounded.
  `resourceStats(resource, series, population?)` and `judgeM5({ ..., population })` in
  `src/sim/balance-report.ts`; `balance.ts` passes `monthlyPopulation`. The at-zero check is
  unchanged.

Tests (`tests/sim/balance-report-m4-m6.test.ts`): a stock at a per-head target in a growing town
passes, and is still flagged when judged on the absolute stock alone. A stock rising faster than
the town fails. A flat stock in a shrinking town passes. judgeM5 uses the population series when
it gets one. Two of these were red before the change.

## Result

`npm run balance -- --seeds 15,23,43,45 --years 30 --jobs 4` → `out/judge2-4x30.txt`

| Criterion | Verdict | Evidence |
|---|---|---|
| M5 every chain within 30 years, nothing stuck at zero or unbounded | **PASS 4/4** (needs all) | out/judge2-4x30.txt: "M5 economy: PASS 4/4"; every resource line says "stuck at zero in 0/4, unbounded in 0/4" |

The same run prints M4 lifecycle **FAIL 2/4** at year 30. M4 is outside this step. The brief
judges it over 50 years, and seeds 43 (peak 114, end 50) and 15 (peak 73, end 43) are still
mid-crash at year 30. The next step's 50x50 re-run replaces the doc 41 verdicts.
