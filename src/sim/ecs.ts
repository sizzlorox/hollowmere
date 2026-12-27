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
 * Entities that have all the given components, in entity-id order. Returns a
 * plain array: queries run many times per tick, and a generator wrapper plus
 * a per-entity closure was a large share of the tick.
 */
function queryComponents<Components extends object[]>(
  stores: unknown[][],
  memberSets: Set<Entity>[],
  unordered: ReadonlySet<Set<Entity>>,
): [Entity, ...Components][] {
  const result: [Entity, ...Components][] = [];
  const n = memberSets.length;
  if (n === 0) {
    return result;
  }

  // Iterate the smallest member set; membership checks are O(1).
  let smallestSet = memberSets[0];
  for (let i = 1; i < n; i++) {
    if (memberSets[i].size < smallestSet.size) {
      smallestSet = memberSets[i];
    }
  }

  for (const e of smallestSet) {
    let ok = true;
    for (let i = 0; i < n; i++) {
      if (!memberSets[i].has(e)) {
        ok = false;
        break;
      }
    }
    if (ok) {
      const row: unknown[] = [e];
      for (let i = 0; i < n; i++) row.push(stores[i][e]);
      result.push(row as [Entity, ...Components]);
    }
  }

  // Deterministic entity-id order. A Set iterates in insertion order, so a
  // member set filled in ascending id order (the common case: ids only grow)
  // already yields sorted results and the per-query sort is skipped.
  if (unordered.has(smallestSet)) {
    result.sort((a, b) => a[0] - b[0]);
  }
  return result;
}

type ClassList<T extends object[]> = { [K in keyof T]: ComponentClass<T[K]> };

/** What a query finds: each entity with its components, in entity-id order. */
export type Rows<T extends object[]> = ReadonlyArray<[Entity, ...T]>;

/** A query to ask of any world (World.standing). */
export type StandingQuery<T extends object[]> = (world: World) => Rows<T>;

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
  // Bumped by every change to which entity holds which component instance.
  // Query results are a pure function of that, so a result is reused until
  // the next change: most ticks add or remove nothing, and a dozen systems
  // each re-ran the same villager queries every tick.
  private version = 0;
  // Each standing query's last result here and the version it was found at, by
  // the query's number. Kept on the world, not in `remember`: these are asked
  // so often every game minute that looking the world up is most of the cost.
  private readonly answers: ({ readonly version: number; readonly rows: Rows<object[]> } | undefined)[] = [];
  private static queriesMade = 0;
  // The store each reader reads here, by the reader's number.
  private readonly columns: unknown[][] = [];
  private static readersMade = 0;
  // First queried class -> the queries starting with it, for every world.
  private static readonly standingQueries = new Map<ComponentClass, { klasses: readonly ComponentClass[]; query: StandingQuery<never> }[]>();

  /** Goes up with every change to which entity holds which component (an
   *  entity created or destroyed, a component added or removed). Equal values
   *  mean the same entities hold the same component instances. */
  get structureVersion(): number {
    return this.version;
  }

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
    this.version++;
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
    this.version++;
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

  /** Every `klass` component, indexed by entity id: `column(K)[e]` is
   *  `getComponent(e, K)`. The array is live and never replaced, so a system
   *  that reads one component of every villager every tick looks the class up
   *  once, not once per villager. */
  column<T extends object>(klass: ComponentClass<T>): ReadonlyArray<T | undefined> {
    return this.storeFor(klass as unknown as ComponentClass) as (T | undefined)[];
  }

  removeComponent<T extends object>(
    entity: Entity,
    klass: ComponentClass<T>,
  ): void {
    const set = this.memberSet(klass as unknown as ComponentClass);
    if (set.has(entity)) {
      set.delete(entity);
      this.storeFor(klass as unknown as ComponentClass)[entity] = undefined;
      this.version++;
    }
  }

  /** The entities that have all the given components, in entity-id order. The
   *  same frozen list is handed out until `structureVersion` changes. */
  query<T extends object[]>(...klasses: ClassList<T>): Rows<T> {
    return World.standing<T>(...klasses)(this);
  }

  /** `query` with its class list already looked up, for one asked every game
   *  minute: make it once per module and call it with the world. Both hand out
   *  the same list. */
  static standing<T extends object[]>(...klasses: ClassList<T>): StandingQuery<T> {
    const ks = klasses as unknown as readonly ComponentClass[];
    let sameFirst = World.standingQueries.get(ks[0]);
    if (!sameFirst) {
      sameFirst = [];
      World.standingQueries.set(ks[0], sameFirst);
    }
    for (const known of sameFirst) {
      if (known.klasses.length === ks.length && known.klasses.every((k, i) => k === ks[i])) return known.query as StandingQuery<T>;
    }
    const id = World.queriesMade++;
    const query: StandingQuery<T> = (world) => {
      const last = world.answers[id];
      if (last !== undefined && last.version === world.version) return last.rows as Rows<T>;
      const stores = ks.map((k) => world.storeFor(k));
      const memberSets = ks.map((k) => world.memberSet(k));
      const rows = Object.freeze(queryComponents<T>(stores, memberSets, world.unordered));
      world.answers[id] = { version: world.version, rows };
      return rows;
    };
    sameFirst.push({ klasses: ks, query: query as StandingQuery<never> });
    return query;
  }

  /** `getComponent` with its class already looked up, for one asked of every
   *  villager every game minute: make it once per module. */
  static reader<T extends object>(klass: ComponentClass<T>): (world: World, entity: Entity) => T | undefined {
    const id = World.readersMade++;
    return (world, entity) => (world.columns[id] ??= world.storeFor(klass as unknown as ComponentClass))[entity] as T | undefined;
  }

  /** A world whose living entities are exactly `alive` and which hands out
   *  `nextId` next, so a restored town keeps every entity id (world-save.ts). */
  static withEntities(nextId: Entity, alive: Iterable<Entity>): World {
    const world = new World();
    world.nextId = nextId;
    world.ensureCapacity(nextId - 1);
    for (const e of alive) world.alive[e] = 1;
    return world;
  }

  /** The id the next created entity gets. */
  get nextEntityId(): Entity {
    return this.nextId;
  }

  /** Every living entity, in id order. */
  entities(): Entity[] {
    const out: Entity[] = [];
    for (let e = 1; e < this.alive.length; e++) if (this.alive[e]) out.push(e);
    return out;
  }

  /** Every component type some entity holds. */
  componentClasses(): ComponentClass[] {
    return [...this.members].filter(([, set]) => set.size > 0).map(([klass]) => klass);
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
