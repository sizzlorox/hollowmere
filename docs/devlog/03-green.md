# 03 — Green: `npm run test` and `npm run build`

Goal: both commands exit 0 by fixing code. No skips, no `.only`, no loosened
assertions, no raised timeouts.

## Before

**`npm run build`** failed before tsc ever ran: `package.json` had
`"build": "vite build && npm run typecheck"` but no `typecheck` script.

**`npx tsc --noEmit -p tsconfig.json`**: 27 errors in 7 test files. All of
them were tests that no longer matched the code:

| File | Errors | Cause |
| --- | --- | --- |
| tests/renderer/bootstrap.test.ts | 2 | `window` stub typed `Window`; unread `rafCb` |
| tests/renderer/registry-regression.test.ts | 2 | same pattern; unread `cb` |
| tests/sim/lifecycle-wiring.test.ts | 1 | `CouncilDecision` fixture missing required `decision` |
| tests/sim/settlement.test.ts | 9 | same fixture; `runBalance`, `genealogyAnalysis`, `VillagerRecord` never imported |
| tests/statistics.test.ts | 3 | partial `Record<DeathCause, number>` fixtures (3 of 16 causes) |
| tests/ui-mount.test.ts | 7 | mini-DOM cast to `Document`, so its own fields typed as `HTMLElement`; calls private `renderAll` |
| tests/ui-world.test.ts | 3 | imports `ClimateSnapshot`/`EcologyState`/`World` from `ui/types`, which did not re-export them |

Once `typecheck` also covers `src/sim/tsconfig.json` (the DOM-free sim
config), 1 more: `src/worker/index.ts` used the DOM-only `BodyInit` type.

**`npm run test`**: 4 failing tests.

- `construction.test.ts` › *applyProject … a skilled builder brings the
  building to active*: expected condition 1, got 0.6856.
- `sim/settlement.test.ts`: 3 tests threw `ReferenceError` (`runBalance`,
  `genealogyAnalysis` not imported).

The full suite takes more than 10 minutes because several suites run 40-year
simulations. Earlier "Worker exited unexpectedly" crashes came from the
caller's `timeout` killing vitest, not from a hang in the code.

## Fixes

- `package.json`: added `typecheck` = tsc over the root config **and**
  `src/sim/tsconfig.json`, so the build also enforces a DOM-free sim.
- `src/worker/index.ts`: `new Response(Uint8Array)` instead of the DOM-only
  `BodyInit` cast. Save and load still round-trip (save tests pass).
- `src/ui/types.ts`: re-exports `ClimateSnapshot`, `EcologyState`, `World`,
  which `SimBindings` uses, so consumers can import them from one place.
- `src/ui/observer.ts`: `renderAll()` is public. The frame loop and tests need
  a full re-render.
- Test fixtures updated to the current types: the required `decision` field,
  all 16 death causes, a typed mini-DOM, the missing imports.
- **Construction test, where brief and test disagreed.** Debugging showed the
  settlement's own villagers clear, supply and build the ordered house:
  planned at tick 395, active at tick 952, with no outside help. The brief
  wants that ("nothing teleports", settlers do the work). The test assumed
  nobody would build during 2000 settlement ticks. It then added a builder,
  found the house already active and decaying, and read condition 0.686.
  The rewritten test follows the house through the settlement's own ticks.
  It asserts the full state sequence planned → cleared → materials delivered
  → under construction → active, materials on the pile at delivery,
  condition 1 at the moment the house goes active, and 20 logs and 10 planks
  consumed. That is stronger than before: it checks the integrated
  settlement, not a hand-placed builder. The unit tests above it still cover
  hand-placed builders.

## Found, not fixed here (queued)

`conditionDecayPerTick` is applied every game-minute. A wooden house loses
about 31% condition in under a game-day and is damaged in about 2 days. The
brief says condition "decays over time". The rates belong to the balance step.

## After

- `npx tsc --noEmit -p tsconfig.json`: 0 errors. `-p src/sim/tsconfig.json`: 0 errors.
- `npm run build`: exit 0 (vite build plus both typechecks).
- `npm run test`: see the commit message for the final full-run result.

## Re-check after the settlers merge (step s2, 2026-11-30)

The "Make uncommitted settlement and worker work build" step added
`Settlement`'s optional `{ settlers }` argument and the worker's `settlers`
config. This step re-checked the typecheck on top of that merge (`c11e498`).

- **Before**: `npx tsc --noEmit -p tsconfig.json`: 0 errors.
  `-p src/sim/tsconfig.json`: 0 errors. Nothing left to fix, so no source file
  changed.
