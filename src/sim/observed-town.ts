/**
 * What an observer (worker, UI, balance, tests) can ask a town: plain reads
 * that change nothing. A new piece of the town answers its own questions in
 * its own module, taking the town, rather than adding one here.
 */
import { campGround, type CampOrigin, type CampTile } from './camp.js';
import { Building } from './building.js';
import { builtTiles, takenTiles } from './built-tiles.js';
import type { DisasterEvent } from './disasters.js';
import { EconomySystem, fieldRipe, fieldSown, HARVEST_MINUTES } from './economy.js';
import type { Entity, World } from './ecs.js';
import type { VillagerRecord } from './genealogy.js';
import { HaulJob, Hauling, carriedItem } from './haul.js';
import type { HomeStockView } from './home-stock.js';
import { MindComponent } from './mind.js';
import type { LifeEnd } from './needs.js';
import { Position } from './position.js';
import type { SkillId } from './skills-social.js';
import { Stockpile } from './storage.js';
import { indoorsForEvening } from './systems/evening.js';
import { loadWork, loggingOf } from './systems/logging.js';
import { tuning, type SettlementSnapshot } from './town-types.js';
import { Town } from './town.js';
import { NeedsComponent, Villager, type Sex } from './villager.js';
import { loadProgress, workLoadOf } from './work-loads.js';

export class ObservedTown extends Town {
  /** The skill `entity` works at: their job's (src/sim/jobs.ts), or null
   *  while unemployed (drawn idle, not in some trade's pose). */
  skillForVillager(entity: Entity): SkillId | null {
    return this.jobs.get(entity)?.skill ?? null;
  }

  /** The tile `entity` stands on at its job (src/sim/jobs.ts), or null while
   *  it has none. */
  jobTileOf(entity: Entity): readonly [number, number] | null {
    return this.jobs.get(entity)?.tile ?? null;
  }

  /** How far `entity`'s work is (0..1): a builder's site (building.ts
   *  siteProgress), a logger's tree (systems/logging.ts), anyone else's next
   *  load (work-loads.ts loadProgress). Null while it is not at work, and for a
   *  logger with no tree to fell. */
  workProgress(entity: Entity): number | null {
    const mind = this.world.getComponent(entity, MindComponent);
    if (!mind || !this.isAtWork(entity, mind)) return null;
    const site = this.world.getComponent(this.jobs.get(entity)!.workplace, Building)?.siteProgress();
    return (
      site ??
      loggingOf(this)?.progress(entity) ??
      (loadWork(this, entity) && loadProgress(this.clock.ticks, this.turnOf(entity)))
    );
  }

  /** The tree `entity` stands chopping, or null. */
  treeBeingFelled(entity: Entity): readonly [number, number] | null {
    return this.workProgress(entity) === null ? null : (loggingOf(this)?.treeOf(entity) ?? null);
  }

  /** The load `entity` is making at its job: `made` whole units so far of the
   *  `of` it will carry off (work-loads.ts workLoadOf). Null while it is not at work
   *  or its work makes no goods. */
  loadInHand(entity: Entity): { type: string; made: number; of: number } | null {
    const progress = this.workProgress(entity);
    if (progress === null) return null;
    const load = workLoadOf(this.world, loadWork(this, entity) ?? { entity, ...this.jobs.get(entity)! });
    return load && { type: load.type, made: Math.floor(load.quantity * progress), of: load.quantity };
  }

  /** Goods lying in the town stockpile, by item type (empty before it exists). */
  getStockpileGoods(): ReadonlyMap<string, number> {
    const yard = this.townStockpile ? this.world.getComponent(this.townStockpile, Stockpile) : undefined;
    return new Map([...(yard?.stacks ?? [])].map(([id, s]) => [id, s.quantity]));
  }

  /** Every home someone can live in, by home index (tents first, then the
   *  houses as jobs.ts assignHomeTiles numbers them): its residents and its
   *  own food and firewood. Pure read. */
  getHomeStocks(): HomeStockView[] {
    return this.households.view();
  }

  /** True while `entity` serves a haul job that is past pickup (carrying). */
  isCarrying(entity: Entity): boolean {
    const job = this.world.getComponent(entity, Hauling)?.jobEntity;
    if (job === null || job === undefined) return false;
    return this.world.getComponent(job, HaulJob)?.state === 'carrying';
  }

  /** Game minutes elapsed since the world started. */
  getTickCount(): number {
    return this.clock.ticks;
  }

  /** Current snapshot: clock state plus all completed yearly records. */
  snapshot(): SettlementSnapshot {
    return {
      clock: {
        ticks: this.clock.ticks,
        year: this.clock.year,
        month: this.clock.month,
        dayOfMonth: this.clock.dayOfMonth,
        timeOfDay: this.clock.timeOfDay,
        season: this.clock.season,
      },
      records: [...this.state.records],
    };
  }

