You are the lead engineer and designer of **Hollowmere** (working title), an original, **self-playing** medieval frontier settlement simulation rendered in **2.5D isometric pixel art**. Nobody controls the town. A small group of exiled settlers arrive with a cart of supplies and must survive and grow on their own. The human only watches: they can pan and zoom, change speed, inspect any entity, follow a villager and read the chronicle. Think of an ant farm with people in it.

It belongs to the slow-growth survival city-builder genre: no money inside the town, population as the core resource, harsh winters, cascading failures. It is **not a recreation of any existing game**. Use original names, buildings, art, UI and setting. Borrow genre mechanics only.

Goal: **as detailed and realistic as possible**, with behaviour that emerges from simple rules. Every villager, animal, tree, field and building has its own state and logic. The interesting stories (a family starving in a hard winter, a plague, a forest logged bare, a town recovering) must come out of the simulation and never be scripted.

## Step 0: How to work

1. **Plan first, code second.** Before writing game code, produce `docs/PLAN.md`: architecture, data model, the full simulation spec (tuned numbers included), the asset list with PixelLab tool calls and estimated generation costs, and the milestones below with acceptance tests. Stop and show me the plan, then wait for my approval.
2. Build milestone by milestone. At the end of each one: run the tests, run the headless simulation benchmark, take a screenshot of the running game, and write a short `docs/devlog/NN-*.md` covering what was built, the measured results and known issues.
3. Never fake emergent behaviour with scripts. If something interesting should happen, it has to come from the rules.
4. Keep every tuning number in data files (`data/*.json5`), never hard-coded, so balancing needs no code changes.
5. Ask me before any PixelLab batch that costs more than ~50 generations. Call `get_balance` first.

## Tech stack (use this unless you justify a better option in the plan)

- **TypeScript + Vite**, rendered with **PixiJS v8** (WebGL). Pin exact versions.
- **The simulation runs in a Web Worker**, fully separated from rendering. The worker sends compact snapshots or diffs to the main thread, and the renderer interpolates between ticks.
- **The simulation is pure TypeScript with no DOM**, so the same code runs **headless in Node** for tests and fast-forward balancing.
- **ECS architecture** (bitECS or a hand-rolled struct-of-arrays). Target: 500 villagers plus 5,000 animals, plants and items at 60 fps rendering, and 1 game-year in under 10 s headless.
- **Deterministic.** Use a seeded PRNG (one stream per system), a fixed tick, and no `Math.random`, `Date.now()` or iteration-order dependence. The same seed must produce the same history, and a determinism test must enforce this.
- **Save/load** the full world state (versioned JSON + compression).
- Use Vitest for tests, plus a `npm run sim -- --seed 42 --years 50` CLI that prints a yearly summary and outputs a CSV.

## Time and world

- **Fixed tick:** 1 tick = 1 game-minute. Configurable calendar: 12 months × 30 days in 4 seasons. Day/night cycle with day length that varies by season.
- **Speed:** pause, 1×, 3×, 10×, 30× and 100×. At high speed the renderer may skip frames, but the simulation must never skip ticks.
- **Map:** procedurally generated from the seed, 256×256 tiles to start. It includes:
  - heightmap (elevation affects temperature and fertility);
  - river and lakes (fish stocks, fresh water);
  - soil fertility and moisture per tile;
  - forest density and age per tile;
  - stone and iron deposits;
  - meadows and wild-food patches.
- **Climate:**
  - daily temperature from a seasonal curve plus noise, so cold snaps and heat waves happen;
  - precipitation and snow cover;
  - growing-degree-days that drive plant growth;
  - frost dates that vary from year to year.
- **Ecology:**
  - trees seed, grow through age stages, compete for space and die;
  - logging thins the forest, and old-growth forest (needed for herbs, mushrooms and game) only comes back over decades;
  - deer, boar, rabbits and wolves breed, migrate and starve (simple predator/prey population dynamics);
  - over-hunting and over-fishing deplete local stocks.

## Villagers: each one is an autonomous agent

**State per villager:**
- name, sex, age, family links (parents, spouse, children);
- traits (a handful of genetic-ish personality traits such as diligence, sociability, bravery and frugality, partly inherited from parents);
- skills (farming, woodcutting, building, hunting, crafting, healing, teaching), which improve with practice, decay slowly without it, and raise speed and quality;
- needs (below), health, injuries and diseases;
- memory: recent events, grief, grudges, liked and disliked places and people;
- relationships (affinity scores);
- inventory (carried items, with a weight limit);
- current plan and action;
- home and workplace.

