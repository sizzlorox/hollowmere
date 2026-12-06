---
name: learned-find-src-files-and-their-tests-without-r-63152f4f
description: Find src files and their tests without repeated grep (learned by wololo from repeated agent work)
disable-model-invocation: true
---

# Find src files and their tests without repeated grep

Locate code by file name, not content grep: use Glob (src/**/*.ts, tests/**/*.test.ts). Source is under src/sim (simulation), src/renderer (pixi), src/ui, src/worker. Tests are under tests/, mostly flat, some in tests/sim, tests/renderer, tests/worker.

To find the test for src/X/name.ts, glob tests/**/name.test.ts and tests/**/name-fuzz.test.ts. The layout is not fully mirrored (src/sim/haul.ts is tested by tests/haul.test.ts), so match by basename.

Run one test file with: npx vitest run tests/<path>.test.ts. Run the suite with npm test. Typecheck with npm run typecheck. Only grep when you need a symbol's usages inside src; keep the pattern narrow.

Pitfall: npm test is slow and fails on wall time, not assertions. Run single files while iterating.
