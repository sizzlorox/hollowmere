/**
 * The town itself: its clock, people, stores, buildings and map, and what can
 * be asked of them. It does nothing on its own; the systems registered in
 * town-registry.ts move it, and Settlement (settlement.ts) runs them.
 *
 * Systems share the fields here. State only one system needs belongs in that
 * system, saved through its `saved` part.
 */
import simData from '../../data/sim.json';
import { GameClock } from './clock.js';
import { Xoshiro128StarStar } from './rng.js';
import { Genealogy } from './genealogy.js';
import { LifecycleSystem } from './lifecycle.js';
import { EconomySystem } from './economy.js';
import { Disasters, type DisasterEvent, type DisasterOutcome } from './disasters.js';
import type { DeathCause } from './needs.js';
import type { World, Entity } from './ecs.js';
import type { World as GameWorld } from './worldgen.js';
import { campChoreSites, campLayout, campOrigin, isCampable, pitchedTents, spreadHomes, type CampChoreSite, type CampLayout, type CampOrigin } from './camp.js';
import { campClearing, inTreelineGrove, type Forest } from './ecology-trees.js';
import { CivicSystem, civicTuning, findBridgeSite } from './civic.js';
import { NeedsSystem, Villager } from './villager.js';
import { MindComponent } from './mind.js';
import { Position } from './position.js';
import { MovementSystem, buildCostGrid } from './movement.js';
import type { CostGrid } from './pathfind.js';
import { HaulSystem, WorkLoadSystem, type HouseholdGood, type TripGood } from './haul.js';
import { StorageSystem, Stockpile } from './storage.js';
import { ConstructionSystem, type Weather } from './construction.js';
import { Building, buildingType } from './building.js';
import { SkillSocialSystem } from './skills-social.js';
import { Households } from './home-stock.js';
import { putOnCoat } from './coats.js';
import type { Job } from './jobs.js';
import { SystemList } from './system-list.js';
import { applyKill, rebuildWorldFromGenealogy } from './town-people.js';
import { applyDisasterEffects } from './town-disasters.js';
import { DISASTER_GRID_CENTRE, emptyDeathsByCause, tuning, type ContextHooks, type SimContext, type SimState } from './town-types.js';

/** Building states a workshop still produces in: a damaged building works until it is repaired or ruined. */
const WORKING_STATES: ReadonlySet<string> = new Set(['active', 'damaged']);

/** Which houses stand, as a key (Settlement.homesStanding). */
export const standingKey = (standing: readonly boolean[]): string => standing.map((s) => (s ? '1' : '0')).join('');

/** How a town is founded. */
export interface TownOptions {
  /** Founding settlers; defaults to the tuned `startingPopulation`. */
  readonly settlers?: number;
  /** The live forest on the map (Ecology). Its loggers fell these trees. */
  readonly forest?: Forest;
}

