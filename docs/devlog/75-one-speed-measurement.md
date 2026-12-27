# 75: One speed measurement for two gate steps, and room won back

Follow-up to [74](74-field-for-field.md), whose first warning said a year cost 5,627 of 6,250 units, 90% of the limit.
The limit and `tests/perf.test.ts` are unchanged. Towns play as before.

## One measurement

The gate ran the one-year speed test twice: as `test-perf`, and again inside `perf-headroom`. Now `runCalibrated`
(`tests/perf/calibrated-cpu.ts`) leaves the score of a full year in `out/perf-score.json`, and `perf-headroom` reads it:
under a second instead of about 13.

A score counts once, and only while `src`, `data` and the speed test are older than it. Without such a score
`perf-headroom` runs the test itself, so it also works alone, and a second run by hand measures anew.

## What was sped up

- Fisher and forager huts look for stands again only when the trees, the fish or greens, the buildings, the bridges or
  the season have changed. They looked every hour, day and night, and a resting hut looked longest.
- The state of a town is made by a class (`TownState`). As an object literal with a getter, V8 kept it as a slow lookup
  table.
- Only the trees that can seed are visited for seeding, not every tile of the map again.
- The tiles round a workplace or home are listed once per footprint (`src/sim/work-tiles.ts`), and the council's
  building sites are ordered by distance to the homes once per set of homes.
- The random number generator multiplies in whole numbers.

Lookup tables for the trees round a bank and finer cache keys for queries over villagers and buildings brought nothing
measurable and were left out.

## Result

`tests/perf.test.ts`, old and new code in turn on the same machine:

| Code | Scores | Mean | Of the limit |
| --- | --- | --- | --- |
| before (8dc8ba6) | 5,605, 5,544, 5,517 | 5,555 | 89% |
| after | 5,330, 5,313, 5,368 | 5,337 | 85% |

That is 4% faster. No town changed: `tests/same-towns.test.ts` passes, and the seed-42 saves of old and new code are
equal at the end of the year. A new test in `tests/sim/gathering.test.ts` fishes a bank empty, picks a meadow bare,
builds on a stand and grows and fells a tree, and fails if a hut misses any of them.
