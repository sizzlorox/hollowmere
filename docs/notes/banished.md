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
- **All tuning in data files.** Every tuning number lives in a data file, never hard-coded, so balancing needs no code changes. The brief asks for JSON5 files under `data/`; the code keeps it all in one file, `data/sim.json` (typed by `data/sim.d.ts`). Same rule, different extension.

## 4. What Banished-style loops teach

The genre is a set of feedback loops with delays in them. A town dies when a loop runs away
before the delay catches up. Each subsection names the lesson, then where Hollowmere models it
and what the balance runs showed. Key names are in `data/sim.json`.

### 4.1 The food loop

- **Lesson: food is a stock with a seasonal inflow and a constant outflow.** Fields only produce
  in the growing season, mouths eat every day. The buffer you carry into winter decides who lives.
  A town that is "fine" in August can be doomed by February.
- **Lesson: variety and storage matter, not just calories.** Spoilage eats a big harvest that
  sits in the wrong store. A diet of one food slowly harms health.
- **In Hollowmere:** fields follow planting windows and growing degree-days (`agriculture`);
  items spoil per season and keep longer in cold storage (`items`, `storage.cellar`); the
  settlement eats `settlement.foodPerPersonPerDay` and rations when stock runs low
  (`settlement.rationSafeShare`). An unfed villager dies after about
  `settlement.starvationGraceDays` (`src/sim/settlement.ts`).
- **Measured:** famine on its own limited itself. The dead stopped eating and the survivors had
  every crop to themselves, so no town ever collapsed. It took a worker-shortage spiral to make
  some towns actually collapse ([devlog 28](../devlog/28-acceptance-m6-collapse.md)).

### 4.2 The winter loop

- **Lesson: winter is a deadline the town can see coming.** Firewood, warm clothes and stored
  food all have to be ready *before* the cold, because nothing grows and building stops in the
  deep winter. Running out of firewood in midwinter is the classic early death.
- **Lesson: the deadline must be visible.** A player in the genre reads the stock bars. Here
  the Council has to read them, so the forecast has to look far enough ahead.
- **In Hollowmere:** temperature follows a seasonal curve with cold snaps (`climate`). Warmth
  decays daily, and a home hearth with firewood and clothing offsets the cold (`needs`,
  `src/sim/needs.ts`). Winter adds its own death chance
  (`settlement.winterDeathChancePerTick`). The Council forecasts `council.forecastHorizonMonths`
  ahead (`src/sim/council.ts`).
- **Measured:** M2 (8 settlers survive the first winter in at least 70% of seeds) passes 12 of 12
  seeds ([devlog 30](../devlog/30-m3-growth.md)). It only held up once the Council ordered
  shelter, food and firewood before luxuries. Before that it ordered a bakery with no flour in
  month one ([devlog 34](../devlog/34-council-survival-order.md)).

### 4.3 The population loop

- **Lesson: people are the only real resource, and they arrive late.** A child born today eats
  for over a decade before working. Growth lags its cost, so a baby boom right before a bad
  harvest kills the town.
- **Lesson: the age pyramid is a time bomb.** A founder cohort all ages together, so a town
  with no births in its second decade loses its workforce in its fourth.
- **Lesson: housing gates births, and immigrants are a gamble.** New families need a free house.
  Newcomers bring skills, and sometimes disease.
- **In Hollowmere:** each villager runs the full life cycle (`lifecycle`,
  `src/sim/lifecycle.ts`). Conception scales with food reserve, so a hungry town has fewer
  babies (`lifecycle.fullFertilityFoodDays`). Migrants are admitted only when housing and
  `migrant.foodReserveDays` of food allow it (`src/sim/migrant-intake.ts`), and they can carry
  disease (`migrant.diseaseChance`).
- **Measured:** M3 growth failed (3 of 12 seeds reached 40) until admitted migrants became real
  villagers. After that, 12 of 12 did ([devlog 30](../devlog/30-m3-growth.md)). Birth spacing
  fixed the M4 life-expectancy outliers ([devlog 32](../devlog/32-m4-birth-spacing.md)).

### 4.4 The job assignment loop

- **Lesson: labour allocation is the real steering wheel.** In the genre the player moves
  workers between farmer, woodcutter, builder. Too many builders in autumn and the harvest
  rots in the field.
- **Lesson: walking is work.** A worker who lives far from the job spends the day walking.
  Where homes, stores and workplaces are placed is a labour decision.
- **Lesson: survival comes before duty.** A cold, hungry worker fetches food and firewood first.
  The real workforce is always smaller than the headcount.
- **In Hollowmere there is no player and no job slots.** The brief asks for an emergent labour
  market instead. The Council's orders (building sites) are the top demand, every finished
  workplace posts jobs, and villagers choose by skill and distance from home. Children do not
  work (`src/sim/jobs.ts`). Children and elders still help with the harvest at part strength,
  and a famine cuts everyone's output (`settlement.harvestLabour`). That cut is the spiral
  behind the collapses in devlog 28.
- **Measured:** an early bug left villagers idle with "Work: none" from year 1, so the town had
  people and no labour. The job assignment fix is what made the food and winter loops above
  work at all.

### 4.5 The lesson across all four

The loops couple. Hunger cuts labour, less labour means a smaller harvest, and a smaller
harvest means more hunger. Winter turns a slow decline into deaths. Deaths cost grief and mood
(`mood`). A town in the genre is judged by whether it *recovers* from a spiral, not whether it
avoids one. That is the brief's "hard but fair frontier", and M6's acceptance (some towns
collapse, some recover) tests exactly this.

## 5. Verification gate

- `test -f docs/notes/banished.md` must pass at all times. This file is created first and never removed.
