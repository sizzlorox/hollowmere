# 43 — Early growth: Y2 M5 has 21 people, not 13

Follows [m3-population-check.md](m3-population-check.md) and the M3 rows of
[40-m4-m6-verdicts.md](40-m4-m6-verdicts.md). In those, M3 passed on 12 and 8 seeds, every
seed reached 40 in year 8 to 10 (median 9), and seed 42 showed 13 people at Y2 M5 from 8
settlers. The BRIEF's criterion: "in ≥60% of 50 seeds the town reaches 40+ people within
15 years, and every council decision has a logged reason". The judge is unchanged
(`reached40Within` in `src/sim/balance-report.ts`: `yearReached40 <= 15`).

## Results

| Criterion | Verdict | Evidence |
| --- | --- | --- |
| M3: >= 60 % of seeds reach 40+ people within 15 years | **PASS: 50 of 50 seeds** (100.0 %, needs >= 60 %), at brief scale | `out/m3-early-growth.txt`: "M3 growth: PASS 100.0% of 50 seeds reached 40+ within 15 years (need >= 60.0%)". Year reaching 40: 4 (1 seed), 5 (20), 6 (19), 7 (6), 8 (1), 9 (2), 14 (1); median 6 |
| M3 margin | **50 of 50 against the 30 needed**. 49 seeds reach 40 by year 9 (6+ years of slack). Seed 31 reaches it in year 14 (1 year of slack) after a year-4 famine | per-seed CSV in `out/m3-early-growth.txt`; `yearReached40` in `out/balance_seed50_years15.json` |
| M3: every council decision has a logged reason | **PASS** (6814 of 6814) | `out/m3-early-growth.txt`: "M3 reasons: PASS 6814/6814 decisions logged with a reason (6814 chronicle entries)" |
| M2: 8 settlers survive the first winter in >= 70 % of seeds | **PASS: 50 of 50 seeds** | `out/m3-early-growth.txt`: "M2 first winter: PASS 100.0% of 50 seeds survived"; "M2 strict: 42/50 seeds lost nobody in year one; mean year-one deaths 0.26" |
| Y2 M5 shows more than 13 people | **PASS**: 18 to 22 in all 50 seeds (median 21); seed 42 shows 21 | `monthlyPopulation[16]` in `out/balance_seed50_years15.json` (18: 2 seeds, 19: 4, 20: 15, 21: 28, 22: 1). App: [43-seed42-y2m5.png](43-seed42-y2m5.png), HUD "Year 2 M5 day 11 · … · 21 people · … 23 buildings" |

Run size: 50 seeds × 15 years with `--stop-when-decided` (`npm run balance -- --seeds 50
--years 15 --stop-when-decided --jobs 4 --checkpoint out/m3-early-growth.jsonl`, 3019 s). This
is the brief's 50 seeds. Each seed stops once year one is over and it has reached 40, so its
M2 and M3 outcomes cannot change after that (`m2m3Decided`). No 50-seed baseline was run on
the old code (it would have taken another 50 minutes). The "before" numbers are the 8 and 12
seed runs in docs 40 and m3-population-check, plus the probes below.

## Why seed 42 had 13 people in month 17

I traced seed 42 month by month (`out/probe/trace.ts`, `out/probe/fert.ts`), with the
council running as in `runSeed`:

- **Migrants**: one group of 2 in Y1 M2, then "refused 2 migrant(s): annual migrant intake
  cap of 1 group(s) reached" every other month, then one group in Y2 M1. That makes 4 newcomers.
- **Births: none until month 17.** Over Y1 one wife was pregnant, four were not. Each day
  the trace found the four non-pregnant wives in homes at 4 of 4 (`full(4)`). `spreadHomes`
  fills standing houses evenly and packs the camp tents, so with 10 people in 3 homes two
  couples share each 4-bed home. A mother conceives only with a free slot in her own home,
  so none of those wives could. The town had 24 beds for 10 people.
- **Stuck births**: in a town with no new houses (`out/probe/wiring.ts`, the
  `lifecycle-wiring` fixture), a wife who conceived with room at home could not give birth
  after the camp packed her tent to 4. The birth waited for a slot in *her* home, while
  other homes had room, and it could wait for good.

## The change

1. **A small town takes more migrant groups** (`src/sim/migrant-intake.ts`, `data/sim.json`
   `migrant.smallTownPopulation` 20, `smallTownGroupsPerYear` 3). Under 20 people the
   year's cap is 3 groups instead of 1. Newcomers seek out a young settlement, and an
   established town keeps the old cap, so towns past 20 grow as before. An extra group
   must leave `groupSize` beds free after it moves in. Otherwise the newcomers take the
   beds the town's own couples need for children. The rule still needs room and a
   180-day food stock for the whole town. It logs its reason: "small town of N (under 20)
   takes up to 3 group(s) a year" or "only N free home(s) for 2 newcomer(s) and 2 left free
   for births in a small town".
