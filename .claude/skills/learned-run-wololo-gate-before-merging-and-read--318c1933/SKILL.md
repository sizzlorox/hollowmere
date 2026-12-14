---
name: learned-run-wololo-gate-before-merging-and-read--318c1933
description: Run wololo gate before merging and read its failures (learned by wololo from repeated agent work)
disable-model-invocation: true
---

# Run wololo gate before merging and read its failures

Before any merge, run the gate: call mcp__wololo__wololo_gate with {} (or run `wololo gate` in the shell). Merge only when it exits 0. If it fails, read the failing step in the output and fix the code. Never weaken a test, rule or rubric to get green. Before the gate or a stop, check for stray node.exe processes with: powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter 'Name=''node.exe''' | Select-Object ProcessId, CommandLine". Inspect the command lines first. Do not stop processes you did not start; if one looks like it belongs to another agent or worktree, report it to the human. Record progress with task note and task done only after the gate is green.
