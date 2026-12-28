---
name: learned-add-a-sim-state-field-and-save-it-town-t-72cfe2f6
description: Add a sim state field and save it (town-types, town.ts) (learned by wololo from repeated agent work)
disable-model-invocation: true
---

# Add a sim state field and save it (town-types, town.ts)

Adding state to the settlement touches two files in order. 1) src/sim/town-types.ts: add the field to SimState (with a doc comment) and give it a default in foundingState(). If it is a system's own state, expose it through a SavedPart (key unique, never a WorldState key). 2) src/sim/town.ts: wire it through save and load. take() returns plain data that shares nothing with the live system; read(saved) treats undefined as an old save, returns a restore step, and throws RangeError on bad data without changing anything. Name villagers by genealogy id in saved data. Old saves must still load: add or extend a save-compat test that loads a pre-change save. Then run `wololo verify`; merge only when `wololo gate` exits 0. Do not weaken save validation to get green.
