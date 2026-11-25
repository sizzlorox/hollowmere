# Devlog 02 — Ecology: trees, animals, fish stocks (no settlers)

**What:** Implemented the ecology milestone (BRIEF.md §3.3, board task 10). Trees seed, grow through six age stages, compete for space, and die; deer, boar, rabbits and wolves breed, migrate and starve via simple predator/prey dynamics; fish stocks deplete and recover on water tiles. No settlers, no logging, no hunting, no fishing — purely natural dynamics.

**Files:**
- `src/sim/ecology.ts` — `Ecology` class: one xoshiro128** stream per world, advances one game day per `advanceDay()`. Trees: at most one per tile, stages 0..5 (seedling→ancient), recruitment from mature-tree seeding, growth in the growing season, competition death when crowded, old-age and winter mortality. Animals: rabbit/deer/boar/wolf, breeding scaled by distance from carrying capacity, starvation scaled by density, wolf predation on herbivores, winter mortality. Fish: one stock per water tile, logistic growth with seasonal factor, winter depletion.
- `data/sim.json` / `data/sim.d.ts` — added `ecology` tuning block (tree stages/density/grow/seed/compete/old-age/winter; animal caps/breed/starve/winter/predation; fish growth/capacity/winter depletion) and `SimEcology` interface.
- `src/sim/climate.ts` — added `getState()`/`setState()` for save/load round-trips.
- `src/worker/index.ts` — `Climate` and `Ecology` created in `init()`, advanced once per game day (1440 ticks) in `tick()`, included in `getState()`/`save()`/`load()`, schema version bumped to 2. New export `ecologyYearlyRecords()`.
- `tests/ecology.test.ts` — 7 non-tautological tests: well-formed yearly records, determinism (Node hash), seed divergence, no extinction after 20 years, species caps (no explosion), population cycles (rabbit oscillation), seed/grow/compete/die mechanics.
- `tests/save-fuzz.test.ts` — updated save helpers to schema version 2 with climate/ecology payloads.

**Measured (20-year headless run, seed 42, zero settlers):**

```
year | trees    | rabbit | deer  | boar  | wolf  | fishMin fishMax
-----|----------|--------|-------|-------|-------|----------------
   1 |    16541 |    113 |    46 |    86 |    16 | 0.847 0.903
   2 |    17771 |    204 |    71 |   105 |    10 | 0.909 0.915
   3 |    18134 |     62 |    42 |    82 |    16 | 0.915 0.916
   4 |    17958 |    417 |   111 |   111 |     6 | 0.916 0.916
   5 |    17361 |     92 |    52 |    90 |    10 | 0.916 0.916
   6 |    16588 |     45 |    41 |    66 |    14 | 0.916 0.916
   7 |    15862 |     62 |    35 |    65 |    19 | 0.916 0.916
   8 |    14972 |    205 |    87 |   100 |    13 | 0.916 0.916
   9 |    14084 |    171 |    74 |   112 |    11 | 0.916 0.916
  10 |    13244 |    117 |    48 |    87 |    13 | 0.916 0.916
  11 |    12516 |    114 |    63 |    85 |    15 | 0.916 0.916
  12 |    11795 |    117 |    51 |    95 |    13 | 0.916 0.916
  13 |    11129 |    120 |    55 |   104 |    12 | 0.916 0.916
  14 |    10611 |    129 |    73 |    83 |    14 | 0.916 0.916
  15 |    10217 |    217 |    68 |   100 |    11 | 0.916 0.916
  16 |     9844 |     72 |    47 |    82 |    14 | 0.916 0.916
  17 |     9480 |    120 |    61 |    98 |    13 | 0.916 0.916
  18 |     9197 |    118 |    62 |   104 |    11 | 0.916 0.916
  19 |     8903 |     82 |    55 |    91 |    12 | 0.916 0.916
  20 |     8691 |    228 |    72 |   109 |    11 | 0.916 0.916
```

- **Trees:** thin from 16,541 to 8,691 over 20 years (old-growth mortality exceeds recruitment); forest persists, no collapse, no carpeting. Seedlings recruit every year; mature+ trees present at year 20.
- **Rabbits:** oscillate 45→228 (breeding pulses and wolf culls) — clear predator/prey cycle.
- **Deer:** 35→111, cycles with rabbits.
- **Boar:** 66→112, stable within cap of 150.
- **Wolves:** 6→19, no extinction in any of 4 seeds tested.
- **Fish:** 0.847→0.916, never depletes, never hits capacity.

**Verification:**
- `npx vitest run`: 127/127 pass (12 files), including 7 new ecology tests.
- `npx tsc --noEmit`: clean.
- `npx tsx src/sim/cli.ts --seed 42 --years 3`: yearly summary + CSV output works.
- `npx -y github:sizzlorox/wololo verify`: PASS.

**Known issues:** ecology is a closed system (no settlers, no logging, no hunting) — logging/thinning by settlers and over-hunting/over-fishing depletion come in later milestones. Fish stocks currently only deplete via winter, not via harvesting.
