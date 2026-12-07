---
name: learned-editing-data-sim-d-ts-and-data-sim-json--3093d719
description: Editing data/sim.d.ts and data/sim.json as a pair (learned by wololo from repeated agent work)
disable-model-invocation: true
---

# Editing data/sim.d.ts and data/sim.json as a pair

data/sim.d.ts is the schema for data/sim.json. Change them together, never one alone.

1. Read data/sim.d.ts first. Note the field type, units and doc comment (/** ... */) for every field you touch.
2. Change values in data/sim.json with the Edit tool on exact lines. Do not rewrite the file, and do not use sed, heredocs or scripts to write it.
3. Adding or renaming a field: edit the interface in sim.d.ts and the matching key in sim.json in the same change. Keep the doc comment accurate.
4. Changing a value only: leave sim.d.ts alone. If the value conflicts with its type or units, fix the value, not the type.
5. Array lengths must match the schema. Seasons and seasonTemperatureMin/Max have 4 entries, one per season.
6. Check: node -e "JSON.parse(require('fs').readFileSync('data/sim.json','utf8'))" must exit 0. Then run wololo verify.
7. Do not edit tests to fit new numbers.