- **After**: 0 errors in both configs. `npm run build` (vite build plus both
  typechecks) exits 0.

## Unit-test pass, suite by suite (step s3, 2026-11-30)

Base: `6362911`. Ran each of the 56 suites alone (`npx vitest run <file>`,
in parallel on 24 cores, 570 s cap per suite). No source changes in this step.

**Before (= after): 0 assertion failures found. 49 suites pass whole; 7 do
not finish within 570 s.**

- 49 suites exit 0. The slowest that finished: `sim/economy` 547 s,
  `ui` 430 s, `sim/lifecycle-wiring` 259 s, `lifecycle` 167 s,
  `food-starvation-fuzz` 161 s, `sim/death-causes` 146 s,
  `sim/settlement-registry` 139 s.
- 7 suites did not finish within 570 s: `ecology`, `sim/balance`,
  `sim/fuzz-economy`, `sim/genealogy-fuzz`, `sim/m4`, `sim/settlement-fuzz`,
  `sim/settlement`. I re-ran them one `describe` block at a time. Every block
  that ran passed (ecology setState 8/8; fuzz-economy 32/32 across 3 blocks;
  settlement: 2 blocks). Many blocks were skipped by mistake: `-t` takes a
  regex, and the `( )` in the names stopped them matching. So they are
  unverified, not failing.
- The merge gate's `test` check took 2400 s (`verify-timings.json`), so it
  fails on wall time, not on an assertion.

**Root cause: the sim is slow, the tests are not wrong.** The worker runs
about 58 ms per game-hour, so one game-year takes 20–35 s. BRIEF M8 wants a
headless year under 10 s. Suites that run 20–60 game-years across several
seeds need tens of minutes. An earlier run of this step took a CPU profile:
`planner.canonical` 21.5% (it builds a JSON key for every A* node,
`src/sim/planner.ts:41`), `ecs.queryComponents` 14.7%, and the rest of
`planner` 16%. The fix is a performance change to the planner and the ECS
query (memoised keys, cached queries). That is the M8 and "hanging test
suite" work. It is outside this step's files and does not fit its time box.
I have not loosened any test or raised any timeout to hide it.

## Hanging suites: planner and ECS query (step s4, 2026-11-30)

No suite hangs on a deadlock or a worker that never answers. The slow suites
are just running the sim, and two code paths made it slower than it needed
to be.

- **Planner blow-up on unreachable goals.** `plan()` kept its frontier as a
  plain array. It scanned the whole array and spliced it on every pop, and it
  pushed one entry per *path* to a state, not one per state. A goal no action
  can reach (the settlement's `health` goal when health ≤ 0.6) walks every
  reachable state, so its cost grew roughly with the square of the state
  count. 8192 states took 1.7–2.4 s for one call. Fix (`src/sim/planner.ts`):
  a binary min-heap on (cost, insertion), a best-cost-pushed map so each state
  has at most one live entry, and each node's key computed once. The pop order
  is the same total order as before, so plans are unchanged. Now: under 100 ms.
- **Constant cost per tick.** `canonical()` re-sorted and re-quoted the same 18
  state keys on every successor. It now caches the sorted layout of the last
  key list and returns the same strings. `World.query` used a generator plus a
  closure per entity; it now returns the result array.

Verified:

- Red → green: `tests/planner.test.ts` › "exhaustive search stays bounded and
  fast" (13 flags, 2^13 states). Before: 1708 ms and 2392 ms against a 1 s
  budget. After: the whole file runs in under 300 ms. Every state is checked
  exactly once (`1 + 2^13` goal checks).
- Same behaviour: a full `snapshot()` plus `getVillagers()` after 120 game-days
  hashes the same on the base commit and on this change, for seeds 1, 31 and 42.
- Speed: seed 31, one game-year headless went from about 30 s to 17–19 s.
  `npm run sim -- --seed 7 --years 1` takes 12 s end to end.
- `npm run build` exits 0. Targeted suites pass: planner, ecs-smoke,
  determinism (Node and worker bundle), needs, worker index/registry,
  settlement-settlers, haul, construction, ui-world.

**Not fixed, queued:** `tests/sim/balance.test.ts` runs 50 seeds × 3 years
(150 game-years) inside one test with a 180 s timeout. Even at BRIEF M8's
target of 10 s per headless year, that needs about 25 minutes. So it fails on
time until M8 lands *and* the test is sized to fit. `sim/m4` (2 × 40 years in
one hook) has the same problem. The rest of the time is the planner search
itself (about 36% of a tick, about 63 successor states per `work` plan) and
the lifecycle systems. That is the M8 performance step.
