---
name: learned-throwaway-fuzz-test-with-vitest-a001a5e9
description: Throwaway fuzz test with vitest (learned by wololo from repeated agent work)
disable-model-invocation: true
---

# Throwaway fuzz test with vitest

Fuzz a function with a temporary vitest file. 1) Create tests/zz-fuzz-tmp.test.ts with the Write tool, not a shell heredoc. Import the function under test, loop over seeded random inputs (about 1000 iterations is enough), and assert an invariant that can fail. Do not restate the implementation as the expected value. 2) Run only that file: npx vitest run tests/zz-fuzz-tmp.test.ts 2>&1 | tail -40. The pipe hides vitest's exit code, so read the Tests summary line: any failed count means red. 3) On failure, print the failing input, fix the code (never the invariant), and re-run. 4) If the fuzz finds a real bug, add a permanent regression test in the matching test file (TDD red first). Then delete tests/zz-fuzz-tmp.test.ts before finishing. Never commit it.
