/** One town's running systems, in tick order, and who among them has a hook. */
import { remember } from './remember.js';
import type { SimSystem } from './town-types.js';

/** A system known to implement hook `K`. */
export type With<K extends keyof SimSystem> = SimSystem & Required<Pick<SimSystem, K>>;

/** Every hook of SimSystem; the type makes a missing one a compile error. */
const HOOKS: Readonly<Record<Exclude<keyof SimSystem, 'name'>, true>> = {
  onInit: true,
  onTick: true,
  onDay: true,
  onYear: true,
  wakeCalls: true,
  rouse: true,
  motives: true,
  mindFacts: true,
  placeFor: true,
  needsInput: true,
  staffing: true,
  booked: true,
  activity: true,
  restingBecause: true,
  projects: true,
  board: true,
  drainEvents: true,
  saved: true,
};
type Hook = keyof typeof HOOKS;
type SystemClass<S extends SimSystem> = abstract new (...args: never[]) => S;
/** The hooks that answer undefined for what is another system's business. */
type Question = 'placeFor' | 'booked' | 'activity' | 'restingBecause';

/** A list of systems only grows, so its length tells of every change to it. */
const firstOf = remember((kind: SystemClass<SimSystem>, all: readonly SimSystem[], _length: number) =>
  all.find((s) => s instanceof kind),
);

export class SystemList {
  private readonly all: SimSystem[] = [];
  /** Sorted out as systems are added, not on each ask: this is read for every
   *  villager every game minute. */
  private readonly byHook = Object.fromEntries(Object.keys(HOOKS).map((hook) => [hook, []])) as unknown as Record<
    Hook,
    SimSystem[]
  >;
  add(system: SimSystem): void {
    this.all.push(system);
    for (const hook of Object.keys(HOOKS) as Hook[]) if (system[hook] !== undefined) this.byHook[hook].push(system);
  }

  /** The systems that implement `hook`, in tick order. */
  with<K extends Hook>(hook: K): ReadonlyArray<With<K>> {
    return this.byHook[hook] as ReadonlyArray<SimSystem> as ReadonlyArray<With<K>>;
  }

  /** The running system of class `kind`; undefined when this town runs none. */
  find<S extends SimSystem>(kind: SystemClass<S>): S | undefined {
    return firstOf(kind, this.all, this.all.length) as S | undefined;
  }

  /** The system of class `kind`, which every town runs. */
  get<S extends SimSystem>(kind: SystemClass<S>): S {
    const system = this.find(kind);
    if (system === undefined) throw new Error(`this town runs no ${kind.name}`);
    return system;
  }

  /** The answer of the first system whose `hook` has one for `about`;
   *  undefined when it is no system's. */
  ask<K extends Question>(
    hook: K,
    ...about: Parameters<Required<SimSystem>[K]>
  ): ReturnType<Required<SimSystem>[K]> | undefined {
    const systems = this.byHook[hook];
    for (let i = 0; i < systems.length; i++) {
      const answer = (systems[i][hook] as (...about: unknown[]) => ReturnType<Required<SimSystem>[K]> | undefined).call(
        systems[i],
        about[0],
        about[1],
        about[2],
      );
      if (answer !== undefined) return answer;
    }
    return undefined;
  }
}
