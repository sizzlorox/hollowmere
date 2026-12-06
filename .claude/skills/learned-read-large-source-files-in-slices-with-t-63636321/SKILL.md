---
name: learned-read-large-source-files-in-slices-with-t-63636321
description: Read large source files in slices with the Read tool (learned by wololo from repeated agent work)
disable-model-invocation: true
---

# Read large source files in slices with the Read tool

src/sim/settlement.ts is about 2340 lines. Do not page through it with `sed -n N,Np` in Bash. Use the Read tool with `offset` (first line, 0-based per the tool schema) and `limit` (line count), for example offset 1200, limit 150.

Steps:
1. Find the anchor first with Grep (`pattern`, `output_mode: content`, `-n`), then Read a window of 80-150 lines around it.
2. Read again only for the next window you need. Do not reread a range you already have in context.
3. Read the whole file only when you need all of it. Set `allow_large` only in that case.

Why: Read returns numbered lines in the same format you need for an Edit. Bash sed output has no structure, and agents that re-run sed on the same range waste turns. Edit with the editing tool, not sed or heredocs.