export class Town {
  readonly clock: GameClock;
  readonly rng: Xoshiro128StarStar;
  readonly genealogy: Genealogy;
  /** Previous game day, used to advance genealogy once per day. */
  previousDay = -1;
  /** Mutable state exposed to registered systems. */
  readonly state: SimState;
  /** The town economy: production chains, stocks, agriculture, livestock, trade. */
  readonly economy: EconomySystem;
  /** The disaster system: fire, disease, famine, cold, storms, wildlife. */
  readonly disasters: Disasters;
  /** Cumulative disaster census: one entry per naturally-occurring disaster event. */
  readonly disasterEvents: DisasterEvent[] = [];
  /** Whether this world has a river (flood risk). Fixed at worldgen from the seed. */
  readonly hasRiver: boolean;
  /** Dedicated weather stream for disaster inputs (temperature noise, precipitation,
   *  wind). Kept separate from the main sim rng so disaster draws do not perturb
   *  births, deaths or harvests. */
  readonly weatherRng: Xoshiro128StarStar;
  /** The systems that run this town, in tick order. A module reaches its own
   *  from outside the tick with `systems.named(name)`. */
  readonly systems = new SystemList();
  /** ECS world holding the settlers as Villager entities with Needs components. */
  world!: World;
  /** Population and houses at the last home rebalance; NaN forces one (fresh
   *  or restored world). Two numbers, not a string key: compared every tick. */
  homesPopulation = NaN;
  homesHouses = NaN;
  /** Standing houses at the last home rebalance: when one is finished (or
   *  ruined) the town re-spreads its homes on the next game hour. */
  homesStanding = '';
  /** Cached grief/joy mood offsets and the key they were computed for (lifeEventMoodNow). */
  lifeMood: Float64Array | null = null;
  readonly lifeMoodKey = { day: -1, records: -1, population: -1 };
  /** Each villager's home/family/work/food mood offset, refreshed hourly (situationMoodNow). */
  situationMood: Map<Entity, number> | null = null;
  /** Steps every villager's needs each tick and reports needs-driven deaths. */
  readonly needsSystem: NeedsSystem;
  /** The lifecycle system: aging, courtship, conception, birth, death, burial, grief. */
  readonly lifecycle: LifecycleSystem;
  /** genealogy record id -> world entity id, kept in sync by rebuildWorldFromGenealogy/reconcileLifecycle. */
  readonly genealogyToEntity = new Map<number, Entity>();
  /** world entity id -> genealogy record id, inverse of genealogyToEntity. */
  readonly entityToGenealogy = new Map<Entity, number>();
  /** Needs-driven deaths this tick, filled by the needs system and drained by reconcileLifecycle. */
  readonly needsDeathsThisTick: Array<{ entity: Entity; cause: DeathCause }> = [];
  /** Each home's own food and firewood, filled by residents' hauls (home-stock.ts). */
  readonly households = new Households({
    tents: tuning.startingHouses,
    standing: () => this.homesStanding,
    genealogyOf: (entity) => this.entityToGenealogy.get(entity) ?? Infinity,
  });
  /** Cached once per tick: whether the town store can feed those who eat at it. */
  storeHasFood = false;
  /** Cached once per tick: whether the store has wood for the camp fire. */
  storeHasFirewood = false;
  /** Cached once per tick: a famine, when FoodSystem alone decides who starves. */
  famine = false;
  /** Cached once per tick: winter, when hearths burn and the open is cold. */
  hearthsBurn = false;
  /** Cached once per tick: an hour when villagers eat. */
  mealtime = false;
  /** Cached once per tick: living villagers per home (index == home id). */
  homeOccupancy: number[] = [];
  /** Movement cost grid built from the world terrain (null when no world is bound). */
  readonly moveGrid: CostGrid | null = null;
  /** Moves villagers toward their destination each tick (null when no world is bound). */
  readonly movement: MovementSystem | null = null;
  /** Each working villager's job (workplace, skill, tile), reassigned hourly. */
  jobs = new Map<Entity, Job>();
  /** The game hour `jobs` was assigned in; -1 forces an assignment. */
  jobsHour = -1;
  /** Whether `jobs` was assigned with building stopped by frost. */
  jobsFrozen = false;
  /** Hauls items between stockpiles and item piles each tick (no-op until haul
   *  jobs and item piles exist in the world; construction creates those later). */
  readonly haulSystem = new HaulSystem({
    withdraw: (good, kg) => this.withdrawFromStore(good, kg),
    deposit: (home, good, kg, carrier) => this.depositAtHome(home, good, kg, carrier),
    received: (typeId, quantity) => {
      if (typeId === 'log' && this.forest !== null) this.economy.putBack('log', quantity);
    },
  });
  /** Workers carry their workplace's output to the town stockpile (haul.ts). */
  workLoads = new WorkLoadSystem();
  /** Applies spoilage to stored stocks each tick, keyed to the current season
   *  (no-op until stockpile entities exist in the world). */
  readonly storageSystem = new StorageSystem();
  /** The construction state machine: advances each `Building` through its state machine each tick. */
  readonly construction = new ConstructionSystem();
  /** Skills, relationships, mood and gossip for every villager, stepped each tick. */
  readonly skills = new SkillSocialSystem();
  /** What the civic buildings do once standing (town board, burial ground,
   *  school, chapel, bridge), stepped once a day. A bridge opens its water tile. */
  readonly civic = new CivicSystem(this.skills, (x, y, open) =>
    this.movement?.setTile(x, y, open ? { walkable: true, cost: civicTuning.bridgeMoveCost } : { walkable: false, cost: 0 }),
  );
  /** The generated map the town stands on (null when no world is bound). */
  readonly map: GameWorld | null;
  /** The trees standing on the map, which its loggers fell for every log
   *  (systems/logging.ts). Null for a town founded without an ecology: its
   *  economy gathers logs from an abstract forest. */
  readonly forest: Forest | null;
  /** The nearest one-tile water crossing to the camp (null without a map). */
  readonly bridgeSite: { x: number; y: number } | null;
  /** The town stockpile ECS entity that supplies construction materials (created lazily). */
  townStockpile: Entity | null = null;
  /** Where the founders camp: settlers spawn around it and the council treats
   *  it as home until the town has homes. (0,0) when no world is bound. */
  readonly camp: CampOrigin;
  /** The founders' camp around a fire on `camp`: tents, stockpile and a spot
   *  by the fire per founder. Null for a world founded with no settlers. */
  readonly campPlan: CampLayout | null;
  /** Where a founder with no job chops or gathers while the camp stands
   *  (camp.ts campChoreSites); empty without a map. */
  readonly choreSites: ReadonlyArray<CampChoreSite> = [];

