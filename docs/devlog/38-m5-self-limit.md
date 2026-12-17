# 38 — M5: food and bread limit themselves (seeds 3 and 5)

[24-final.md](24-final.md) bug 1: M5 failed on 6 of 8 seeds. Seed 3's food was unbounded
(max 23,112 kg in 30 years) and seed 5's bread was unbounded. This step makes production stop
when the store is full. The judge (`src/sim/balance-report.ts`, final-third food per head at
least 2x the middle third, peaking in the last year) is unchanged.

## What was wrong

Baseline at HEAD ab153fd: `runSeed(3, 30)` and `runSeed(5, 30)`, one seed each.

- **Seed 3, food.** Food per head held at about 50-80 kg for 19 years. A famine in year 19
  (6 kg a head) made the council order fields, and it never gave them back: 26 fields for 114
  people, 2.5 times what they eat. The harvest brought in every field the hands could work, so
  food per head climbed to 150-180 kg and kept rising. Judge: `unbounded=food`.
- **Seed 5, bread.** The bakery baked toward 6 months of demand (at least 20 loaves), but bread
  rots 5-25 % a day. Each harvest's flour became bread within weeks, and most of that bread
  rotted. Bread sat at zero in 255 of 360 months. After the year-24 crash (90 people down to 33),
  the same few loaves were shared by fewer people, so bread per head rose. Judge:
  `unbounded=bread`. Seed 5's food did the same as seed 3's after its crash (312 kg a head in
  year 27). It escaped the judge only because the peak came before the last year.

## The fix

1. **Farmers bring in what the store wants** (`fieldsWanted` in `src/sim/economy.ts`, called
   by the settlement's `HarvestSystem`). They fill the store to `foodStoreTargetDays` (1080, three
   years) of the town's eating. They always bring in at least a year's eating times the council's
   field margin (1.5), so a full store still gets a fresh crop. The rest of the crop stays in the
   field. Hands still cap the harvest as before (`fieldsBroughtIn`).
2. **A workshop stocks a perishable only as far ahead as it keeps** (`stockTarget` in
   `src/sim/economy.ts`). The target is the shorter of 6 months and the time the good keeps
   (one over its mean daily spoilage; a cellar slows that). The 20-unit floor shrinks by the
   same share. Only three outputs keep less than 6 months:
   - bread, about 7 days
   - cheese, about 36 days
   - remedies, about 89 days

   Bread is now baked a few days ahead for the mouths there are, and the flour waits in store.

Tests: `tests/sim/harvest-store.test.ts` and `tests/sim/perishable-stock.test.ts`. Both were
red on the old code. In the harvest test, 20 people with years of food in store and 20 fields
gained 5,743 kg; now they gain about a year's eating plus the margin. In the bakery test, the
bakery held 46 loaves (target 2.8) and left 253 of 1,000 kg of flour after 60 days; the test
needs more than 600.

## Result: 8 seeds x 30 years

```
npm run balance -- --seeds 8 --years 30 --jobs 4 --checkpoint out/m5-8x30.jsonl
```

The output (npm preamble dropped) is in [38-m5-balance-8x30.txt](38-m5-balance-8x30.txt).
30 years is the M5 window (`M5_YEARS`). A 50-year run (M4 at year 40, M6) costs about
90 minutes on 4 cores and was not run here.

| Criterion | Verdict | Evidence |
| --- | --- | --- |
| M5: every chain exercised | **PASS: 13 of 13 chains in 8 of 8 seeds** | every `chain:` line reads "exercised in 8/8 seeds" |
| M5: no resource stuck at zero or unbounded | **PASS: 8 of 8 seeds** (needs all) | "M5 economy: PASS 8/8 surviving seeds …"; every resource line reads "stuck at zero in 0/8, unbounded in 0/8" |
| M2 first winter | **PASS** 100 % of 8 | same file |
| M3 growth (40+ within 15 years) | **PASS** 100 % of 8, median year 9 | same file |
| M4 lifecycle, judged at year 30 (the brief judges at 40) | **PASS 8/8** | same file; not the year-40 verdict |
| M6 collapse and recovery | **FAIL** 0 collapsed, 0 recovered | unchanged failure; it belongs to the M6 collapse step |

Food max across the 8 seeds is 11,880 kg (was 23,112). Bread is at zero in 55.6 % of months
(73.1 % in 24-final's run).

The judge's numbers per seed, from the monthly series in the checkpoint: final-third over
middle-third stock per head, then the month (of 360) where the stock peaks. A resource is
"unbounded" only when the ratio is 2 or more and the peak falls in months 348-359.

| seed | food ratio, peak | bread ratio, peak |
| ---: | --- | --- |
| 0 | 0.87, 357 | 1.42, 345 |
| 1 | 1.03, 357 | 1.70, 325 |
| 2 | 0.78, 357 | 0.97, 349 |
| 3 | 1.68, 357 | 0.87, 345 |
| 4 | 0.74, 357 | 1.77, 289 |
| 5 | 0.68, 357 | **2.12**, 273 |
| 6 | 1.19, 357 | 0.89, 345 |
| 7 | 1.05, 357 | 0.77, 357 |

**Seed 5's bread passes on the peak test only.** Its ratio is still above 2, but bread now peaks
in year 23, not the final year. Seeds 1 and 4 are at 1.7-1.8. The bakery now bakes only what the town eats
before bread rots. What is left is a grain supply problem, not overproduction. In seed 5 the
economy has 14 grain fields for 51 people at year 12, so bread runs out in some months. After a
crash, fewer mouths share the same grain and bread stops running out. Grain fields come only from
the council's `expand-farming` and `sow-grain`, not from the fields the town builds. This is
queued as finding manual:a3c80624.

## Not done here

- 24-final.md and its balance file are a dated record of HEAD e99cd27, and
  `tests/docs-devlog-final.test.ts` checks them line by line. They are left as they are. This doc
  is the current M5 verdict.
- Starvation over 30 years: 117 deaths across 8 seeds, 102 of them in seeds 4 and 5. Those two
  seeds crash in their twenties. 24-final's run was 50 years long, so its counts cannot be compared
  with these.
