---
name: learned-editing-data-sim-json-safely-250dd63c
description: Editing data/sim.json safely (learned by wololo from repeated agent work)
disable-model-invocation: true
---

# Editing data/sim.json safely

data/sim.json is hand-edited simulation data (calendar, seasons, climate arrays), not generated. Its schema is data/sim.d.ts: read that first to learn the field types and units before changing values.

Read the file once, then change it with the Edit tool on exact lines. Do not rewrite the whole file or use a shell/sed/heredoc script to write it.

Keep array lengths matching the schema: seasons and seasonTemperatureMin/Max have 4 entries, one per season.

After the edit, run: node -e "JSON.parse(require('fs').readFileSync('data/sim.json','utf8'))" and confirm it exits 0. Then run wololo verify.

Do not change data/sim.d.ts or tests to fit a new value. If a value conflicts with the type, fix the value.
