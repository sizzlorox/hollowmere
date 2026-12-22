# 46: Early growth: Y2 M5 has 21 people, not 13

Follows [m3-population-check.md](m3-population-check.md) and the M3 rows of
[43-acceptance-head.md](43-acceptance-head.md). Seed 42 showed 13 people at Y2 M5, from 8
settlers. The BRIEF's M3 criterion: "in ≥60% of 50 seeds the town reaches 40+ people within
15 years, and every council decision has a logged reason". The judge is unchanged
(`reached40Within` in `src/sim/balance-report.ts`).

**In short:** M3 already passed 50 of 50 before this change, so its margin was not thin. What
was slow was the early game. Now every seed has 18 to 22 people at Y2 M5, and the median town
reaches 40 in year 6 instead of year 9. The cost: two seeds now meet an early famine.

## Results

All numbers are from [46-early-growth.txt](46-early-growth.txt): sim commit aebf96a, 50 seeds
x 15 years. "Before" for M3 is the 50 x 50 run on 730d099
([43-balance-50x50-head.txt](43-balance-50x50-head.txt)), which does not have this change.

| Criterion | Verdict | Evidence |
| --- | --- | --- |
| M3: >= 60% of seeds reach 40+ people within 15 years | **PASS: 50 of 50 seeds** (30 needed) | "M3 growth: PASS 100.0% of 50 seeds reached 40+ within 15 years (need >= 60.0%)" |
| M3 margin in years | **49 of 50 seeds reach 40 by year 8**, 7 years early. Seed 31 has 1 year of slack | Year reaching 40, after: 4 (1 seed), 5 (22), 6 (12), 7 (12), 8 (2), 14 (1); median 6. Before: 8 (10 seeds), 9 (26), 10 (10), 11 (4); median 9 |
| M3: every council decision has a logged reason | **PASS** (6769 of 6769) | "M3 reasons: PASS 6769/6769 decisions logged with a reason (6769 chronicle entries)" |
| M2: 8 settlers survive the first winter in >= 70% of seeds | **PASS: 50 of 50 seeds** | "M2 first winter: PASS 100.0% of 50 seeds survived (need >= 70.0%)". "M2 strict: 42/50 seeds lost nobody in year one", against 44 before |
| Y2 M5 shows more than 13 people | **PASS: 18 to 22 in all 50 seeds**; seed 42 has 21 | `monthlyPopulation[16]` in the run's checkpoint: 18 (3 seeds), 19 (2), 20 (16), 21 (28), 22 (1). In the game: [46-seed42-y2m5.png](46-seed42-y2m5.png), HUD "Year 2 M5 day 11 · … · 21 people · … · 25 buildings" |

Each seed stops once year one is over and it has reached 40, because its M2 and M3 outcomes
cannot change after that (`--stop-when-decided`). So the M4, M5 and M6 lines in the same
output, including their FAILs, are not verdicts: no seed ran to the 40, 30 and 50 years those
are judged at. The seeds ran in batches into one checkpoint, which was then reported whole.

## Why seed 42 had 13 people in month 17

- **Migrants.** One group of 2 came in Y1 M2. After that the town refused a group every other
  month ("annual migrant intake cap of 1 group(s) reached") until Y2 M1.
- **No births until month 17.** `spreadHomes` fills homes evenly by head count, so two couples
  shared each 4-bed home. A mother conceives only with a free slot in her own home, and four of
  the five wives never had one, though the town had 24 beds for 10 people.
- **Stuck births.** A wife who conceived with room at home could not give birth if her home
  filled up while she was pregnant, even with free beds next door.

## The change

1. **A small town takes more migrant groups** (`src/sim/migrant-intake.ts`; `data/sim.json`
   `migrant.smallTownPopulation` 20 and `smallTownGroupsPerYear` 3). Under 20 people the cap is
   3 groups a year instead of 1. An extra group must leave 2 beds free, so newcomers do not
   take the beds the town's own children need. Room for the group and 180 days of food for the
   whole town are still required, and every verdict logs its reason.
2. **In a town, a due birth waits only for a free bed anywhere in town**
   (`LifecycleSystem.births`), because the settlement re-spreads homes right after each birth.
   Conception is unchanged: the mother's own home still needs a free slot.

## Y2 M5 with and without the change

"Before" is the feature branch at de1493a, run with the same probe.

| Seed | Before | After |
| ---: | ---: | ---: |
| 0 | 14 | 19 |
| 1 | 13 | 21 |
| 31 | 13 | 20 |
| 41 | 13 | 20 |
| 42 | 13 | 21 |

## Gaps

1. **Two seeds now starve early.** Seed 31 lost 25 people to starvation: it fell from 26 to 2,
   then recovered to 40 in year 14. Seed 42 lost 8 and still reached 40 in year 7. Without the
   change (de1493a) neither has a starvation death in its first 7 years. Queued:
   manual:158bf5dd.
2. **M4, M5 and M6 are not re-measured with this change.** M4 sat exactly on its 90% floor on
   730d099, so it could flip. They need a run at their own horizons.
3. **A crashed town also counts as small.** The rule looks only at today's population, so a
   town that fell below 20 may take 3 groups a year too, once it has the food. That helps
   recovery and makes a full collapse (M6, failing with 0 collapses) less likely.
4. **Couples still share homes.** This is the root of the slow births. It is in `camp.ts` and
   `settlement.ts`, outside this step. Queued: manual:2c3c1452.

## The runs

```
npm run balance -- --seeds 50 --years 15 --stop-when-decided --jobs 4 --checkpoint out/m3-46.jsonl
npm run screenshot -- --day 490 --seed 42 --hour 12 --panel statistics --out docs/devlog/46-seed42-y2m5.png
npx vitest run tests/sim/migrant-intake.test.ts tests/lifecycle.test.ts tests/sim/settlement.test.ts tests/sim/famine-collapse.test.ts
```