  /** Construction weather for the current game day, computed once per day. */
  constructionTemperature = 6;
  constructionPrecipitation = 0;
  constructionWeatherDay = -1;

  constructor(seed: number, world?: GameWorld, options?: TownOptions) {
    this.map = world ?? null;
    this.forest = (world && options?.forest) ?? null;
    this.camp = world ? campOrigin(world) : { x: 0, y: 0 };
    this.bridgeSite = world ? findBridgeSite(world, this.camp, civicTuning.bridgeMaxDistance) : null;
    let rawSettlers: unknown;
    try {
      rawSettlers = options?.settlers ?? tuning.startingPopulation;
    } catch {
      throw new RangeError('settlement: options.settlers could not be read');
    }
    if (
      typeof rawSettlers !== 'number' ||
      !Number.isFinite(rawSettlers) ||
      rawSettlers < 0 ||
      Math.floor(rawSettlers) !== rawSettlers
    ) {
      throw new RangeError(
        `settlement: settlers must be a finite non-negative integer, got ${typeof rawSettlers === 'number' ? String(rawSettlers) : `<${typeof rawSettlers}>`}`,
      );
    }
    const settlers: number = rawSettlers;
    this.campPlan =
      settlers > 0
        ? campLayout(this.camp, {
            tents: tuning.startingHouses,
            settlers,
            campable: world ? (x, y) => isCampable(world, x, y) : (x, y) => x >= 0 && y >= 0,
          })
        : null;
    // Camp chores need a map to walk out on; without one everyone is at work anyway.
    if (world && this.campPlan) {
      const clearing = campClearing(world);
      this.choreSites = campChoreSites(this.camp, {
        count: settlers,
        campable: (x, y) => isCampable(world, x, y),
        grove: (x, y) => inTreelineGrove(clearing, x, y),
      });
    }
    if (!Number.isFinite(seed) || seed < 0 || Math.floor(seed) !== seed) {
      let seedRepr: string;
      try {
        seedRepr = String(seed);
      } catch {
        seedRepr = `<${typeof seed}>`;
      }
      throw new RangeError(`settlement: seed must be a finite non-negative integer, got ${seedRepr}`);
    }
    this.clock = new GameClock(simData.calendar);
    this.rng = new Xoshiro128StarStar(seed);
    this.state = {
      population: settlers,
      food: tuning.startingFood,
      farms: tuning.startingFarms,
      houses: tuning.startingHouses,
      birthsThisYear: 0,
      deathsThisYear: 0,
      completedYears: 0,
      lastHarvestYear: -1,
      starvedSinceHarvest: false,
      bodyReserveDays: tuning.starvationGraceDays,
      deathsByCause: emptyDeathsByCause(),
      records: [],
      /** Road tiles ("x,y") laid by the council to connect construction sites. */
      roadTiles: new Set<string>(),
      /** Construction sites the council has placed (tile + building type). */
      buildings: [],
      wolfPop: 4,
    };
    this.genealogy = new Genealogy(seed, () => this.clock.ticks);
    this.genealogy.init(settlers);
    this.needsSystem = new NeedsSystem();
    this.lifecycle = new LifecycleSystem(seed);
    // Settler cart: a small stock of the essentials to seed the economy.
    const cart = new Map<string, number>([
      ['grain', 120],
      ['firewood', 60],
      ['log', 40],
      ['tool', 2],
      ['clothing', 8],
    ]);
    this.economy = new EconomySystem(seed, cart, { logsHauledIn: this.forest !== null });
    // Seed a small pasture so the livestock and wolf disasters have a natural
    // herd to act upon. The economy manages breeding, winter fodder and products
    // from here on; nothing about this is scripted.
    // The settlers' herd (data/sim.json livestock.startingHerd) is the only
    // source of wool, milk and leather until a trader brings more.
    this.economy.addPasture();
    for (const [species, count] of Object.entries(simData.livestock.startingHerd)) {
      this.economy.addAnimals(species, count);
    }
    // Disaster geography: a small fixed grid representing the town layout.
    // Wooden structures are flammable so fire can ignite and spread naturally;
    // the well lets bucket lines extinguish flames. The river flag enables
    // flood risk on seeded worlds.
    this.hasRiver = this.rng.nextBoolean(0.4);
    this.weatherRng = new Xoshiro128StarStar((seed * 2654435761) | 0);
    const dWidth = 12;
    const dHeight = 12;
    this.disasters = new Disasters(seed, dWidth, dHeight);
    // The well at the grid centre stands on the camp tile: disaster grid
    // (gx, gy) is world tile camp + (gx, gy) - DISASTER_GRID_CENTRE.
    const wellIndex = DISASTER_GRID_CENTRE * dWidth + DISASTER_GRID_CENTRE; // (6, 6)
    for (let y = 0; y < dHeight; y++) {
      for (let x = 0; x < dWidth; x++) {
        const index = y * dWidth + x;
        const wooden = x >= 4 && x <= 7 && y >= 4 && y <= 7; // central town cluster
        this.disasters.configureTile(index, x, y, {
          flammable: wooden,
          material: wooden ? 'wood' : 'stone',
          hasWell: index === wellIndex,
          hasBuilding: wooden,
        });
      }
    }
    // Spawn the founding settlers as ECS villagers with Needs components.
    rebuildWorldFromGenealogy(this);
    if (world) {
      this.moveGrid = buildCostGrid(world);
      this.movement = new MovementSystem(
        this.moveGrid,
        (entity) => this.jobs.get(entity)?.tile ?? null,
        (entity, actionId) => this.systems.placeFor(entity, actionId),
      );
    }
  }

