/**
 * The townsfolk as ECS villagers and genealogy records, kept in step: founding,
 * arrivals, births, deaths and rebuilding them from a save.
 */
import simData from '../../data/sim.json';
import { DAYS_PER_MONTH, MONTHS_PER_YEAR } from './config.js';
import { World, type Entity } from './ecs.js';
import type { CampTile } from './camp.js';
import { Clothing, Movement, NeedsComponent, Villager, type Needs, type SkillSet, type TraitSet } from './villager.js';
import type { DeathCause } from './needs.js';
import { MindComponent } from './mind.js';
import { KnowledgeComponent } from './knowledge.js';
import { Position } from './position.js';
import { Hauling } from './haul.js';
import { townWorkLoads } from './booked-loads.js';
import { restoreSkills, type SavedSkills } from './skills-save.js';
import { startingCoat } from './coats.js';
import { childTraits, settlerTraits } from './traits.js';
import { tuning, type SimContext } from './town-types.js';
import type { Town } from './town.js';

/** Default skills for founding settlers; skills are wired in later steps. */
const defaultSkills: SkillSet = {
  farming: 0,
  woodcutting: 0,
  building: 0,
  hunting: 0,
  crafting: 0,
  healing: 0,
  teaching: 0,
};

/** How often each villager thinks (game minutes). Staggered by entity id so
 *  all agents do not think on the same tick. */
const MIND_THINK_INTERVAL = 60;

/** Kill `count` villagers, attributing each death to `genealogyCause` so the
 *  deaths-by-cause buckets reflect the real cause instead of lumping every
 *  disaster death into 'other'. */
export function applyKill(town: Town, count: number, genealogyCause: DeathCause = 'health'): void {
  const actual = Math.min(count, town.state.population);
  town.state.population -= actual;
  town.state.deathsThisYear += actual;
  town.state.deathsByCause[genealogyCause] += actual;
  for (let i = 0; i < actual; i++) {
    const victimId = town.genealogy.recordDeath(genealogyCause);
    if (victimId === null) break; // nobody left to kill
    // Keep the ECS villager in sync with the genealogy: a disaster death
    // must mark the settler dead so lifecycle processing (courtship,
    // conception, birth attribution) does not treat them as alive.
    const entity = town.genealogyToEntity.get(victimId);
    if (entity !== undefined && town.world) {
      const v = town.world.getComponent(entity, Villager);
      if (v && !v.dead) {
        v.dead = true;
        v.causeOfDeath = genealogyCause;
      }
    }
  }
}

/** The camp spot of the `n`th settler to arrive, where it spawns and idles;
 *  without a camp, a 16-wide block beside the camp origin. */
function campSpot(town: Town, n: number): CampTile {
  const spots = town.campPlan?.spots ?? [];
  if (spots.length > 0) return spots[n % spots.length];
  return { x: town.camp.x + (n % 16), y: town.camp.y + Math.floor(n / 16) };
}

/**
 * Map genealogy record ids to their world entities in creation order. The
 * two are kept positionally in sync: the i-th living/recorded villager maps
 * to the i-th world entity with a Villager component. Non-villager entities
 * (construction sites, stockpiles, haul jobs) interleave with entity ids, so
 * entity - 1 is never a valid genealogy index.
 */
export function rebuildLifecycleMap(town: Town, world: World): void {
  town.genealogyToEntity.clear();
  town.entityToGenealogy.clear();
  let i = 0;
  for (const [e] of world.query(Villager)) {
    town.genealogyToEntity.set(i, e);
    town.entityToGenealogy.set(e, i);
    i += 1;
  }
}

/**
 * Reconcile the lifecycle system's ECS mutations (births and deaths) with
 * the settlement's population count and the genealogy. Runs after
 * lifecycle.tick() each tick. `births`/`deaths` come from lifecycle.tick();
 * `needsDeathsThisTick` is filled by the needs system just before lifecycle
 * runs. Processing events directly avoids re-scanning the whole world.
 */
