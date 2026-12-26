---
name: learned-editing-store-rooms-and-the-storehouse-h-3740f8df
description: Editing store rooms and the storehouse haul system (learned by wololo from repeated agent work)
disable-model-invocation: true
---

# Editing store rooms and the storehouse haul system

Covers src/sim/store-rooms.ts and src/sim/systems/stores.ts together; they are one feature. Read the header of each first. store-rooms.ts owns capacity, placement and open/close of storage buildings (StoreRooms, a GoodsKeeper). systems/stores.ts runs on the hour: it opens finished stores, and by day sends a few fit villagers (FIT = 0.5 on hunger, thirst, cold, tiredness) to haul yard goods to cellars (rot-prone goods first) and then to storehouses. Haul bookkeeping is the Underway class; keep trip and kg counts there, not in ad hoc maps. Tuning lives in data/sim.json (storeKeeping, storage); change numbers there, not in code. Never write the books from either file: only economy.ts does, through economy.keepIn / withdraw / putBack (see the books skill). Edit with the editing tool, then run `wololo check` and `npm test`. Pitfalls: test a full yard, a full store and a store destroyed with goods inside (destroyContents must withdraw from the economy). Keep yard-first ordering intact.