  getPopulation(): number {
    return this.state.population;
  }

  getFood(): number {
    return this.state.food;
  }

  /** Active fields; each produces farmYieldPerYear food per year. */
  getFarms(): number {
    return this.state.farms;
  }

  /** Houses built; each provides houseCapacity housing slots. */
  getHouses(): number {
    return this.state.houses;
  }

  /** Total housing slots (houses * houseCapacity). */
  getHousingCapacity(): number {
    return this.state.houses * tuning.houseCapacity;
  }

  /** Road tiles ("x,y") laid by the council, for the worker to build site context. */
  /** Living villagers per home slot (index == home id); unhoused villagers are not counted. */
  getHomeOccupancy(): number[] {
    return this.countHomeOccupancy([]);
  }

  getRoadTiles(): ReadonlySet<string> {
    return this.state.roadTiles;
  }

  /** Council-placed construction sites (tile + building type), for site context. */
  getBuildings(): ReadonlyArray<{ readonly x: number; readonly y: number; readonly typeId: string }> {
    return this.state.buildings;
  }

  /** The founders' camp tile (settlers spawn around it). */
  getCamp(): CampOrigin {
    return this.camp;
  }

  /** Where the living live: in a tent, in a standing house, and how many
   *  tents are still lived in. The rest wait on an unfinished house or have
   *  no home, and sleep at the camp. */
  getHousing(): { living: number; inTents: number; inHouses: number; tentsLivedIn: number } {
    const tents = tuning.startingHouses;
    const standing = this.houseStanding();
    const homes = this.livingHomes();
    const inTents = homes.filter((h) => h !== null && h < tents).length;
    const inHouses = homes.filter((h) => h !== null && h >= tents && standing[h - tents] === true).length;
    const tentsLivedIn = new Set(homes.filter((h) => h !== null && h < tents)).size;
    return { living: homes.length, inTents, inHouses, tentsLivedIn };
  }

  /** The camp ground (camp.ts campGround); the council keeps its building
   *  sites off it. Empty without a camp. */
  getCampTiles(): ReadonlyArray<CampTile> {
    return this.campPlan ? campGround(this.campPlan) : [];
  }

  /** The tiles under every building, as tileKeys. */
  getBuiltTiles(): ReadonlySet<number> {
    return builtTiles(this.world);
  }

  /** Those and the camp ground, where no new building goes. */
  getTakenTiles(): ReadonlySet<number> {
    return takenTiles(this.world, this.campPlan);
  }

  /** The settlement's villagers with their current needs, for inspection and tests. */
  getVillagers(): Array<{
    entity: Entity;
    name: string;
    sex: Sex;
    ageYears: number;
    dead: boolean;
    causeOfDeath: LifeEnd | null;
    health: number;
    hunger: number;
    thirst: number;
    warmth: number;
    rest: number;
    skills: Record<SkillId, number>;
    /** The villager's current mood score (0..1), computed from needs, recent
     *  events and relationships. */
    mood: number;
    /** The villager's current goal id, or null when idle. */
    currentGoalId: string | null;
    /** The ids of the actions in the villager's current plan. */
    currentPlan: string[];
    /** The skill the villager practises at 'work at job' (what its work
     *  looks like); null while unemployed. */
    workSkill: SkillId | null;
    /** True while the villager works its job right now: goal 'work' and
     *  standing on its job tile. Only then is it drawn in its work pose. */
    atWork: boolean;
    /** True while the villager carries a haul load to its destination. */
    carrying: boolean;
    /** The good it carries (e.g. 'log'), or null while it carries nothing. */
    carryingItem: string | null;
    /** True while the villager sleeps at home: goal 'sleep' and standing on
     *  its home tile. It is indoors (its house or tent), so the renderer does
     *  not draw it standing outside. */
    asleep: boolean;
    /** True while it sits awake in its house of an evening
     *  (systems/evening.ts): not drawn outside either. */
    indoors: boolean;
  }> {
    const out: Array<{
      entity: Entity;
      name: string;
      sex: Sex;
      ageYears: number;
      dead: boolean;
      causeOfDeath: LifeEnd | null;
      health: number;
      hunger: number;
      thirst: number;
      warmth: number;
      rest: number;
      skills: Record<SkillId, number>;
      /** The villager's current mood score (0..1). */
      mood: number;
      currentGoalId: string | null;
      currentPlan: string[];
      workSkill: SkillId | null;
      atWork: boolean;
      carrying: boolean;
      carryingItem: string | null;
      asleep: boolean;
      indoors: boolean;
    }> = [];
    for (const [entity, villager, needs, mind] of this.world.query(Villager, NeedsComponent, MindComponent)) {
      out.push({
        entity,
        name: villager.name,
        sex: villager.sex,
        ageYears: villager.ageYears,
        dead: villager.dead,
        causeOfDeath: villager.causeOfDeath,
        health: needs.health,
        hunger: needs.hunger,
        thirst: needs.thirst,
        warmth: needs.warmth,
        rest: needs.rest,
        skills: villager.skills,
        /** The villager's current mood score (0..1), computed this tick. */
        mood: needs.mood,
        currentGoalId: mind.currentGoalId,
        currentPlan: mind.currentPlan.map((step) => step.actionId),
        workSkill: this.skillForVillager(entity),
        atWork: this.isAtWork(entity, mind),
        carrying: this.isCarrying(entity),
        carryingItem: carriedItem(this.world, entity),
        asleep: !villager.dead && this.isAsleep(entity, mind),
        indoors: !villager.dead && indoorsForEvening(this, entity, villager, mind.currentGoalId),
      });
    }
    return out;
  }