2. **In a settlement, a due birth waits only for a free bed anywhere in town**
   (`LifecycleSystem.births`). The settlement re-spreads homes right after every birth
   (`Settlement.rebalanceHomes`), so no home ends a tick over capacity. Without a town
   (bare-ECS use, where nothing re-spreads homes) the mother's own home must still have
   room, as before. Conception is unchanged: it still needs a free slot in the mother's home
   (the BRIEF: "pregnancy needs a free house").

## Probes (headless, `runSeed`)

| Seed | Y2 M5 before | Y2 M5 after | Source |
| ---: | ---: | ---: | --- |
| 42 | 13 | 21 | before: `out/probe/y2m5.ts` on HEAD; after: `out/probe/new42.txt` |
| 0 | 14 | 19 | before: `out/probe/y2m5.ts` on HEAD; after: balance JSON |
| 1 | 13 | 21 | as above |
| 31 | 13 | 20 | before: `out/probe/base31.txt` (HEAD exported to `out/base`); after: balance JSON |
| 41 | 13 | 20 | before: `out/probe/base41.txt`; after: balance JSON |

## What the balance report prints

```
Hollowmere balance — 50 seed(s) x 15 year(s), 4 job(s), 3019 s, --stop-when-decided
M2 first winter: PASS 100.0% of 50 seeds survived (need >= 70.0%)
M3 growth: PASS 100.0% of 50 seeds reached 40+ within 15 years (need >= 60.0%)
M3 reasons: PASS 6814/6814 decisions logged with a reason (6814 chronicle entries)
M2 strict: 42/50 seeds lost nobody in year one; mean year-one deaths 0.26
alive at end of run: 100.0% (50/50); median year reaching 40: 6; 50 seed(s) stopped early once M2 and M3 were decided
causes of death (all seeds): starvation=38, cold=0, thirst=0, health=0, oldAge=0, infant=66, fire=11, disease=67, famine=0, storm=0, flood=0, wolf=9, blight=0, livestock=0, accident=8, other=0
average population by year (seeds still running): 1:14.6 2:25.6 3:29.2 4:32.5 5:35.2 6:35.3 7:28.3 8:28.7 9:33.3 10:27.0 11:30.0 12:34.0 13:37.0
```

The M4, M5 and M6 lines in the same output are not verdicts here. Every seed stopped by
year 14, before the horizons those milestones are judged at (40, 30 and 50 years). The
by-year averages after year 6 cover only the few slow seeds still running, so they fall.

## Findings

1. **Fixed: growth to 40 takes 6 years, not 9** (median, 50 seeds, against 8 and 12 seeds
   in docs 40 and m3-population-check). Y2 M5 is 18 to 22 in every seed.
2. **Faster growth brings starvation earlier in 3 of 50 seeds.** Starvation killed 38
   people before the seeds reached 40: seed 31 (25: a year-4 famine took the town from 24
   to 7, then it recovered to 40 in year 14), seed 41 (11) and seed 42 (2). On the old code
   seeds 31 and 41 had no starvation in their first 6 years (`out/probe/base31.txt`,
   `base41.txt`), so this is the cost of the change. Doc 30 found the same: bigger towns
   meet the famine spiral sooner. This is the kind of story the BRIEF wants to emerge, but
   M4/M5/M6 should be rerun at their horizons after this change.
3. **Homes split couples.** `spreadHomes` assigns homes by head count, not by family. Two
   couples share each 4-bed house, so conception still stalls while houses are full.
   The BRIEF says "families stay together". Not changed here (it is in `camp.ts`/`settlement.ts`).

## The runs

```
npm run balance -- --seeds 50 --years 15 --stop-when-decided --jobs 4 --checkpoint out/m3-early-growth.jsonl
npx tsx out/probe/years.ts out/base/src/sim/balance.ts 6 31    # before, seed 31
npx tsx out/probe/years.ts src/sim/balance.ts 2 42              # after, seed 42
npm run screenshot -- --day 490 --seed 42 --hour 12 --panel statistics --out docs/devlog/43-seed42-y2m5.png
npx vitest run tests/sim/migrant-intake.test.ts tests/lifecycle.test.ts tests/sim/lifecycle-wiring.test.ts tests/sim/home-balance.test.ts
```