**Needs, each with decay rates and effects:**
- **Hunger:** nutrition tracked as calories plus a *variety* score across food groups (grain, vegetable, fruit, meat, fish, dairy and eggs, foraged). A low-variety diet slowly erodes health.
- **Thirst:** water from a well or river.
- **Warmth:** depends on outdoor temperature, clothing condition, and home warmth from firewood. Cold causes illness, frostbite and death.
- **Rest:** sleep. Sleep debt slows work and raises the accident rate.
- **Health:** affected by diet, warmth, hygiene, age, disease and injury. Herbs and healers improve it.
- **Social and family:** time with family and friends. Isolation lowers mood.
- **Safety and comfort:** a home, its crowding and its quality.
- **Purpose and mood:** comes from work variety, festivals, faith or gathering places, and recent events (deaths, births, good harvests). Mood affects work speed, fertility and the risk of someone leaving.

**Decision-making:** utility AI combined with a short-horizon planner (GOAP-style or HTN).
- Each "think" tick (staggered, every few game-minutes per agent), score candidate goals from needs, job duties, time of day, weather, family obligations and personality.
- Turn the chosen goal into an action plan, for example: walk to the storehouse, take 3 firewood, walk home, put it on the fire.
- Re-plan on interruptions (night falls, a storm, a fire alarm, a child in danger, the tool breaks).
- Personal survival needs override work. Workers fetch food, firewood and tools themselves.
- **No telepathy.** Agents know what they have seen, been told, or what is posted at the town board (stock levels). Information is shared through gossip at gathering places and homes.

**Lifecycle (realistic, tunable numbers):**
- birth;
- infancy (high mortality without good health and warmth);
- childhood, when children help with light chores and attend school if one exists (educated adults work faster and make fewer mistakes);
- adulthood, with work, courtship and marriage based on affinity, age and availability;
- pregnancy, which needs a free house before a couple will have children;
- old age, with declining work capacity;
- death from age, disease, starvation, cold, accidents (falling trees, mines, drowning) or wildlife.

Bury the dead. A missing burial ground lowers mood, and grief is personal and lasting.

**Work:**
- An emergent labour market instead of hard job slots. The town council (below) posts job demands with priorities, and villagers choose jobs based on skills, distance from home, personal preference and need.
- Commute time matters, so housing near work is better.
- Everything physical is carried by people (or carts once built). No item teleports: every log, sack and tool exists in the world and is hauled.

## Economy and production (no money inside the town)

- **Raw resources:** logs, stone, iron ore, clay, wild food, game, fish, herbs, wool, leather, milk, eggs, honey, crops.
- **Processing chains:**
  - logs → firewood, planks and charcoal;
  - iron ore + charcoal → iron → tools;
  - wool and leather → cloth and hides → clothing;
  - grain → flour → bread;
  - milk → cheese;
  - herbs → remedies;
  - clay → pottery.
- **Tools and clothing wear out.** Working without tools is much slower. Worn clothing gives less warmth.
- **Agriculture:**
  - crops have planting windows, growth driven by temperature and moisture, frost risk, harvest labour and soil depletion (crop rotation and fallow restore fertility);
  - orchards take years to mature;
  - livestock breed, eat fodder in winter, and can be slaughtered or used for wool, milk and eggs;
  - diseases and pests.
- **Storage:** storehouses and barns with capacity limits, plus spoilage rates by item type and season. Cold storage slows spoilage and dry goods last. Rats and fire can destroy stock.
- **Trade:** occasional travelling traders arrive by river or road and barter at a trading post. Their arrival is weighted by season and town reputation, and their goods include seeds, livestock and rare tools. This is the only external economy.
- **Immigration:** groups of nomads or refugees sometimes ask to join. The council accepts or refuses based on housing and food surplus. Newcomers can bring disease and new skills.

## The town council: the "player" AI

Since there is no human player, a **Council** AI makes the decisions a player would make. Implement it as a separate system with readable reasoning:

- **Assess:** forecast each resource N months ahead from production, consumption, the season and stock (for example, "firewood runs out in 34 days and winter starts in 40").
- **Prioritise:** produce a ranked list of problems such as an upcoming food shortfall, too few houses for new couples, tools wearing out, an outbreak, or forest depletion near the town.
- **Act:**
  - choose projects (build X, assign more people to Y, demolish Z, start rotating fields, accept or refuse migrants);
  - choose sites by scoring candidate tiles on distance to resources, homes and storage, terrain, fertility, fire spacing and road access;
  - lay out roads.