  /** Villagers with their current tile position, for the renderer/worker feed.
   *  Entity ids are stable (never reused) so the renderer can track a villager
   *  across ticks.
   */
  getVillagerPositions(): ReadonlyArray<{ entity: number; x: number; y: number }> {
    const out: Array<{ entity: number; x: number; y: number }> = [];
    for (const [entity, , pos] of this.world.query(Villager, Position)) {
      out.push({ entity, x: pos.x, y: pos.y });
    }
    return out;
  }

  /** Whether the hearth of building `entity` burns today: a sound (active)
   *  house in the heating season whose household has wood of its own
   *  (home-stock.ts). Not a damaged one: fire can mark a site never built so. Each house lights and goes out by itself. Pure read. */
  hearthBurning(entity: Entity): boolean {
    if (!EconomySystem.heatingSeason(this.clock.season)) return false;
    const building = this.world.getComponent(entity, Building);
    if (!building || building.state !== 'active') return false;
    const home = this.households.stockIn(entity);
    return home !== null && (home.lit || home.firewoodKg > 0);
  }

  /** Today's wind in world tiles per unit (the vector fire spreads along).
   *  Pure read. */
  getWind(): { dx: number; dy: number } {
    return this.disasters.wind;
  }

  /** Every burning tile of the disaster system, as world tiles. Pure read. */
  getBurningTiles(): Array<{ x: number; y: number }> {
    return this.disasters.burningTiles().map((t) => this.disasterToWorld(t.x, t.y));
  }

  /**
   * Every economy field, in creation order, with the world tiles it covers:
   * field i lies on the i-th 'field' building (in entity order). A field with
   * no field building has no tiles. `crop` null means fallow; `sown` is
   * false while the ground is bare (fallow, or waiting for the sowing month,
   * economy fieldSown); `ripe` once it stands ready to cut, and `cut` is how
   * far that work has come, 0..1. Pure read.
   */
  getFields(): Array<{
    crop: string | null;
    sown: boolean;
    growth: number;
    ripe: boolean;
    cut: number;
    fertility: number;
    tiles: Array<{ x: number; y: number }>;
  }> {
    const plots = this.getBuildingSites().filter((b) => b.typeId === 'field');
    return this.economy.getFields().map((f, i) => {
      const plot = plots[i];
      const tiles = plot ? plot.footprint.map((t) => ({ x: plot.x + t.dx, y: plot.y + t.dy })) : [];
      return {
        crop: f.crop,
        sown: fieldSown(f),
        growth: f.growth,
        ripe: fieldRipe(f),
        cut: f.cutMinutes / HARVEST_MINUTES,
        fertility: f.fertility,
        tiles,
      };
    });
  }

  /** Read-only view of the ECS world for the observer inspector: the world
   *  plus the genealogy id <-> entity id maps. Callers must not mutate it. */
  agentView(): {
    readonly world: World;
    entityOf(genealogyId: number): Entity | null;
    genealogyOf(entity: Entity): number | null;
  } {
    return {
      world: this.world,
      entityOf: (id) => this.genealogyToEntity.get(id) ?? null,
      genealogyOf: (e) => this.entityToGenealogy.get(e) ?? null,
    };
  }

  /** Disaster census: one entry per naturally-occurring disaster event, newest last. */
  getDisasterEvents(): ReadonlyArray<DisasterEvent> {
    return [...this.disasterEvents];
  }

  /** Production chains the economy has run at least once (its audit names). Pure read. */
  getExercisedChains(): string[] {
    return [...this.economy.exercised()];
  }

  /** Every villager record, living and dead, for genealogy analysis. Pure read. */
  getGenealogyRecords(): ReadonlyArray<VillagerRecord> {
    return this.genealogy.getVillagers();
  }
}
