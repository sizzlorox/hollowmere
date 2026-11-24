# Genre research notes: Banished-style conventions vs. Hollowmere

This file is the project's verify gate. It must exist after every step and is never removed.
Verified by: `test -f docs/notes/banished.md`

Source of truth for the design: `BRIEF.md` (project root). Hollowmere is a slow-growth
survival city-builder in the Banished tradition. It is **not a recreation of Banished**;
genre mechanics are borrowed only, with original names, buildings, art, UI and setting.

## 1. Banished-style conventions we keep

| Convention | What it means for Hollowmere |
|---|---|
| **No money inside the town** | There is no currency. The economy is pure barter and stock: logs, firewood, grain, tools, clothing, food, etc. exist as physical items that must be hauled and stored. The only external economy is travelling traders who barter at the trading post. |
| **Population is the core resource** | Settlers are the town's labour. Every action — hauling, building, farming, cutting wood — is performed by a person (or a cart once built). Nothing teleports. Growth (births, immigration) is the only way to expand capacity; deaths shrink it. |
| **Harsh winters** | A seasonal calendar (12 months × 30 days, 4 seasons) with temperature that varies by season and day. Winter demands firewood for hearths, stored food, warm clothing, and shelter. Unprepared towns lose citizens to cold, starvation and illness. |
| **Life-cycled citizens** | Each villager has a full life arc: birth, infancy, childhood, adulthood, courtship, marriage, pregnancy (needs a free house), old age, death. Deaths from age, disease, starvation, cold, accidents or wildlife are buried; grief is personal and lasting; a missing burial ground lowers mood. |

## 2. How Hollowmere diverges from Banished

- **Original names, buildings, art and UI.** No Banished building names or asset styles are reused. The starting set (tent, wooden house, stone house, stockpile yard, storehouse, cellar/barn, woodcutter, forester, quarry/mine, fields, orchard, pasture, hunter's lodge, fisher's hut, forager's hut, mill/bakery, smokehouse, smithy, tailor, potter, herbalist/healer, well, school, chapel/gathering hall, burial ground, trading post, town board, roads, bridges) is Hollowmere's own design.
- **A self-playing Council AI.** There is no human player. A separate Council system assesses resources (N-month forecasts), prioritises a ranked problem list, acts (choose projects, choose sites by tile scoring, lay roads), and logs every decision with reasons in an explainable chronicle. Council personalities come from elected elders' traits, so different seeds play out differently. It is deliberately imperfect (planning budget per month, only town-board knowledge, can make and recover from mistakes).
- **Emergent ecology, never scripted.** Trees seed, grow through age stages, compete and die; old-growth forest returns over decades. Deer, boar, rabbits and wolves breed, migrate and starve under simple predator/prey dynamics. Over-hunting and over-fishing deplete local stocks. Interesting stories (a hard winter, a plague, a forest logged bare, a recovery) must come out of the rules, not scripts.
- **2.5D isometric rendering.** 2:1 dimetric projection (proposal: 64×32 diamond floor tiles), depth sorting by world foot position, day/night lighting tint, seasonal palettes, weather particles, smoke from chimneys, fire effects, visibly growing crops and ageing trees, 8-direction character sprites, pan/zoom/follow camera, visible-chunk rendering with sprite batching.

## 3. Hard constraints from BRIEF.md (non-negotiable)

- **Deterministic seeded simulation.** One seeded PRNG stream per system, a fixed tick (1 tick = 1 game-minute), no `Math.random`, no `Date.now()`, no iteration-order dependence. The same seed must produce the same history. A determinism test enforces this (identical state hash after 10,000 ticks, Node + worker).
- **ECS architecture.** bitECS or a hand-rolled struct-of-arrays. Target: 500 villagers plus 5,000 animals, plants and items at 60 fps rendering, and 1 game-year in under 10 s headless.
- **Simulation in a Web Worker with no DOM.** The simulation is pure TypeScript with no DOM access, so the same code runs headless in Node for tests and fast-forward balancing. The worker sends compact snapshots/diffs to the main thread; the renderer interpolates between ticks.
- **All tuning in data files.** Every tuning number lives in `data/*.json5`, never hard-coded, so balancing needs no code changes.

## 4. Verification gate

- `test -f docs/notes/banished.md` must pass at all times. This file is created first and never removed.