- **Imperfect on purpose:** it has a planning budget per month, only knows what the town board knows, and can make mistakes. It must be able to recover from them.
- **Explainable:** every decision is logged with its reasons in the chronicle ("Council orders a second woodcutter's lodge: firewood forecast −120 by midwinter") and is visible in the UI.
- **Personalities:** the council's style (cautious vs. expansionist, farming-first vs. hunting) comes from the traits of its elected elders, so different seeds play out differently.

## Construction and buildings

- **Buildings are entities with a footprint, a state machine and condition.** States: planned, cleared, materials delivered, under construction, active, damaged, abandoned and ruin. Condition decays over time and builders repair it.
- **Construction:** builders physically haul materials to the site. Build progress depends on labour hours, skill and weather (no building in deep winter, slower in rain).
- **Starting building set (original designs):**
  - housing: tent, wooden house, stone house;
  - storage: stockpile yard, storehouse, cellar/barn;
  - wood and stone: woodcutter, forester (replants), stone/iron quarry or mine;
  - food: fields, orchard, pasture, hunter's lodge, fisher's hut, forager's hut, mill and bakery, smokehouse;
  - crafts: smithy, tailor, potter;
  - care and community: herbalist and healer, well, school, chapel or gathering hall, burial ground;
  - other: trading post, town board, roads and bridges.
- **Housing:** each house has capacity, an insulation value and a hearth that burns firewood depending on temperature. Families stay together, and adult children move out when a house is free.

## Disasters and hazards (all emergent from the simulation)

- **Fire:** ignition chance comes from hearths, smithies, lightning and dry weather. It spreads to neighbours by distance, materials and wind. Villagers form bucket lines from wells. Buildings and contents can be lost.
- **Disease:** an SIR-style model spread through contact in homes, workplaces and gathering places, worse with malnutrition, cold and crowding. It can arrive with traders and migrants. Healers and quarantine help.
- **Others:** famine, extreme cold, floods along the river, storms that damage buildings and crops, wolf attacks, accidents at work, crop blight and livestock disease.
- **Recovery:** collapse must be possible. A town that loses half its people should usually be able to recover slowly, but not always.

## Pathfinding and movement

- **Search:** hierarchical A* (HPA*) on the tile grid, plus flow fields for common destinations such as storehouses and wells. Cache paths and invalidate them when terrain or buildings change.
- **Movement costs:** terrain costs (roads fast, forest and snow slow, river impassable without a bridge or ford), carrying weight slows walking, plus age and health.
- **Crowds:** light local avoidance, so villagers don't stack on one tile.
- **Performance:** spread pathfinding across ticks with a per-tick budget.

## Rendering: 2.5D isometric

- **Projection:** 2:1 dimetric. Tile size is set in the plan (proposal: 64×32 diamond floor tiles). Show elevation with cliff and slope tiles.
- **Depth sorting:** by world foot position (y, then x, then layer), so villagers walk correctly behind and in front of buildings and trees. Large buildings sort on their footprint's front edge.
- **Visuals:**
  - day/night lighting tint;
  - seasonal palettes (green summer, orange autumn, snow-covered winter via tile variants or palette shifts);
  - weather particles (rain, snow);
  - smoke from chimneys while hearths burn;
  - fire effects;
  - crops visibly growing in stages;
  - trees visibly ageing.
- **Character sprites:** 8-direction sprites with walk, idle, carry and work animations (chop, dig, hammer, harvest, fish). Children are smaller and elders stooped. Clothing colour can vary by palette swap.
- **Camera:** pan, zoom (integer pixel scales, nearest-neighbour), click to inspect, and follow mode.
- **Performance:** render only visible chunks, and use sprite batching and texture atlases.

## Observer UI (no control over the town, only watching and analysing)

- **Inspector:** click any villager, animal, building, tile or tree to see its full state. For villagers that includes needs bars, current goal and plan, family tree, memories, relationships and their life history.
- **Chronicle:** a narrative event log (births, deaths, marriages, council decisions, disasters, records) with filters and click-to-jump.
- **Statistics:** charts of population and age pyramid, food by type, stock and forecasts, health, mood, temperature and deaths by cause over time.
- **Debug overlays:** fertility, forest age, temperature, disease spread, path heatmap, job demand, building condition, and council site-scoring heatmaps.
- **Controls:** speed controls, seed entry, new world, save/load.
- **No god powers in normal mode.** Add a separate debug menu that can spawn disasters for testing.

