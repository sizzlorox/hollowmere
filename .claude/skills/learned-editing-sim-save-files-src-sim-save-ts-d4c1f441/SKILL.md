---
name: learned-editing-sim-save-files-src-sim-save-ts-d4c1f441
description: Editing sim save files (src/sim/*-save.ts) (learned by wololo from repeated agent work)
disable-model-invocation: true
---

# Editing sim save files (src/sim/*-save.ts)

Saves are read from untrusted input. Each read*Save/readWorld validates every field and refuses bad data with fail(...) naming the field.

world-save.ts: a new component class must be added to COMPONENTS, or snapshotWorld throws. readWorld refuses any component name not in COMPONENTS. checkFields requires each saved field to match the kind of the blank component's field. Use a read(fields, typeAt) hook to check or upgrade fields, and blank for constructor args. Reuse the shared checks (savedHaulKind/savedHaulProblem, savedStackProblem, savedLoadProblem) rather than hand-rolling. Save positions, never entity ids.

construction-save.ts: same shared helpers, plus STORAGE and BUILDING_TYPES for registry names.

Tests to update: tests/save-live-state.test.ts walks every live field; an unlisted derived field fails by name unless added to DERIVED with a reason. Add a case to its 'rejects ... by name' table for each new check. Keep older saves loading: tests/save-older-versions.test.ts. Fuzz: tests/save-fuzz.test.ts, tests/sim/fuzz-economy.test.ts.

Verify: wololo verify, then those tests. Never weaken a refusal test to make a load pass.
