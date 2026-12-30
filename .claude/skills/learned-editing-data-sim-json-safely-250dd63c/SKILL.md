---
name: learned-editing-data-sim-json-safely-250dd63c
description: Editing data/sim.json safely (learned by wololo from repeated agent work)
disable-model-invocation: true
---

# Editing data/sim.json safely

The game's numbers live in data/tuning.d, one hand-edited file per piece (data/tuning.d/README.md); data/tuning.ts merges them with data/sim.json, which holds only what the pieces share. New numbers go in your piece's own file plus its line in data/tuning.d/index.ts, never in data/sim.json. To change a value, find the one file that has it: grep -r <name> data. Shared types and units are in data/sim.d.ts.

Change a file with the Edit tool on exact lines. Do not rewrite the whole file or use a shell/sed/heredoc script to write it.

Keep array lengths matching the schema: seasons and seasonTemperatureMin/Max have 4 entries, one per season.

After the edit, run: npx vitest run tests/sim/tuning-registry.test.ts. Then run wololo verify.

Do not change data/sim.d.ts or tests to fit a new value. If a value conflicts with the type, fix the value.