## Genre reference: Banished (how it plays and what it shows, never how it looks)

Banished (Shining Rock, 2014) is the reference for how this genre plays, how its villagers behave and what its screens tell you. Match its behaviour and its information; never its names, art, icons, layout or look. Hollowmere stays original (see the top of this brief). Where Banished has the player decide, the council decides here.

- **Villagers live a visible daily round.** Adults work their job and walk home to eat and warm up. They carry food and firewood from storage or market into their own home's stock, and go to fetch more when the home runs low. In winter, someone without a coat or firewood gets cold, and is seen going home or to a fire. Labourers (the unassigned) haul goods, clear and gather; workers fall back to hauling when their own job has nothing to do. A long walk between home, work and storage visibly costs work time, so where people live matters.
- **Families drive population.** A couple needs a free home of their own to have children; homeless or crowded families wait. Children grow up, go to school if there is one (and are more productive for it), then take a job; people age, slow down and die. Too few homes stalls growth; too many young families at once strains food a few years later.
- **Shortages cascade.** No firewood means cold; cold means sickness; sick workers mean less food and firewood. Starvation and freezing deaths come in waves after a bad harvest or a long winter, and a town can die out.
- **Tools and clothing wear out.** Workers without tools work slower; without coats they freeze. The blacksmith's and tailor's chains are visible needs, not decoration.
- **Newcomers bring risk.** Migrant groups arrive at the town hall, add workers, and can bring disease.
- **What the screen tells you at a glance:** the population (adults, students or children, and totals) and the stock of each resource, grouped (food, firewood, building materials, tools, clothing), always visible; a town-hall view with each resource's count and its history over time; a list of jobs with how many people hold each; and for any building, its workers, its stock and what it is doing now. A watcher can tell from these alone that winter firewood is short before anyone freezes.

### Depth reference: the Colonial Charter mod for Banished

Colonial Charter is the reference for how much more there is to do once the basics work: a far wider economy and more reasons for villagers to go places. Same rule as above: its kind of depth, never its content, names or art. Add it in this spirit, after the base game's loop is sound:

- **Many more foods, and variety matters.** More crops, vegetables, fruit trees and livestock, each with its own season and care. Villagers eat from what their home has, and a varied diet keeps them healthier than one staple does. Preserving (smoking, salting, drying, cellaring) carries food through winter.
- **Longer production chains with visible middle steps.** For example hides → tannery → leather goods; flax → linen; grain → malt → ale; fruit → cider or preserves; clay → bricks and tiles; stone → cut stone. Each step is a workplace with its own worker, inputs and stock, so a shortage shows where it starts.
- **Comforts and their pull.** Drink, festivals, a tavern or market day, a church: things that lift mood and draw people across town at set times, so the town has rhythms beyond work and sleep.
- **Better buildings over time.** Homes and workplaces come in grades (tent → wooden → stone, with more insulation, storage and capacity), and the council replaces old ones as materials allow, so the town's look changes as it matures.
- **Arrivals on a schedule.** Besides chance migrants and traders, supply arrivals by river or road at known seasons (a founding charter of tools, seed and food at the start; later ships or wagons bringing settlers and goods), which the council plans around.
- **More professions.** Each new chain brings its own job, and the jobs list grows with the town.

## Art pipeline with the PixelLab MCP

The `pixellab` MCP server is configured. Before generating anything, call `search_help` for each tool you plan to use and read its full reference. Key facts from the docs:

- **Everything is async.** `create_*` returns an id immediately. Poll with `get_*` or `wait_for_jobs`, or check `list_jobs`. Download through the no-auth `/mcp/.../download` (ZIP) or `/spritesheet` endpoints, and retry on 423 or 503 after `Retry-After`. Queue animations right after creating a character, without waiting.
- **Terrain:**
  - `create_tiles_pro` with `tile_type="isometric"`, `tile_view_angle=30` and `tile_depth_ratio=0` gives flat 2:1 ground; use `tile_feature="tileset"` for transitions (grass↔dirt, grass↔water, grass↔snow, field soil);
  - `outline_mode="segmentation"` avoids a visible grid;
  - number your tiles in `description` (up to 16 per call);
  - `create_isometric_tile` is for single blocks;
  - `create_path_tiles` with `tile_type="isometric"` (48–96 px) is for roads.
