/**
 * Minimal struct-of-arrays ECS for the simulation.
 *
 * - Entities are numeric ids.
 * - Each component type owns one dense array indexed by entity id (SoA, not AoS), so
 *   reading a component is O(1) and cache-friendly.
 * - Each component type also tracks the set of entities that have it (`members`). A
 *   query intersects the smallest member set with the others, so it costs O(matching
 *   entities), not O(all entities). Query results are sorted by entity id, so iteration
 *   order is deterministic and never depends on object property, Map or Set order.
 * - Entity ids are never reused; dead entities keep stale slots that queries skip.
 *
 * Component constructors are typed as `new (...args: unknown[]) => Instance` because the
 * ECS cannot know component constructor arg types; the caller supplies the actual args at
 * construction time. Test components therefore use `...args: unknown[]` constructors so
 * they are directly assignable and their concrete instance types flow through `query`.
 */

export type Entity = number;

/**
 * A component constructor, parameterized by the component instance type.
 * Constructor args are `unknown[]` because the ECS is agnostic to them.
 */
export type ComponentClass<Instance extends object = object> = new (
  ...args: unknown[]
) => Instance;

/**
 * Iterate entities that have all the given components, in entity-id order.
 * A generator keeps the iterator protocol simple and works across build targets.
 */
function* queryComponents<Components extends object[]>(
  stores: unknown[][],
  memberSets: Set<Entity>[],
  klasses: ComponentClass[],
  unordered: ReadonlySet<Set<Entity>>,
): Generator<[Entity, ...Components]> {
  if (klasses.length === 0) {
    return;
  }

  // Iterate the smallest member set; membership checks are O(1).
  let smallestSet = memberSets[0];
  for (let i = 1; i < klasses.length; i++) {
    if (memberSets[i].size < smallestSet.size) {
      smallestSet = memberSets[i];
    }
  }

  const result: [Entity, ...Components][] = [];
  for (const e of smallestSet) {
    let ok = true;
    for (const set of memberSets) {
      if (!set.has(e)) {
        ok = false;
        break;
      }
    }
    if (ok) {
      const comps = klasses.map((_k, i) => stores[i][e]);
      result.push([e, ...comps] as [Entity, ...Components]);
    }
  }

  // Deterministic entity-id order. A Set iterates in insertion order, so a
  // member set filled in ascending id order (the common case: ids only grow)
  // already yields sorted results and the per-query sort is skipped.
  if (unordered.has(smallestSet)) {
    result.sort((a, b) => a[0] - b[0]);
  }
  yield* result;
}

export class World {
  private nextId = 1;
  // Index 0 is unused; entity id = array index. 1 = alive, 0 = dead.
  private alive: Uint8Array = new Uint8Array(1);
  // SoA storage: klass -> dense array indexed by entity id.
  private readonly stores = new Map<ComponentClass, unknown[]>();
  // klass -> set of entity ids that have this component.
  private readonly members = new Map<ComponentClass, Set<Entity>>();
  // Member sets whose insertion order is not ascending entity id (an id was
  // added after a larger one). Only these need sorting at query time.
  private readonly unordered = new Set<Set<Entity>>();
  // Member set -> largest entity id ever inserted into it.
  private readonly maxInserted = new Map<Set<Entity>, Entity>();

  private storeFor(klass: ComponentClass): unknown[] {
    let store = this.stores.get(klass);
    if (!store) {
      store = [];
      this.stores.set(klass, store);
    }
    return store;
  }

  private memberSet(klass: ComponentClass): Set<Entity> {
    let set = this.members.get(klass);
    if (!set) {
      set = new Set();
      this.members.set(klass, set);
    }
    return set;
  }

  private ensureCapacity(id: Entity): void {
    if (id >= this.alive.length) {
      const next = new Uint8Array(id + 1);
      next.set(this.alive);
      this.alive = next;
    }
  }

  /** Create a new entity. Ids increase monotonically and are never reused. */
  createEntity(): Entity {
    const id = this.nextId++;
    this.ensureCapacity(id);
    this.alive[id] = 1;
    return id;
  }

  /** Remove an entity and its component visibility. Component slots stay stale. */
  destroyEntity(entity: Entity): void {
    if (!this.isAlive(entity)) {
      return;
    }
    this.alive[entity] = 0;
    for (const [klass, set] of this.members) {
      if (set.has(entity)) {
        set.delete(entity);
        this.storeFor(klass)[entity] = undefined;
      }
    }
  }

  isAlive(entity: Entity): boolean {
    return entity > 0 && entity < this.alive.length && this.alive[entity] === 1;
  }

  hasComponent(entity: Entity, klass: ComponentClass): boolean {
    return this.isAlive(entity) && this.memberSet(klass).has(entity);
  }

  /**
   * Add a component to an entity and return it. Constructed from the remaining args,
   * so components can be plain classes with constructors.
   */
  addComponent<T extends object>(
    entity: Entity,
    klass: ComponentClass<T>,
    ...ctorArgs: unknown[]
  ): T {
    if (!this.isAlive(entity)) {
      throw new Error(`ecs: addComponent on dead or out-of-range entity ${entity}`);
    }
    const store = this.storeFor(klass as unknown as ComponentClass);
    const comp = new klass(...ctorArgs);
    store[entity] = comp;
    const set = this.memberSet(klass as unknown as ComponentClass);
    if (!set.has(entity)) {
      const max = this.maxInserted.get(set) ?? 0;
      if (entity < max) {
        this.unordered.add(set);
      } else {
        this.maxInserted.set(set, entity);
      }
      set.add(entity);
    }
    return comp;
  }

  getComponent<T extends object>(
    entity: Entity,
    klass: ComponentClass<T>,
  ): T | undefined {
    return this.storeFor(klass as unknown as ComponentClass)[entity] as T | undefined;
  }

  removeComponent<T extends object>(
    entity: Entity,
    klass: ComponentClass<T>,
  ): void {
    const set = this.memberSet(klass as unknown as ComponentClass);
    if (set.has(entity)) {
      set.delete(entity);
      this.storeFor(klass as unknown as ComponentClass)[entity] = undefined;
    }
  }

  /** Iterate entities that have all the given components, in entity-id order. */
  query<T extends object[]>(
    ...klasses: { [K in keyof T]: ComponentClass<T[K]> }
  ): Iterable<[Entity, ...T]> {
    const stores = klasses.map((k) => this.storeFor(k as unknown as ComponentClass));
    const memberSets = klasses.map((k) =>
      this.memberSet(k as unknown as ComponentClass),
    );
    return queryComponents(
      stores,
      memberSets,
      klasses as unknown as ComponentClass[],
      this.unordered,
    );
  }

  /** Number of alive entities (O(n), deterministic index order). */
  get entityCount(): number {
    let n = 0;
    for (let e = 1; e < this.alive.length; e++) {
      if (this.alive[e]) n++;
    }
    return n;
  }
}
