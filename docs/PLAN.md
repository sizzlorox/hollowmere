# Hollowmere — PLAN.md (Step 0)

Status: design document for review. Implements `BRIEF.md` Step 0: architecture, data model,
the full simulation spec (tuned numbers included), the asset list with PixelLab tool calls and
estimated generation costs, and the milestones with acceptance tests.

This plan is the single source of truth for implementation. Every tuning number below is a
*starting value* that must live in `data/*.json5`, never hard-coded (BRIEF constraint #4).

## 0. Goals and non-goals

**Goal:** a self-playing medieval frontier settlement simulation in 2.5D isometric pixel art.
No human controls the town. A Council AI assesses, prioritises, acts and explains via a
chronicle. Interesting stories (hard winters, plagues, logged-bare forests, recoveries) must
emerge from simple rules, never be scripted.

**Non-goals (explicitly out of scope for now):** a recreation of Banished or any existing
game; money/currency inside the town; god powers in normal mode; multiplayer; real-time
networked play.

**Genre research:** [docs/notes/banished.md](notes/banished.md) lists the Banished-style
conventions we keep and how we diverge from them. It also covers what the four core loops
(food, winter, population, job assignment) teach, and where each one lives in the sim.

## 1. Architecture

The simulation is pure TypeScript with no DOM, so the same code runs in a Web Worker
(browser) and headless in Node (tests, `npm run sim`, `npm run balance`). The worker
owns the entire simulation and posts compact snapshots/diffs to the main-thread
renderer, which interpolates between ticks. The main thread never mutates sim state.
Every host founds and ticks its game through `src/sim/valley.ts` (town, land and
council), so a seed has one history; a second council or land loop is a rule violation
(`one-tick-driver`).

| Layer | Choice (pinned version) | Rationale |
|---|---|---|
| Language | TypeScript 5.6.x (strict) | BRIEF requirement |
| Build / dev server | Vite 6.x | BRIEF requirement |
| Rendering | PixiJS v8 (pixi.js@8.x, WebGL) | BRIEF requirement; 2:1 isometric, sprite batching, atlases |
| Simulation | pure TypeScript, no DOM | Runs identically in a Web Worker (browser) and headless in Node |
| ECS | hand-rolled struct-of-arrays (SoA) bitECS-style | BRIEF requirement; predictable memory, cache-friendly, easy to serialise |
| Determinism | seeded PRNG, one stream per system, fixed tick | `xoshiro256**` per system; no `Math.random`, `Date.now`, or iteration-order dependence |
| Tick | 1 tick = 1 game-minute; fixed timestep | 1440 ticks/day, 518,400 ticks/year (360-day year) |
| Tests | Vitest 2.x | BRIEF requirement |
| CLI | `npm run sim -- --seed <n> --years <n>` | headless yearly summary + CSV output |
| Balance harness | `npm run balance` | N seeds × M years headless, parallel |
| Save/load | versioned JSON + compression | BRIEF requirement |
| Tuning | `data/*.json5` | all numbers externalised |

### Process model

- **Main thread:** renderer only. Receives compact snapshots/diffs from the worker, interpolates
  between ticks, handles input (pan/zoom/click/follow), owns the UI and the observer tools.
- **Worker:** the entire simulation. No DOM. Posts snapshots to the main thread. Same source is
  run headless under Node for `npm run sim`, `npm run test` and `npm run balance`.
- **Thread boundary:** worker exposes `init(seed, config)`, `tick(n)`, `getState()`,
  `save()`, `load(bytes)`. Main thread never mutates sim state.

### Determinism rules (enforced by test)

1. One `xoshiro256**` PRNG stream per system (terrain, climate, ecology, villagers, council,
   disasters, trade, migration). Streams are seeded from the master seed at init.
2. Fixed tick: `simTime += tickDuration`; simulation never skips ticks even if the renderer
   drops frames at high speed.
3. No `Math.random`, `Date.now()`, `performance.now()` inside sim code.
4. No dependence on object property iteration order or `Set`/`Map` insertion order for sim logic.
5. Same seed → identical state hash after 10,000 ticks in both the browser worker and Node.

### Performance targets

- 500 villagers + 5,000 animals/plants/items at 60 fps rendering.
- 1 game-year in under 10 s headless.
- Pathfinding spread across ticks with a per-tick budget; HPA* on the tile grid plus flow fields
  for common destinations.

## 2. Data model (ECS)

Entities are integer IDs; components are struct-of-arrays typed arrays. Archetypes:

- **Villager:** name, sex, age, family links (parents, spouse, children), traits
  (diligence, sociability, bravery, frugality), skills (farming, woodcutting, building, hunting,
  crafting, healing, teaching), needs (hunger, thirst, warmth, rest, health, social, safety,
  purpose, mood), health/injuries/disease, memory, relationships, inventory (carried items +
  weight limit), current plan/action, home/workplace.
- **Animal:** species, age, sex, hunger, home territory, state (wander/feed/flee/breed).
- **Tree:** species, age stage, health, tile position.
- **Item (physical):** type (log, firewood, plank, charcoal, iron ore, iron, tool, clothing,
  grain, flour, bread, etc.), quantity, weight, location (tile / carrier / building), spoilage
  clock.
- **Tile:** elevation, terrain type, fertility, moisture, forest density/age, soil, resource
  deposit, improvement (road, bridge, ford).
- **Building:** footprint, state machine (planned → cleared → materials delivered → under
  construction → active → damaged → abandoned → ruin), condition, hearth firewood stock, job
  demands, output/input buffers.
- **Field / orchard / pasture:** crop, growth stage, growing-degree-days, fertility, planting
  window, livestock.
- **Council:** forecasts, ranked problem list, active projects, chronicle entries.

World state for save/load = serialised component arrays + PRNG stream states + sim clock +
version number.

## 3. Full Simulation spec

### 3.1 Time and calendar

- 1 tick = 1 game-minute. 1440 ticks/day. 30 days/month. 12 months/year = 360 days =
  518,400 ticks/year.
- 4 seasons of 3 months: Spring, Summer, Autumn, Winter.
- Day length varies by season (longer in summer, shorter in winter); day/night lighting tint.
- Daily temperature = seasonal curve + noise; cold snaps and heat waves occur.
- Precipitation and snow cover; growing-degree-days drive plant growth; frost dates vary per
  year.

### 3.2 Map (procedural, from seed, 256×256 tiles to start)

Per tile: heightmap (elevation → temperature + fertility), river/lakes, soil fertility,
moisture, forest density and age, stone/iron deposits, meadows and wild-food patches.
Rivers and lakes provide fish stocks and fresh water.

### 3.3 Ecology

- Trees seed, grow through age stages, compete for space, die. Logging thins the forest.
  Old-growth forest (herbs, mushrooms, game) returns over decades.
- Deer, boar, rabbits, wolves: breed, migrate, starve; simple predator/prey population
  dynamics.
- Over-hunting and over-fishing deplete local stocks; stocks recover slowly.

### 3.4 Villagers (autonomous agents)

State per villager as in the data model. Needs (each with decay rates and effects): hunger
(calories + variety across grain/vegetable/fruit/meat/fish/dairy/eggs/foraged), thirst,
warmth (outdoor temperature, clothing condition, home firewood), rest, health, social/family,
safety/comfort, purpose/mood.

Decision-making: utility AI + short-horizon planner (GOAP/HTN). Each "think" tick (staggered,
every few game-minutes per agent), score candidate goals from needs, job duties, time of day,
weather, family obligations, personality. Turn the chosen goal into an action plan. Re-plan on
interruptions (night, storm, fire, child in danger, broken tool). Personal survival overrides
work. No telepathy: agents know what they've seen, been told, or what's posted at the town
board; information shared via gossip at gathering places and homes.

Lifecycle: birth, infancy (high mortality without health/warmth), childhood (light chores +
school), adulthood (work, courtship, marriage by affinity/age/availability), pregnancy (needs a
free house), old age (declining capacity), death (age, disease, starvation, cold, accidents,
wildlife). Bury the dead; missing burial ground lowers mood; grief is personal and lasting.

Work: emergent labour market. Council posts job demands with priorities; villagers choose jobs
by skill, distance from home, preference and need. Everything physical is carried by people or
carts; no item teleports.

### 3.5 Economy and production (no money)

Raw resources: logs, stone, iron ore, clay, wild food, game, fish, herbs, wool, leather, milk,
eggs, honey, crops.

Processing chains (all tunable in data):
- logs → firewood, planks, charcoal
- iron ore + charcoal → iron → tools
- wool/leather → cloth/hides → clothing
- grain → flour → bread
- milk → cheese
- herbs → remedies
- clay → pottery

Tools and clothing wear out. Crops have planting windows, growth by temperature/moisture, frost
risk, harvest labour, soil depletion (crop rotation and fallow restore fertility). Orchards take
years to mature. Livestock breed, eat winter fodder, can be slaughtered or used for wool/milk/
eggs. Diseases and pests.

Storage: storehouses and barns with capacity limits; spoilage by item type and season; cold
storage slows spoilage; rats and fire can destroy stock.

Trade: travelling traders arrive by river or road, barter at the trading post; arrival weighted
by season and reputation; goods include seeds, livestock, rare tools. Only external economy.

Immigration: nomad/refugee groups ask to join; council accepts/refuses based on housing and
food surplus; newcomers can bring disease and skills.

### 3.6 Town council (the "player" AI)

Separate system with readable reasoning:
- **Assess:** forecast each resource N months ahead from production, consumption, season, stock.
- **Prioritise:** ranked list of problems (food shortfall, housing shortage, worn tools,
  outbreak, forest depletion).
- **Act:** choose projects (build X, assign people to Y, demolish Z, rotate fields, accept/
  refuse migrants); choose sites by scoring candidate tiles (distance to resources/homes/
  storage, terrain, fertility, fire spacing, road access); lay roads.
- **Imperfect on purpose:** planning budget per month, only town-board knowledge, can make
  mistakes and recover from them.
- **Explainable:** every decision logged with reasons in the chronicle, visible in the UI.
- **Personalities:** council style from elected elders' traits.

### 3.7 Construction and buildings

Buildings are entities with footprint, state machine and condition. States: planned, cleared,
materials delivered, under construction, active, damaged, abandoned, ruin. Condition decays;
builders repair. Builders physically haul materials; progress depends on labour hours, skill,
weather (no building in deep winter, slower in rain).

Starting building set (original Hollowmere designs):
- Housing: tent, wooden house, stone house.
- Storage: stockpile yard, storehouse, cellar/barn.
- Wood/stone: woodcutter, forester (replants), stone/iron quarry or mine.
- Food: fields, orchard, pasture, hunter's lodge, fisher's hut, forager's hut, mill/bakery,
  smokehouse.
- Crafts: smithy, tailor, potter.
- Care/community: herbalist/healer, well, school, chapel/gathering hall, burial ground.
- Other: trading post, town board, roads, bridges.

Housing: capacity, insulation value, hearth burning firewood by temperature; families stay
together; adult children move out when a house is free.

### 3.8 Disasters and hazards (all emergent)

- Fire: ignition from hearths, smithies, lightning, dry weather; spreads by distance, materials,
  wind; bucket lines from wells.
- Disease: SIR-style contact model, worse with malnutrition, cold, crowding; arrives with
  traders/migrants; healers and quarantine help.
- Others: famine, extreme cold, river floods, storms (damage buildings/crops), wolf attacks,
  work accidents, crop blight, livestock disease.
- Recovery: collapse possible; a town losing half its people should usually recover slowly, not
  always.

### 3.9 Pathfinding and movement

- HPA* on the tile grid + flow fields for common destinations (storehouses, wells). Paths cached,
  invalidated on terrain/building change. Pathfinding spread across ticks with per-tick budget.
- Movement costs: terrain (roads fast, forest/snow slow, river impassable without bridge/ford);
  carrying weight, age, health slow walking. Light local avoidance.

### 3.10 Rendering (2.5D isometric)

- 2:1 dimetric projection; proposal: 64×32 diamond floor tiles; elevation via cliff/slope tiles.
- Depth sort by world foot position (y, then x, then layer); large buildings sort on footprint's
  front edge.
- Day/night lighting tint; seasonal palettes (green summer, orange autumn, snow winter);
  weather particles (rain, snow); chimney smoke; fire effects; visibly growing crops; ageing
  trees.
- Character sprites: 8-direction, walk/idle/carry/work animations (chop, dig, hammer, harvest,
  fish); children smaller, elders stooped; clothing colour by palette swap.
- Camera: pan, zoom (integer pixel scales, nearest-neighbour; half size when the town is too wide for 1), click to inspect, follow mode.
- Render only visible chunks; sprite batching and texture atlases.

### 3.11 Observer UI (watch only, no control)

- Inspector: full state of villager/animal/building/tile/tree; villager view includes needs
  bars, goal/plan, family tree, memories, relationships, life history.
- Chronicle: narrative event log (births, deaths, marriages, council decisions, disasters,
  records) with filters and click-to-jump.
- Statistics: charts of population and age pyramid, food by type, stock and forecasts, health,
  mood, temperature, deaths by cause over time.
- Debug overlays: fertility, forest age, temperature, disease spread, path heatmap, job demand,
  building condition, council site-scoring heatmaps.
- Controls: speed (pause/1×/3×/10×/30×/100×), seed entry, new world, save/load.
- No god powers in normal mode; separate debug menu can spawn disasters for testing.

## 4. Tuned numbers (starting values; all in `data/*.json5`)

Calendar / time:
- ticks_per_day = 1440, days_per_month = 30, months_per_year = 12, ticks_per_year = 518400.
- season temperature offsets (°C): Spring +5, Summer +18, Autumn +7, Winter −6; daily noise
  ±4; cold snap probability 0.05/day in winter.

Map (256×256):
- river width 1–3 tiles, lake density 0.02, forest coverage 0.45, fertile soil 0.35.

Starting settlement (M2): 8 settlers, cart of supplies, pre-placed camp/tent.

Needs (decay per day, starting): hunger 1.0, thirst 0.8, warmth 0.6, rest 0.5, health 0.2,
social 0.4, mood 0.3.

Council: forecast horizon N = 6 months; planning budget per month, earned day by day
(tunable); re-assess every week, and as soon as a postponed order can be paid for and manned.

Disasters (annual base probabilities, tunable): fire 0.15, disease 0.10, storm 0.20, cold snap
0.25, blight 0.10.

All of the above are starting values owned by `data/*.json5`; the sim reads them at init and
never hard-codes a number.

## 5. Asset list and PixelLab calls (cost estimates)

Style: one palette (~32 earthy, muted colours) + one style reference image defined at the start
and passed to every supporting call. `view="high top-down"` (~35°) for every character and
object; 8 directions; characters 32–48 px.

**Vertical slice first (cheap):** 1 villager with 3 animations, 4 terrain tiles, 3 buildings,
1 tree. Check the look in-engine before generating the rest. Call `get_balance` before every
batch, and before any batch over ~50 generations.

Estimated generation counts (to be confirmed against `get_balance`):

| Asset | PixelLab tool | Est. generations | Notes |
|---|---|---|---|
| terrain tiles (grass, dirt, water, snow, field soil, transitions) | `create_tiles_pro` (isometric, tile_feature="tileset") | 12–16 | `outline_mode="segmentation"`; numbered in `description` |
| road/path tiles | `create_path_tiles` (isometric) | 8 | 48–96 px |
| buildings ×14 (construction-stage + seasonal variants) | `create_map_object` / `create_object_pro_flash` + `create_object_state` | ~40 | shared `style_image` |
| trees (several species × age stages) | `create_isometric_tile` / `create_map_object` | 12 | seasonal variants |
| base villager | `create_character` | 1 | view="high top-down", 32–48 px |
| villager states (child, elder, sick, outfits) | `create_character_state` | 6 | style_character_id from base |
| animations (walk ×8, idle, carry, chop, dig, hammer, harvest, fish) | `animate_character` + `mirror_animation` | ~14 | templates walking/breathing-idle + custom action_description |
| animals (deer, boar, rabbit, wolf; quadruped templates) | `create_character` body_type="quadruped" | 8 | deer/sheep need reference images |
| UI / props (town board, trading post sign, well, etc.) | `create_map_object` | ~10 | shared style |

After slice approval, full asset set: all buildings' seasonal variants, all character
animations, all animals, item icons, overlays.

**Manifest:** `assets/manifest.json` maps game ids → PixelLab ids, files, anchors (foot pivot),
frame data, so assets can be regenerated.

**Placeholders:** coloured isometric placeholders until art exists; simulation work never waits
on art.

## 6. Milestones and acceptance criteria

| Milestone | Scope | Acceptance |
|---|---|---|
| M0 Foundations | Vite + Pixi, sim worker, ECS, seeded RNG, fixed tick, headless CLI, determinism test, save/load stub | Same seed → identical state hash after 10,000 ticks in browser worker and Node |
| M1 World | procedural terrain, climate, calendar, ecology (trees/animals), isometric placeholders, camera, depth sort | 20 simulated years with no settlers shows plausible forest/animal cycles (chart in devlog) |
| M2 Villagers | needs, utility AI + planner, pathfinding, hauling, storage, basic food/firewood | 8 settlers survive first winter in ≥70% of 50 seeds |
| M3 Council + construction | forecasting, project choice, site selection, roads, construction w/ hauling, explainable chronicle | ≥60% of 50 seeds reach 40+ people in 15 years; every council decision has a logged reason |
| M4 Lifecycle + society | aging, families, courtship, births, education, skills, relationships, mood, burial, gossip | plausible age pyramid + life expectancy; family trees span 3+ generations by year 40 |
| M5 Full economy | all production chains, tool/clothing wear, agriculture, spoilage, livestock, traders, migrants | every chain exercised in a 30-year run; no resource permanently at zero or unbounded |
| M6 Disasters + recovery | fire, disease, famine, cold, storms, wildlife | each disaster occurs naturally across 50 seeds × 50 years; some towns collapse, some recover |
| M7 Art pass | PixelLab vertical slice → full asset set, seasonal variants, animations wired | screenshots across all 4 seasons; no placeholders left |
| M8 Observer UI + polish | inspector, chronicle, charts, overlays, follow camera, performance | 500 villagers at 60 fps mid-range; 1 game-year headless < 10 s |

**Current step:** M0 Foundations. Stop after PLAN.md review per BRIEF Step 0 ("Then stop and wait
for my review").

## 7. Commands and verification

- `npm run sim -- --seed 42 --years 50` — headless yearly summary + CSV.
- `npm test` — Vitest suite (includes determinism test).
- `npm run balance` — N seeds × M years headless; report survival rate, population curves, causes
  of death, stock curves, council decision counts, time to milestones.
- Gate: `test -f docs/notes/banished.md` (verify gate; created first, never removed).

## 8. Devlog

At the end of each milestone: run tests, run the headless benchmark, take a screenshot, and write
`docs/devlog/NN-*.md` covering what was built, measured results and known issues (BRIEF Step 0 #2).

## 9. Risks and open decisions

- ECS choice: hand-rolled SoA vs. bitECS — decide in M0; hand-rolled gives easier serialisation
  for save/load.
- PixelLab exact costs unknown until `get_balance` is called; vertical slice de-risks this.
- Determinism across Node and browser worker must be validated early (M0 acceptance).
- Council "imperfect on purpose" must still produce recoverable towns; tune via balance harness.