  buildContext(dayChanged = false, yearChanged = false): SimContext {
    const hooks = (this.contextHooks ??= this.makeContextHooks());
    return {
      clock: this.clock,
      tick: this.clock.ticks,
      dayChanged,
      yearChanged,
      rng: this.rng,
      tuning,
      state: this.state,
      genealogy: this.genealogy,
      economy: this.economy,
      households: this.households,
      disasters: this.disasters,
      hasRiver: this.hasRiver,
      weatherRng: this.weatherRng,
      applyKill: hooks.applyKill,
      markGenealogyDeath: hooks.markGenealogyDeath,
      recordDisasterEvent: hooks.recordDisasterEvent,
      applyDisasterEffects: hooks.applyDisasterEffects,
    };
  }

  /** The context's callbacks into the settlement. Made once, not per tick:
   *  a context is built every game minute and they only close over `this`. */
  contextHooks: ContextHooks | null = null;
  makeContextHooks(): ContextHooks {
    const self = this;
    return {
      applyKill(count: number, cause: DeathCause = 'health'): void {
        applyKill(self, count, cause);
      },
      /** Mark the ECS villager behind a genealogy record dead, keeping the
       *  genealogy and the ECS `dead` flag in sync. Needed by FoodSystem so a
       *  starvation victim is not treated as alive by courtship, conception
       *  and birth attribution (recordChild throws on a dead mother). */
      markGenealogyDeath(genealogyId: number, cause: DeathCause): void {
        const entity = self.genealogyToEntity.get(genealogyId);
        if (entity === undefined || self.world === null) return;
        const v = self.world.getComponent(entity, Villager);
        if (v && !v.dead) {
          v.dead = true;
          v.causeOfDeath = cause;
        }
      },
      recordDisasterEvent(event: DisasterEvent): void {
        // The disaster system speaks in fire-grid tiles; the record in world tiles.
        const at = event.x === null || event.y === null ? null : self.disasterToWorld(event.x, event.y);
        self.disasterEvents.push(at ? { ...event, x: at.x, y: at.y } : event);
      },
      applyDisasterEffects(outcome: DisasterOutcome, malnutrition: number): void {
        applyDisasterEffects(self, outcome, malnutrition);
      },
    };
  }

