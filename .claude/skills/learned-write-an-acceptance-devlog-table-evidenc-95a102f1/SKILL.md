---
name: learned-write-an-acceptance-devlog-table-evidenc-95a102f1
description: Write an acceptance devlog: table, evidence, verdicts (learned by wololo from repeated agent work)
disable-model-invocation: true
---

# Write an acceptance devlog: table, evidence, verdicts

Acceptance devlogs (docs/devlog/N-acceptance-mA-mB.md) follow the format of 21 and 22: a results table with one row per BRIEF criterion (Criterion | Verdict | Evidence), then a section on what the balance report prints, then the numbered bugs found.

Steps:
1. Read the previous acceptance doc and the BRIEF criteria for these milestones. Reuse its table shape; do not invent columns.
2. Take every number from run output (out/*.txt or npm run balance), never from memory. Name the output file in the Evidence column.
3. Verdicts: PASS, PASS on X of N seeds (state the gate, e.g. needs all), 9 of 10, or not evidenced when no run measured it. Never round a failure into a pass. Bold the verdict.
4. State the run size used, and why a full run was or was not done.
5. Link the previous acceptance doc, and number the bugs found this round.

Pitfalls: do not change code, data or tests to make a verdict pass. After editing, re-check each number against its output file.
