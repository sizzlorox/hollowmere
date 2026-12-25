---
name: learned-edit-the-well-system-and-its-tests-33129b55
description: Edit the well system and its tests (learned by wololo from repeated agent work)
disable-model-invocation: true
---

# Edit the well system and its tests

The well system is src/sim/systems/well.ts (water supply, bucket lines, fire reach) with tests in tests/sim/well.test.ts and tests/sim/well-off-grid.test.ts; bucket-line geometry is in src/sim/bucket-line.ts. Supply (wells and WaterMap) is derived, never saved: refresh() rebuilds it from the world every tick and before passingBuckets(), memoised on the layout string. Do not add a cache of live positions or entity handles outside refresh(): a save/load then reads old-world data (see save-live-state.test.ts). Look up positions on demand. Write the failing test first (red) in well.test.ts, e.g. the save/load continuity case, then change well.ts (green). A test must fail on the old code: assert a concrete tile, count or state. Off-grid wells go in well-off-grid.test.ts. Use the editing tool, not sed or heredocs. Finish with wololo verify, then wololo gate.