export function reconcileLifecycle(
  town: Town,
  ctx: SimContext,
  births: Entity[],
  deaths: Array<{ entity: Entity; cause: DeathCause }>,
): void {
  const world = town.world;
  if (world === null) return;
  if (births.length === 0 && deaths.length === 0 && town.needsDeathsThisTick.length === 0) return;

  const processed = new Set<Entity>();

  // Needs-driven deaths (from the needs system, ran just before lifecycle).
  for (const { entity, cause } of town.needsDeathsThisTick) {
    if (processed.has(entity)) continue;
    processed.add(entity);
    applyVillagerDeath(town, ctx, entity, cause);
  }

  // Lifecycle deaths (old age, infant mortality).
  for (const { entity, cause } of deaths) {
    if (processed.has(entity)) continue;
    processed.add(entity);
    applyVillagerDeath(town, ctx, entity, cause);
  }

  // Lifecycle births: mirror each newborn into the genealogy with its real
  // parents, then count it in the population.
  for (const entity of births) {
    if (processed.has(entity)) continue;
    processed.add(entity);
    const v = world.getComponent(entity, Villager);
    if (!v || v.dead) continue; // stillborn: not counted
    const motherGenealogyId = v.mother === null ? null : (town.entityToGenealogy.get(v.mother) ?? null);
    // A father who died during gestation keeps his link: the genealogy
    // records a posthumous child with both parents.
    const fatherGenealogyId = v.father === null ? null : (town.entityToGenealogy.get(v.father) ?? null);
    if (motherGenealogyId === null) continue; // cannot attribute: skip
    const genealogyId = ctx.genealogy.recordChild(motherGenealogyId, fatherGenealogyId, ctx.tick, v.sex);
    town.genealogyToEntity.set(genealogyId, entity);
    town.entityToGenealogy.set(entity, genealogyId);
    v.traits = traitsFor(town, genealogyId, v.mother, v.father);
    world.addComponent(entity, Clothing, { condition: startingCoat(genealogyId) }); // a hand-me-down
    ctx.state.population += 1;
    ctx.state.birthsThisYear += 1;
  }
}

/** The traits of genealogy record `id`: its own when it came from elsewhere, or
 *  taken after its parents, the mother alone when no father is known. */
function traitsFor(
  town: Town,
  id: number,
  mother: Entity | null | undefined,
  father: Entity | null | undefined,
): TraitSet {
  const of = (parent: Entity | null | undefined): TraitSet | undefined =>
    parent == null ? undefined : town.world.getComponent(parent, Villager)?.traits;
  const hers = of(mother);
  return hers ? childTraits(town.seed, id, hers, of(father) ?? hers) : settlerTraits(town.seed, id);
}

/**
 * Record one villager death in the genealogy and fold it into the
 * settlement's population and deaths-by-cause counts.
 */
function applyVillagerDeath(town: Town, ctx: SimContext, entity: Entity, cause: DeathCause): void {
  const genealogyId = town.entityToGenealogy.get(entity);
  if (genealogyId === undefined) return; // not a tracked villager
  const record = ctx.genealogy.getVillagers()[genealogyId];
  if (record === undefined) return;
  // The genealogy record may already be marked dead by genealogy.ageDay()
  // (old-age); recordDeathById is idempotent (returns false) but we still
  // fold the population count once, guarded by the `processed` set in the
  // caller so an entity is never counted twice.
  ctx.genealogy.recordDeathById(genealogyId, cause);
  ctx.state.population = Math.max(0, ctx.state.population - 1);
  ctx.state.deathsThisYear += 1;
  ctx.state.deathsByCause[cause] += 1;
}

/** The components every villager entity carries beyond Villager, Position
 *  and Needs, with a coat of condition `coat`. */
function addSettlerComponents(town: Town, entity: Entity, coat: number): void {
  town.world.addComponent(entity, Clothing, { condition: coat });
  town.world.addComponent(entity, KnowledgeComponent);
  town.world.addComponent(entity, Hauling);
  town.world.addComponent(entity, MindComponent, MIND_THINK_INTERVAL);
  // Without it the movement system never walks the villager anywhere:
  // not home, not to work (devlog 24 bug 2).
  town.world.addComponent(entity, Movement);
}

