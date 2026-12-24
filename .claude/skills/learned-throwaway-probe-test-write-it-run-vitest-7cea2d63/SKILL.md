---
name: learned-throwaway-probe-test-write-it-run-vitest-7cea2d63
description: Throwaway probe test: write it, run vitest, tail output (learned by wololo from repeated agent work)
disable-model-invocation: true
---

# Throwaway probe test: write it, run vitest, tail output

Probing behaviour with a throwaway test. Write tests/zz-probe.test.ts with the editing tool, not a shell heredoc. Give it an assertion that would fail if the behaviour were wrong; no expect(true). Then run `npx vitest run tests/zz-probe.test.ts 2>&1 | tail -40`. The trigger's `N>&N` is a placeholder for `2>&1`, and tail takes a line count. Read the last lines: 'Tests N passed' is the answer. A failure shows expected vs received, which is the finding. If nothing ran, check the path and that vitest 2.1.9 is in devDependencies. When done, delete tests/zz-probe.test.ts and keep it out of commits. Do not add it to the gate or to .wololo rules.
