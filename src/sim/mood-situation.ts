/**
 * Each villager's `Situation` (mood.ts) read from the live world: the home
 * they were given, their living family, their skill at the job they hold and
 * the town's food variety. Housed villagers share one daily routine and so
 * the same felt needs; this is what still sets one villager's mood apart
 * from another's (BRIEF: wellbeing by house, food, family and work).
 *
 * Homes are indices (Settlement.rebalanceHomes, camp.ts spreadHomes): the
 * founders' tents 0..tents-1, then the town's housing buildings in entity
 * order, ordered houses not yet built counting as unfinished.
 */
import type { Entity, World } from './ecs.js';
import { Building, buildingType } from './building.js';
import { ITEM_TYPES } from './items.js';
import { Villager } from './villager.js';
import type { Job } from './jobs.js';
import type { VillagerRecord } from './genealogy.js';
import { familyOf, situationMood } from './mood.js';

export interface SituationSources {
  readonly world: World;
  /** How many leading home indices are camp tents. */
  readonly tents: number;
  readonly jobs: ReadonlyMap<Entity, Job>;
  readonly genealogyOf: ReadonlyMap<Entity, number>;
  readonly records: ReadonlyArray<VillagerRecord>;
  /** The town's item stocks (economy), by item id. */
  readonly stocks: ReadonlyMap<string, number>;
}

/** Kinds of edible item in store. */
export function foodVariety(stocks: ReadonlyMap<string, number>): number {
  let kinds = 0;
  for (const [id, qty] of stocks) {
    const type = ITEM_TYPES.get(id);
    if (type?.edible && type.calories > 0 && qty > 0) kinds++;
  }
  return kinds;
}

/** What a home index is: 'tent', a standing housing type id, 'unfinished',
 *  or null for no home. */
export function homeKind(home: number | null, tents: number, houses: ReadonlyArray<string | null>): string | null {
  if (home === null) return null;
  if (home < tents) return 'tent';
  return houses[home - tents] ?? 'unfinished';
}

/** Situation mood offset (mood.ts situationMood) per living villager entity. */
export function situationMoods(src: SituationSources): Map<Entity, number> {
  // Housing buildings in entity order: the type when it stands (lived in),
  // null while still being built.
  const houses: Array<string | null> = [];
  for (const [, b] of src.world.query(Building)) {
    if (buildingType(b.typeId).category !== 'housing') continue;
    houses.push(b.state === 'active' || b.state === 'damaged' ? b.typeId : null);
  }
  const family = familyOf(src.records);
  const variety = foodVariety(src.stocks);
  // Who sleeps under each roof (genealogy ids, -1 when unknown).
  const living = Array.from(src.world.query(Villager)).filter(([, v]) => !v.dead);
  const residents = new Map<number, number[]>();
  const homeOf = new Map<number, number | null>(); // genealogy id → home
  for (const [entity, v] of living) {
    const gid = src.genealogyOf.get(entity);
    if (gid !== undefined) homeOf.set(gid, v.home);
    if (v.home === null) continue;
    const list = residents.get(v.home) ?? [];
    list.push(src.genealogyOf.get(entity) ?? -1);
    residents.set(v.home, list);
  }
  const out = new Map<Entity, number>();
  for (const [entity, v] of living) {
    const gid = src.genealogyOf.get(entity);
    const kin = gid === undefined ? undefined : family[gid];
    const job = src.jobs.get(entity);
    const housemates = v.home === null ? [] : residents.get(v.home)!;
    // Housemates other than themselves and their kin (the -1 of an unknown
    // villager is a stranger to everyone, themselves included once).
    const strangers = housemates.filter((h) => !kin?.kin.includes(h)).length - 1;
    out.set(
      entity,
      situationMood({
        home: homeKind(v.home, src.tents, houses),
        strangers: Math.max(0, strangers),
        // Married and living together: a spouse housed elsewhere is kin, not home.
        spouse:
          gid !== undefined && kin !== undefined && kin.spouse && v.home !== null &&
          homeOf.get(src.records[gid].spouse!) === v.home,
        children: kin?.children ?? 0,
        kin: kin?.kin.length ?? 0,
        jobSkill: job ? v.skills[job.skill] : null,
        foodVariety: variety,
      }),
    );
  }
  return out;
}