  /** True while `entity` stands on its home tile. With no map bound there is
   *  no travel: everyone is at home. */
  isAtHome(entity: Entity): boolean {
    if (this.movement === null) return true;
    const villager = this.world.getComponent(entity, Villager);
    const pos = this.world.getComponent(entity, Position);
    return villager !== undefined && pos !== undefined && pos.x === villager.homeTile[0] && pos.y === villager.homeTile[1];
  }

  /** True while `entity` walks the map away from its home and the fire there. */
  isAwayFromHome(entity: Entity): boolean {
    return this.world.hasComponent(entity, Position) && !this.isAtHome(entity);
  }

  /** Whether the hearth `villager` sits at has a fire: its own home's, or for
   *  a camper (no home, or one still being built) the camp fire. */
  hasHearth(villager: Villager): boolean {
    const home = this.households.stockOf(villager.home);
    return home ? home.lit || home.firewoodKg > 0 : this.storeHasFirewood;
  }

  /** Winter, or a cold snap out of season. */
  isColdOut(): boolean {
    return EconomySystem.heatingSeason(this.clock.season) || this.coldSnapC() !== null;
  }

  /** The air temperature of the forced cold snap now on, or null. Pure read. */
  coldSnapC(): number | null {
    return this.disasters.coldSnapC(this.clock.ticks);
  }

  /** True while `entity` is at home by a burning fire in the cold. */
  warmingAtHome(entity: Entity): boolean {
    return this.isColdOut() &&this.isAtHome(entity) && this.hasHearth(this.world.getComponent(entity, Villager)!);
  }

  /** True while `entity` works its job: goal 'work', with a job, standing on
   *  the job's tile. With no map bound there is no travel: a worker is at
   *  their job. */
  isAtWork(entity: Entity, mind: MindComponent): boolean {
    if (mind.currentGoalId !== 'work') return false;
    const job = this.jobs.get(entity);
    if (!job) return false;
    if (this.movement === null) return true;
    const pos = this.world.getComponent(entity, Position);
    return pos !== undefined && pos.x === job.tile[0] && pos.y === job.tile[1];
  }

  /** Whether the town store has any of `good`. The granary counts as food: the
   *  town eats it once the food pool is bare (FoodSystem). */
  inStore(good: HouseholdGood): boolean {
    if (good === 'food') return this.state.food > 0 || this.economy.famineFoodKg() > 0;
    return this.economy.getStock('firewood') > 0;
  }

