---
name: learned-run-tests-perf-test-ts-alone-and-print-a-066cf88f
description: Run tests/perf.test.ts alone and print a CPU verdict (learned by wololo from repeated agent work)
disable-model-invocation: true
---

# Run tests/perf.test.ts alone and print a CPU verdict

Run `node node .wololo/learned/run-tests-perf-test-ts-alone-and-print-a-066cf88f/run.mjs` from the repo root to run tests/perf.test.ts alone. It prints PASS or FAIL with the CPU seconds against the 10 s budget, and the last lines of output on FAIL. A FAIL near 10 s is usually load noise from parallel runs: re-run this alone before profiling, and never edit the budget or the test.
