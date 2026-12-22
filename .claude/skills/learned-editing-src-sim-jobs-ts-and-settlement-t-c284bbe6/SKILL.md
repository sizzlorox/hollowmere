---
name: learned-editing-src-sim-jobs-ts-and-settlement-t-c284bbe6
description: Editing src/sim/jobs.ts and settlement.ts (learned by wololo from repeated agent work)
disable-model-invocation: true
---

# Editing src/sim/jobs.ts and settlement.ts

Edit sim code with the Edit tool only, never sed, heredocs or scripts that write strings (they drop backslashes).

settlement.ts is ~3500 lines: change it in place with small edits, and put new logic in its own file in src/sim/ instead of growing it.

After each edit:
1. npm run typecheck (checks both tsconfig.json and src/sim/tsconfig.json).
2. npx vitest run tests/<matching>.test.ts, e.g. tests/construction.test.ts or the test that names the job or settlement behaviour you changed. Add a failing test first (TDD).
3. npx vitest run tests/determinism.test.ts. Sim changes can shift seeded output.

Then run wololo verify. Merge only when wololo gate exits 0. Never loosen a test to pass.
