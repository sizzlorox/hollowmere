# Devlog 04: every animal is an individual

**What:** BRIEF says every animal has its own state, and that deer, boar, rabbits and wolves breed, migrate and starve. Before this change the ecology kept only per-species counts (`animalPop`), so no single animal could be drawn or inspected. Now every counted animal is a real individual with an id, species, sex, age, hunger, a tile position, a home territory and a behaviour (wander / feed / flee / breed).

**Files:**
- `src/sim/ecology.ts` (793 → ~350 lines) is the orchestrator. Tree logic moved to `src/sim/ecology-trees.ts`, species population dynamics to `src/sim/animal-population.ts`, and save validation to `src/sim/ecology-state.ts`.
- `src/sim/animals.ts` holds the `Animals` class. Animals are stored struct-of-arrays (typed-array columns in `src/sim/animals-state.ts`, which also defines the save format and its validator). Spatial helpers live in `src/sim/animals-spatial.ts`: a wolf grid for flee checks, nearest-of-species, and hungriest-first selection.
- `data/sim.json` / `data/sim.d.ts` hold the tuning under `ecology.animal.individual`: steps per day, wander radius, speed, herd size, spawn radius, flee radius, maturity age, hunger and feeding rates, the migrate threshold and the breed season.

**Model:**
- The species dynamics (unchanged) decide *how many* animals are born, starve, freeze and are eaten. The individuals decide *which ones*: the hungriest starve, wolves eat the prey nearest a random wolf (the wolf's hunger resets), and newborns appear within `spawnRadius` of a mature mother of the same species. After every day the per-species individual count equals `animalPop`, and a load is rejected if they disagree.
- Animals take 8 movement steps a day and only on land; water, rivers and lakes are impassable. Herbivores within `fleeRadius` of a wolf flee. Hungry herbivores graze on grass, meadow, wild food or forest tiles, and hungry wolves stalk prey. Mature animals show `breed` in spring. The rest wander inside their home territory. A starving animal migrates: its home territory moves to new ground around it.
- Animals draw from their own xoshiro128** stream, separate from the ecology stream, so their movement never changes the population numbers.
- Save/load and the state hash: `EcologyState.animals` holds every column plus the RNG state. `setState` validates everything first, including that no animal stands on water, and applies all of it or nothing.
- Hunting API: `Ecology.removeAnimal(id)` removes a real individual and decrements the species count. A disaster's `animalLoss` removes the animals nearest the disaster. Settlement hunters do not call `removeAnimal` yet; that is queued as a gap.

**`npm run balance -- --seeds 10 --years 10`, before vs after:** the two outputs are byte-identical (`diff` is empty). 10/10 seeds survived, 0/10 reached 40+, there were 1776 council decisions, and every cause of death and disaster count matches.

**M1 animal cycles (zero settlers, seed 42, 20 years), before vs after:** identical, year by year. The individuals ride on the existing dynamics without changing them.

```
year | rabbit deer boar wolf | births deaths
1 | 109 51 89 14 | 3217 116
2 | 166 77 116 12 | 1972 141
3 | 120 65 102 11 | 2936 149
4 | 102 42 72 19 | 3094 174
5 | 140 79 110 9 | 1101 55
6 | 322 99 117 10 | 3759 271
7 | 117 59 93 12 | 2127 55
8 | 104 72 78 16 | 1803 85
9 | 90 50 83 15 | 2042 95
10 | 140 55 103 12 | 2123 157
11 | 93 51 92 13 | 2123 37
12 | 126 53 96 12 | 2163 150
13 | 110 58 101 12 | 1595 33
14 | 175 72 108 10 | 2829 148
15 | 104 54 79 16 | 3217 161
16 | 167 75 111 9 | 1676 134
17 | 104 57 92 13 | 2849 121
18 | 174 75 113 9 | 2408 154
19 | 110 56 96 14 | 3115 94
20 | 132 57 98 12 | 2070 149
```

Rabbits still swing between about 90 and 320, and wolves move against them: wolf peaks (19 in year 4, 16 in years 8 and 15) coincide with rabbit lows, and the rabbit boom in year 6 follows a wolf low (9 in year 5). No species goes extinct. The 20-year run took 39.4 s before and 43.0 s after. Both runs shared the CPU, so most of that difference is noise.

**Verified:**
- `tests/animals.test.ts` has 11 tests. Individual count equals the species population every day for two years. No animal stands on water. Same seed gives identical positions and a different seed differs. Newborns appear near a parent. Hunting removes an individual. Save round-trip continues identically. Inconsistent saves are rejected. A disaster removes nearby animals.
- Mutation check: removing the passable-tile check in `tryMove` makes "never puts an animal on water" fail.
- `tests/ecology.test.ts`, `tests/determinism.test.ts`, `tests/save.test.ts`, `tests/save-fuzz.test.ts` and `tests/disaster.test.ts` pass, and `npm run build` is green.
- The worker `getState()` (what the save and state hash cover) contains `ecology.animals`: 437 individuals at seed 7 after 3000 ticks.

**Not yet:** the worker and renderer still expose per-species counts to the UI. Streaming individuals to the renderer is the next plan step.