/**
 * Bring an admitted migrant group into the town as `count` adults: one man
 * and one woman in turn, aged like the founders, arriving at the camp. Each
 * gets a genealogy record (no parents, `bornTick` = arrival) and a villager
 * entity built as a founder's is, so it eats, works, marries, has children
 * and dies like everyone else, and a save restores it as a founder-like
 * record (rebuildWorldFromGenealogy). Until docs/devlog/30 an admitted group
 * only added grain, so no newcomer ever lived in the town (M3).
 */
export function admitSettlers(town: Town, count: number, tick: number): void {
  const daysPerYear = DAYS_PER_MONTH * MONTHS_PER_YEAR;
  const minAge = simData.villager.startingAgeMinYears;
  const maxAge = simData.villager.startingAgeMaxYears;
  for (let i = 0; i < count; i++) {
    const sex: 'male' | 'female' = i % 2 === 0 ? 'male' : 'female';
    const ageDays = town.rng.nextInt(minAge * daysPerYear, maxAge * daysPerYear);
    const genealogyId = town.genealogy.recordMigrant(sex, ageDays, tick);
    const record = town.genealogy.getVillagers()[genealogyId]!;
    // Its camp spot by order of arrival, as a restore gives it (rebuildWorldFromGenealogy).
    const spot = campSpot(town, town.genealogy.getVillagers().filter((r) => r.mother === null).length - 1);
    const entity = town.world.createEntity();
    town.world.addComponent(entity, Villager, {
      name: record.name,
      sex,
      ageYears: record.ageDays / daysPerYear,
      mother: null,
      father: null,
      spouse: null,
      children: [],
      traits: settlerTraits(town.seed, genealogyId),
      skills: defaultSkills,
      weightLimitKg: simData.villager.weightLimitKg,
      home: null, // the lifecycle re-spreads homes on the next tick (population changed)
      workplace: null,
      homeTile: [spot.x, spot.y],
    });
    town.world.addComponent(entity, Position, { x: spot.x, y: spot.y });
    town.world.addComponent(entity, NeedsComponent);
    addSettlerComponents(town, entity, startingCoat(genealogyId));
    town.genealogyToEntity.set(genealogyId, entity);
    town.entityToGenealogy.set(entity, genealogyId);
    town.state.population += 1;
  }
}

/**
 * (Re)build the ECS world from the genealogy's villager records, so the
 * settlers that own needs and can die are kept in sync with the restored
 * aggregate population. Used at init and after setState().
 */
