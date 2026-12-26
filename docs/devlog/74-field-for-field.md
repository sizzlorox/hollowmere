# 74: Saves compared field for field, and a warning before the speed limit

Follow-up to [70](70-food-pool-in-the-books.md), [72](72-room-under-the-speed-limit.md) and
[73](73-loads-of-unknown-goods.md). Towns play as before.

## Saves, field for field

Devlog 70 says the saves of seeds 1, 2, 3, 5, 42 and 45 equal those of the game before it, field for field, every ten
days for half a year. That had been checked once by hand. It is now a test in `tests/same-towns.test.ts`, one line a
field and one hash every ten days, so a drift says which field changed and when.

The recording comes from the older game itself: commit 79c90b2, the last before devlog 70, ran the same test with its
version 3 saves brought to version 4 by `upgradeState`. Today's game matched it at the first run. A step that means to
change town life records the towns anew with `-u`, as before.

## What the town never barters

`neverBartered` on the good says so: on firewood in `data/sim.json`, and on the food pool in `src/sim/storage.ts`.
`isBarterable` (`src/sim/barter.ts`) reads it for the spring market and the trading post both. At the post firewood had
only been safe because no trader names a price for it.

## A warning at 90% of the speed limit

`npm run -s perf-headroom` runs the one-year speed test and prints its score. Above 90% of the limit it puts a finding in
`wololo queue list`, one at a time, because the gate shows no output of a step that passes. It is the gate step
`perf-headroom` and never blocks a merge for being slow; that stays with `test-perf`.

Its first runs scored 5,627 and 5,602 of 6,250, right at the line, so the first warning is already in the queue.
