/** One town's running systems, in tick order, and who among them has a hook. */
import type { Entity } from './ecs.js';
import type { SimSystem } from './town-types.js';

/** A system known to implement hook `K`. */
export type With<K extends keyof SimSystem> = SimSystem & Required<Pick<SimSystem, K>>;

/** Every hook of SimSystem; the type makes a missing one a compile error. */
const HOOKS: Readonly<Record<Exclude<keyof SimSystem, 'name'>, true>> = {
  onInit: true, onTick: true, onDay: true, onYear: true,
  rouse: true, motives: true, mindFacts: true, placeFor: true, needsInput: true,
  projects: true, board: true, drainEvents: true, saved: true,
};
type Hook = keyof typeof HOOKS;

export class SystemList {
  private readonly all: SimSystem[] = [];
  /** Sorted out as systems are added, not on each ask: this is read for every
   *  villager every game minute. */
  private readonly byHook = Object.fromEntries(Object.keys(HOOKS).map((hook) => [hook, []])) as unknown as Record<Hook, SimSystem[]>;

  add(system: SimSystem): void {
    this.all.push(system);
    for (const hook of Object.keys(HOOKS) as Hook[]) if (system[hook] !== undefined) this.byHook[hook].push(system);
  }

  /** The systems that implement `hook`, in tick order. */
  with<K extends Hook>(hook: K): ReadonlyArray<With<K>> {
    return this.byHook[hook] as ReadonlyArray<SimSystem> as ReadonlyArray<With<K>>;
  }

  /** The system called `name`; undefined when this town runs none. */
  named(name: string): SimSystem | undefined {
    return this.all.find((s) => s.name === name);
  }

  /** Where a system sends `entity` for plan action `actionId` (SimSystem.placeFor). */
  placeFor(entity: Entity, actionId: string): [number, number] | null | undefined {
    for (const system of this.byHook.placeFor as With<'placeFor'>[]) {
      const place = system.placeFor(entity, actionId);
      if (place !== undefined) return place;
    }
    return undefined;
  }
}