  /** Take up to `kg` of `good` out of the town store (food: the pool, then
   *  the granary) for a villager to carry home. */
  withdrawFromStore(good: TripGood, kg: number): number {
    // Coats go out whole: half a coat in the books (a trade) dresses nobody.
    if (good === 'clothing') return this.economy.getStock('clothing') >= 1 ? this.economy.withdraw('clothing', 1) : 0;
    if (good === 'firewood') return this.economy.withdraw('firewood', kg);
    const fromPool = Math.min(this.state.food, kg);
    this.state.food -= fromPool;
    return fromPool + this.economy.drawFamineFood(kg - fromPool, this.clock.season);
  }

  /** Put a carried load in the home at `entity`; back in the store when no
   *  one can live there any more (a house ruined on the way). A coat goes on
   *  its `carrier`'s back instead. */
  depositAtHome(entity: Entity, good: TripGood, kg: number, carrier: Entity): void {
    if (good === 'clothing') return putOnCoat(this.world, carrier);
    const stock = this.households.stockIn(entity);
    if (good === 'food') {
      if (stock) stock.foodKg += kg;
      else this.state.food += kg;
    } else if (stock) stock.firewoodKg += kg;
    else this.economy.putBack('firewood', kg);
  }

  /** The day's outdoor temperature as villagers feel it. Only the heating
   *  season is cold: hearths burn in winter alone (economy heatingSeason), so
   *  the rest of the year stays mild, but for a forced cold snap. */
  outdoorTemperature(): number {
    const winter = EconomySystem.heatingSeason(this.clock.season);
    const usual = winter ? this.constructionTemperature : simData.climate.temperatureAnnualMean;
    return Math.min(usual, this.coldSnapC() ?? usual);
  }

  /** Fill `occupancy` (resized to one slot per house) with living villagers
   *  per home and return it. The needs system reuses one array: it runs every
   *  game minute. */
  countHomeOccupancy(occupancy: number[]): number[] {
    const houses = this.state.houses;
    if (occupancy.length !== houses) {
      occupancy.length = 0;
      for (let i = 0; i < houses; i++) occupancy.push(0);
    } else {
      for (let i = 0; i < houses; i++) occupancy[i] = 0;
    }
    for (const [, v] of this.world.query(Villager)) {
      if (!v.dead && v.home !== null && v.home < houses) occupancy[v.home] += 1;
    }
    return occupancy;
  }

  /** The founders' camp (fire, stockpile, settler spots and the tents still
   *  lived in: camp.ts pitchedTents strikes an emptied tent), or null for a
   *  world founded with no settlers. */
  getCampLayout(): CampLayout | null {
    return this.campPlan ? pitchedTents(this.campPlan, this.livingHomes()) : null;
  }

  /** Each living villager's home index (null: no home), in entity order. */
  livingHomes(): Array<number | null> {
    const out: Array<number | null> = [];
    for (const [, v] of this.world.query(Villager)) if (!v.dead) out.push(v.home);
    return out;
  }

  /** Whether each house (home tents + k: the k-th housing building in entity
   *  order, as jobs.ts assignHomeTiles indexes them) stands and is lived in;
   *  one flag per house the council ordered. */
  houseStanding(): boolean[] {
    const flags: boolean[] = [];
    for (const [, b] of this.world.query(Building)) {
      if (buildingType(b.typeId).category === 'housing') flags.push(b.state === 'active' || b.state === 'damaged');
    }
    const ordered = Math.max(0, this.state.houses - tuning.startingHouses);
    while (flags.length < ordered) flags.push(false);
    flags.length = ordered;
    return flags;
  }

  /** Deaths this year, by cause (one bucket per DeathCause). Reset at each
   *  year boundary. */
  getDeathsByCause(): Readonly<Record<DeathCause, number>> {
    return { ...this.state.deathsByCause };
  }

