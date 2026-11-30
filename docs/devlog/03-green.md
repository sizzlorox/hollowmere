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
