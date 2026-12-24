import type { ComponentClass, Entity, World } from './ecs.js';

/**
 * A `World.query` asked every game minute. `rows(world)` is the very list
 * `world.query(...classes)` hands out, without finding the class list again on
 * each ask: a dozen systems ask, and most ticks change nothing. Make one per
 * module, not per call. A query asked hourly or daily calls `World.query`.
 */
export class StandingQuery<T extends object[]> {
  private readonly classes: { [K in keyof T]: ComponentClass<T[K]> };
  private world: World | null = null;
  private version = -1;
  private last: ReadonlyArray<[Entity, ...T]> = [];

  constructor(...classes: { [K in keyof T]: ComponentClass<T[K]> }) {
    this.classes = classes;
  }

  rows(world: World): ReadonlyArray<[Entity, ...T]> {
    const version = world.structureVersion;
    if (world !== this.world || version !== this.version) {
      this.last = world.query<T>(...this.classes);
      this.world = world;
      this.version = version;
    }
    return this.last;
  }
}