  /** Building entities (construction sites and finished buildings) with their
   *  live state-machine stage and footprint, for the renderer feed. Pure read. */
  getBuildingSites(): ReadonlyArray<{
    readonly entity: number;
    readonly typeId: string;
    readonly x: number;
    readonly y: number;
    readonly state: string;
    readonly footprint: ReadonlyArray<{ readonly dx: number; readonly dy: number }>;
  }> {
    const out = [];
    for (const [entity, b, pos] of this.world.query(Building, Position)) {
      out.push({
        entity,
        typeId: b.typeId,
        x: pos.x,
        y: pos.y,
        state: b.state,
        footprint: b.footprint.map((f) => ({ dx: f.dx, dy: f.dy })),
      });
    }
    return out;
  }

  /** Livestock in the town's pastures. Pure read. */
  herdSize(): number {
    return this.economy.getTotalAnimals();
  }

  /** World tile of disaster grid tile (gx, gy). */
  disasterToWorld(gx: number, gy: number): { x: number; y: number } {
    return { x: this.camp.x + gx - DISASTER_GRID_CENTRE, y: this.camp.y + gy - DISASTER_GRID_CENTRE };
  }

  /** Disaster grid tile of world tile (x, y); may lie outside the grid. */
  worldToDisaster(x: number, y: number): { gx: number; gy: number } {
    return { gx: x - this.camp.x + DISASTER_GRID_CENTRE, gy: y - this.camp.y + DISASTER_GRID_CENTRE };
  }

  /** Spread the living round-robin over the houses; dead villagers lose their home. */
  rebalanceHomes(): void {
    this.homesPopulation = this.state.population;
    this.homesHouses = this.state.houses;
    const standing = this.houseStanding();
    this.homesStanding = standingKey(standing);
    // Standing houses first, then the founders' tents, then houses still
    // being built (camp.ts spreadHomes): the town moves out of the camp as
    // its houses go up, and an emptied tent is struck (getCampLayout).
    const living = Array.from(this.world.query(Villager)).filter(([, v]) => !v.dead);
    const homes = spreadHomes({
      tents: Math.min(tuning.startingHouses, this.state.houses),
      houses: standing,
      capacity: tuning.houseCapacity,
      residents: living.length,
      current: living.map(([, v]) => v.home),
    });
    for (const [, v] of this.world.query(Villager)) if (v.dead) v.home = null;
    living.forEach(([, v], i) => (v.home = homes[i]));
  }

  /** The town stockpile that supplies construction materials, created on
   *  first need at the camp's stockpile (haulers fetch from it, so at the map corner
   *  every build sent the whole town on a trek). */
  ensureTownStockpile(): Entity {
    if (!this.townStockpile) {
      this.townStockpile = this.world.createEntity();
      const at = this.campPlan?.stockpile ?? this.camp;
      this.world.addComponent(this.townStockpile, Position, { x: at.x, y: at.y });
      this.world.addComponent(this.townStockpile, Stockpile, {
        type: 'stockpileYard',
        capacityKg: 20000,
        coldStorage: false,
      });
      // Camp chores gather into it (campChores): assign jobs again, as a town
      // loaded from here does, rather than at the next hour.
      this.jobsHour = -1;
    }
    return this.townStockpile;
  }

  /** The construction weather last drawn: today's, or yesterday's before the
   *  construction system has run on a new day. Pure read. */
  lastConstructionWeather(): Weather {
    return {
      season: this.clock.season,
      temperature: this.constructionTemperature,
      precipitation: this.constructionPrecipitation,
    };
  }

  /** Buildings by type that can be worked: finished, possibly damaged, not ruined. */
  workingBuildingCounts(): Map<string, number> {
    const counts = new Map<string, number>();
    for (const [, b] of this.world.query(Building)) {
      if (WORKING_STATES.has(b.state)) counts.set(b.typeId, (counts.get(b.typeId) ?? 0) + 1);
    }
    return counts;
  }

}
