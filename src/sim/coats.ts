/**
 * Coats (BRIEF "Tools and clothing wear out ... Worn clothing gives less
 * warmth"). Every villager wears one coat (villager.ts `Clothing`), which
 * wears thin with use. Once it is worn out its wearer walks to storage, takes
 * one 'clothing' out of the town store and puts it on there: a `coat`
 * `HaulJob` that `HaulSystem` walks (haul.ts). That is the only thing the
 * town's clothing is used up by.
 *
 * Villagers born in town have no place on the map (lifecycle.ts births), so
 * they are handed theirs straight from the store, one coat each all the same.
 *
 * Deterministic: takers are picked by saved state only, never by entity id.
 */
import type { Entity, World } from './ecs.js';
import type { FoodStore } from './food-draw.js';
import { HaulJob, Hauling, sendOnTrip } from './haul.js';
import { nearestStorage } from './home-stock.js';
import { Position } from './position.js';
import { fendsForItself } from './rounds.js';
import { Clothing, Villager } from './villager.js';
import { DAYS_PER_MONTH } from './config.js';
import simData from '../../data/tuning.js';

/** Tuning (data/tuning.ts `coats`). */
export interface CoatTuning {
  /** A coat below this condition is worn out: its wearer goes for a new one. */
  readonly replaceBelow: number;
  /** Share of a worker's wear that a villager with no job puts on a coat. */
  readonly idleWearShare: number;
}

export const COAT: CoatTuning = simData.coats;

/** Condition a worker's coat loses a day: new to worn out in the time the
 *  town's books give one coat (economy `wearPerPersonPerMonth.clothing`), so
 *  the tailor's stock target and the real demand are the same number. */
const WORK_WEAR_PER_DAY = ((1 - COAT.replaceBelow) * simData.economy.wearPerPersonPerMonth.clothing) / DAYS_PER_MONTH;

/** Minute of the day the day's wear is counted: noon, with everyone at work. */
export const COAT_WEAR_MINUTE = 12 * 60;

/** Condition of the coat genealogy record `id` first comes in: 0.6 to 1,
 *  spread (golden ratio steps) so the founders' coats do not all go at once. */
export function startingCoat(id: number): number {
  return 1 - 0.4 * ((id * 0.6180339887) % 1);
}

/** One day's wear on every living villager's coat. */
export function wearCoats(world: World): void {
  for (const [, villager, coat] of world.query(Villager, Clothing)) {
    if (villager.dead) continue;
    const share = villager.workplace === null ? COAT.idleWearShare : 1;
    coat.condition = Math.max(0, coat.condition - WORK_WEAR_PER_DAY * share);
  }
}

/** Put a new coat on `entity`. */
export function putOnCoat(world: World, entity: Entity): void {
  const coat = world.getComponent(entity, Clothing);
  if (coat) coat.condition = 1;
}

/** Take one coat out of `store`; returns how many it had to give, 1 or 0.
 *  Coats go out whole: half a coat in the books (a trade) dresses nobody. */
export const takeCoat = (store: FoodStore): number =>
  store.getStock('clothing') >= 1 ? store.withdraw('clothing', 1) : 0;

/**
 * Send everyone in a worn-out coat to storage for a new one, the barest first,
 * never more people than the coats in `store` not yet spoken for. Those who
 * cannot be sent (rounds.ts) are handed theirs. `holdsOne`: a coat lies in that storage.
 */
export function sendForCoats(
  world: World,
  store: FoodStore,
  yard: () => Entity,
  holdsOne: (storage: Entity) => boolean,
): void {
  const inStore = store.getStock('clothing');
  if (inStore < 1) return;
  const takers: Array<{ entity: Entity; condition: number }> = [];
  for (const [entity, villager, coat] of world.query(Villager, Clothing)) {
    if (!villager.dead && coat.condition < COAT.replaceBelow) takers.push({ entity, condition: coat.condition });
  }
  if (takers.length === 0) return;
  takers.sort((a, b) => a.condition - b.condition); // stable: ties keep record order

  let free = Math.floor(inStore);
  for (const [, job] of world.query(HaulJob)) {
    if (job.kind === 'coat' && job.state === 'assigned') free -= job.quantity;
  }
  for (const { entity } of takers) {
    if (free < 1) break;
    const pos = world.getComponent(entity, Position);
    const hauling = world.getComponent(entity, Hauling);
    if (!pos || !hauling || !fendsForItself(world, entity)) {
      if (takeCoat(store) > 0) putOnCoat(world, entity);
      free -= 1;
      continue;
    }
    if (hauling.jobEntity !== null) continue; // busy (or on its way): asked again next hour
    // It puts the coat on where it picks it up: both ends are the storage.
    const storage = nearestStorage(world, yard(), pos, holdsOne);
    sendOnTrip(world, entity, {
      kind: 'coat',
      sourceEntity: storage,
      destEntity: storage,
      typeId: 'clothing',
      quantity: 1,
    });
    free -= 1;
  }
}

/** Validate a saved `clothing` field: one condition in 0..1 per genealogy
 *  record; absent (older saves) means everyone in the coat they came in.
 *  Throws a RangeError before any mutation. */
export function readCoats(value: unknown, villagers: number): number[] {
  if (value === undefined) return Array.from({ length: villagers }, (_, id) => startingCoat(id));
  if (!Array.isArray(value) || value.length !== villagers) {
    throw new RangeError(`settlement.setState: clothing must be an array of ${villagers} entries`);
  }
  return value.map((condition: unknown, i) => {
    if (typeof condition !== 'number' || !(condition >= 0 && condition <= 1)) {
      throw new RangeError(`settlement.setState: clothing entry ${i} must be a number in 0..1`);
    }
    return condition;
  });
}