- **Buildings and props:** `create_map_object` or `create_object_pro_flash`, with a fixed view and a shared `style_image` so they look consistent. Generate each building's construction-stage and seasonal variants with `create_object_state`. `create_building_kit` with `tile_type="isometric"` is an option for modular structures.
- **Characters:**
  - `create_character` has **no isometric view**. Use `view="high top-down"` (~35°, closest to 2:1 isometric) for every character and object, and keep it consistent everywhere;
  - 8 directions, size around 32–48 px;
  - for consistency, create one base villager and reuse it via `style_character_id` / `create_character_state` (outfits, child, elder, sick);
  - quadrupeds use `body_type="quadruped"` with templates (`dog` for wolf, `horse`, and so on); deer, sheep and similar need reference images or objects;
  - animate with `animate_character`, using templates such as `walking` and `breathing-idle` (call `get_character` to see `available_animations`) and custom `action_description` for chopping, hoeing, hammering, carrying a sack and fishing;
  - use the free `mirror_animation` to fill in mirrored directions.
- **Style lock:** define one palette (`palette` hex list, ~32 colours, earthy and muted) and one style reference image at the start, and pass them to every call that supports them.
- **Costs:** call `get_balance` before each batch and list the costs in the plan. Make a **cheap vertical slice first**: 1 villager with 3 animations, 4 terrain tiles, 3 buildings and 1 tree. Check the look in-engine before generating the rest.
- **Manifest:** write an asset manifest (`assets/manifest.json`) mapping game ids to PixelLab ids, files, anchors (foot pivot) and frame data, so assets can be regenerated.
- **Placeholders:** until the art exists, render coloured isometric placeholders so the simulation work never waits on art.

## Milestones and acceptance criteria

1. **M0 Foundations.** Vite + Pixi app, sim worker, ECS, seeded RNG, fixed tick, headless CLI, determinism test, save/load stub. *Accept:* the same seed produces identical state hashes after 10,000 ticks in both the browser worker and Node.
2. **M1 World.** Procedural terrain, climate, calendar, ecology (trees, animals), isometric rendering with placeholders, camera, depth sorting. *Accept:* 20 simulated years with no settlers shows plausible forest and animal population cycles (chart in the devlog).
3. **M2 Villagers.** Needs, utility AI and planner, pathfinding, hauling, storage, basic food and firewood. *Accept:* 8 starting settlers with a pre-placed camp survive their first winter in ≥70% of 50 seeds.
4. **M3 Council and construction.** Forecasting, project choice, site selection, roads, construction with hauling, explainable chronicle. *Accept:* in ≥60% of 50 seeds the town reaches 40+ people within 15 years, and every council decision has a logged reason.
5. **M4 Lifecycle and society.** Aging, families, courtship, births, education, skills, relationships, mood, burial, gossip. *Accept:* plausible age pyramid and life expectancy, and family trees span 3+ generations by year 40.
6. **M5 Full economy.** All production chains, tool and clothing wear, agriculture detail, spoilage, livestock, traders, migrants. *Accept:* every chain is exercised in a 30-year run, and no resource sits permanently at zero or unbounded.
7. **M6 Disasters and recovery.** Fire, disease, famine, cold, storms, wildlife. *Accept:* each disaster occurs naturally across 50 seeds × 50 years, and some towns collapse and some recover.
8. **M7 Art pass.** PixelLab vertical slice, then the full asset set, seasonal variants and animations wired to actions. *Accept:* screenshot set across all four seasons, with no placeholders left.
9. **M8 Observer UI and polish.** Inspector, chronicle, charts, overlays, follow camera, performance. *Accept:* 500 villagers at 60 fps on mid-range hardware, and 1 game-year headless in under 10 s.

## Balancing harness

`npm run balance` runs N seeds × M years headless in parallel and reports:
- survival rate;
- population curves;
- causes of death;
- resource stock curves;
- council decision counts;
- time to milestones.

Use it after every simulation change and record the results in the devlog. The target feel is *a hard but fair frontier*: winters are dangerous, growth is slow, mistakes compound, and recovery is possible.

## Deliverable now

Do **only Step 0**: research, then write `docs/PLAN.md` with the full spec, data model, tuned starting numbers, asset list with PixelLab calls and cost estimate, and milestone plan. Then stop and wait for my review.
