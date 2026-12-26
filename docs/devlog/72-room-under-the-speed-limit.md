# 72: Room under the speed limit again

`tests/perf.test.ts` failed in the merge gate at 6,469 of 6,250 units. It was not load: run alone, the code before this
step scored 6,205-6,565. The simulation had slowed by about 14% since [60](60-steady-speed-test.md), a few percent with
each of several merges, and no single one was at fault. The limit and the test are unchanged.

## How it was measured

One process ran the old and the new code side by side, 200 ticks each in turn, so load fell on both alike. One seed-42
year, against the code before this change:

| Code | Time |
| --- | --- |
| after devlog 60 (3350c65) | 0.86-0.89 |
| before this change (26e260f) | 1.00 |
| after this change | 0.94-0.95 |

## What was sped up

- Courtship works out who could marry whom once a day, or when someone dies, comes or marries, not every minute.
- `remember()` compares its inputs without collecting them into a list. It takes five at most.
- Each villager's turn to think, the systems with a say in its needs, and where it stands are looked up once for the
  whole town, not once per villager per minute.
- A workshop's stock target is kept with its recipe.

## Result

`tests/perf.test.ts` scores 5,700, 5,748 and 5,756 on the same busy machine: about 8% under the limit. That is less
room than devlog 60 left, so the next features will need to watch it.

No town changed: `tests/same-towns.test.ts` passes. A new test in `tests/sim/lifecycle-fertility.test.ts` has a widow
remarry on the day of the death, which fails if courtship misses a death.
