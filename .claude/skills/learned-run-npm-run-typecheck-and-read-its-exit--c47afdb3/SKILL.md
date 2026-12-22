---
name: learned-run-npm-run-typecheck-and-read-its-exit--c47afdb3
description: Run npm run typecheck and read its exit code (learned by wololo from repeated agent work)
disable-model-invocation: true
---

# Run npm run typecheck and read its exit code

Typecheck is two tsc passes chained with && in package.json (root tsconfig.json, then src/sim/tsconfig.json). Run `npm run typecheck` once and keep its exit code. Do not rely on `npm run typecheck 2>&1 | tail -N`: the pipe hides the exit status, and the second pass never runs if the first fails. If you need a short view, capture the full output to a file first (`npm run typecheck > typecheck.log 2>&1; echo $?`), then read the last ~40 lines of that file. A non-zero exit means the typecheck failed, even when the tail looks clean. Fix the errors at their file:line, then rerun. Do not add @ts-ignore or loosen tsconfig to get green.
