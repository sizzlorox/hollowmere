---
name: learned-run-check-pace-without-losing-its-exit-c-4145cedc
description: Run check-pace without losing its exit code (learned by wololo from repeated agent work)
disable-model-invocation: true
---

# Run check-pace without losing its exit code

Run `node node .wololo/learned/run-check-pace-without-losing-its-exit-c-4145cedc/run.mjs` (extra flags pass through, e.g. `--at 0:8,200:10`) instead of `npm run check-pace ... | tail`. It prints the per-date check-pace lines and any FAIL reasons, keeps the full log in out/check-pace.log, and exits with check-pace's own status: 0 = every date passes, 1 = a date failed. The pipe through tail hid that status and could cut off the FAIL lines.