export function rebuildWorldFromGenealogy(
  town: Town,
  savedNeeds?: Needs[],
  savedSkills?: SavedSkills[],
  savedCoats?: readonly number[],
): void {
  town.world = new World();
  town.townStockpile = null; // its entity belonged to the old world
  town.homesPopulation = NaN; // the first lifecycle tick re-spreads homes, as a continuous run has
  town.jobs = new Map(); // entities are new: the next tick reassigns jobs
  town.jobsHour = -1;
  town.workLoads = townWorkLoads(town); // its kept load jobs were old-world entities
  town.lifeMood = null; // recomputed from the restored genealogy on the next tick
  town.situationMood = null; // keyed by old-world entities

  const weightLimitKg = simData.villager.weightLimitKg;
  const daysPerYear = DAYS_PER_MONTH * MONTHS_PER_YEAR;
  const houseCapacity = tuning.houseCapacity;
  const numHouses = town.state.houses;
  const homeOccupants = new Array(numHouses > 0 ? numHouses : 1).fill(0);
  let nextHomeIndex = 0;
  let needIndex = 0;
  /** genealogy record id -> world entity id, built as villagers are created. */
  const genealogyIdToEntity = new Map<number, Entity>();
  /** Settlers who arrived (founders, migrants: no mother) so far. */
  let arrivals = 0;
  for (const record of town.genealogy.getVillagers()) {
    const entity = town.world.createEntity();
    // An arrival spawns on its camp spot; a child's home tile is its
    // mother's, as LifecycleSystem.births gives it in a continuous run.
    const motherTile =
      record.mother === null
        ? undefined
        : town.world.getComponent(genealogyIdToEntity.get(record.mother) ?? -1, Villager)?.homeTile;
    const spot =
      record.mother === null ? campSpot(town, arrivals++) : { x: motherTile?.[0] ?? 0, y: motherTile?.[1] ?? 0 };
    const spawnX = spot.x;
    const spawnY = spot.y;
    // Assign a home matching the continuous run: founders are placed
    // round-robin at construction; a child is born into its mother's home
    // (LifecycleSystem.births sets home: mother.home). Genealogy records are
    // founders first then children in birth order, so a child's mother was
    // created earlier in this loop and her entity/home already exist.
    // Restoring must reproduce this placement, otherwise a child lands in a
    // different home than in a continuous run, homeHasSpace changes, and
    // conception (hence population) diverges after save/load.
    let homeId: number | null = null;
    if (numHouses > 0) {
      if (record.mother !== null) {
        const motherEntity = genealogyIdToEntity.get(record.mother);
        const mother = motherEntity === undefined ? undefined : town.world.getComponent(motherEntity, Villager);
        homeId = mother?.home ?? null;
      } else {
        for (let k = 0; k < numHouses; k++) {
          const idx = (nextHomeIndex + k) % numHouses;
          if (homeOccupants[idx] < houseCapacity) {
            homeId = idx;
            homeOccupants[idx] += 1;
            nextHomeIndex = (idx + 1) % numHouses;
            break;
          }
        }
      }
    }
    town.world.addComponent(entity, Villager, {
      name: record.name,
      sex: record.sex,
      ageYears: record.ageDays / daysPerYear,
      // Family links (mother, father, spouse, children) are genealogy ids;
      // translate them to entity ids after every villager exists.
      mother: null,
      father: null,
      spouse: null,
      children: [],
      traits: traitsFor(
        town,
        record.id,
        record.mother === null ? null : genealogyIdToEntity.get(record.mother),
        record.father === null ? null : genealogyIdToEntity.get(record.father),
      ),
      skills: defaultSkills,
      weightLimitKg,
      home: homeId,
      workplace: null,
      homeTile: [spawnX, spawnY],
    });
    // A child born during the run has no Position in a continuous run either
    // (LifecycleSystem.births adds only Villager and LifeStage); giving it one on
    // load would put it in the saved construction positions and diverge.
    if (record.mother === null) {
      town.world.addComponent(entity, Position, { x: spawnX, y: spawnY });
    }
    // Needs and skills are parallel to the genealogy, so the index advances for every record.
    const recordSkills = savedSkills?.[needIndex];
    if (recordSkills) restoreSkills(town.world, entity, recordSkills);
    const recordNeeds = savedNeeds?.[needIndex++];
    // A child born during the run (it has a recorded mother; founders do not) has
    // no NeedsComponent in a continuous run (LifecycleSystem.births adds only
    // Villager and LifeStage). Giving it needs on load would let the needs and mind
    // systems tick it, so a loaded town would diverge from a continuous run.
    if (record.mother === null) {
      town.world.addComponent(entity, NeedsComponent, recordNeeds);
    }
    addSettlerComponents(town, entity, savedCoats?.[record.id] ?? startingCoat(record.id));
    if (record.dead) {
      const villager = town.world.getComponent(entity, Villager);
      if (villager) {
        villager.dead = true;
        villager.causeOfDeath = record.causeOfDeath ?? 'other';
      }
    }
    genealogyIdToEntity.set(record.id, entity);
  }
  // Translate genealogy ids into entity ids for every family link.
  for (const record of town.genealogy.getVillagers()) {
    const entity = genealogyIdToEntity.get(record.id)!;
    const villager = town.world.getComponent(entity, Villager)!;
    villager.mother = record.mother === null ? null : genealogyIdToEntity.get(record.mother)!;
    villager.father = record.father === null ? null : genealogyIdToEntity.get(record.father)!;
    villager.spouse = record.spouse === null ? null : genealogyIdToEntity.get(record.spouse)!;
    villager.children = record.children.map((c) => genealogyIdToEntity.get(c)!);
  }
  // Rebuild the genealogy-to-entity map: villagers were created in genealogy
  // order, so the i-th record maps to the i-th world entity.
  rebuildLifecycleMap(town, town.world);
  const tents = town.campPlan?.tents ?? new Array<CampTile>(tuning.startingHouses).fill(town.camp);
  town.households.reset(town.world, tents);
}
