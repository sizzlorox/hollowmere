/**
 * Save and restore the ECS world as it is: every entity under its own id with
 * every component it holds. Systems keep goals, routes and friendships in
 * components, so a town rebuilt from summaries plays on differently from the
 * run it was saved from.
 *
 * A new component type must be listed in COMPONENTS: snapshotWorld throws on
 * one it does not know rather than drop it from the save.
 */
import { World, type ComponentClass, type Entity } from './ecs.js';
import { isTraitAmount } from './traits.js';
import { Position, savedPositionProblem } from './position.js';
import { Rounds } from './rounds.js';
import { Clothing, Movement, NeedsComponent, Villager, savedWalkProblem } from './villager.js';
import { Building, savedFootprintProblem } from './building.js';
import { HaulJob, Hauling, ItemPile, savedHaulKind, savedHaulProblem } from './haul.js';
import { Stockpile, savedLoadProblem, savedStackProblem } from './storage.js';
import { HomeStock } from './home-stock.js';
import { MindComponent } from './mind.js';
import { KnowledgeComponent } from './knowledge.js';
import { GraveComponent, GriefMemoryComponent, LifeStageComponent, PregnancyComponent } from './lifecycle.js';
import { EducationComponent, MoodComponent, RelationshipsComponent, SkillPracticeComponent } from './skills-social.js';

interface ComponentSpec {
  readonly klass: ComponentClass;
  /** Constructor arguments for a blank one, whose fields the save then fills. */
  readonly blank?: readonly unknown[];
  /** The fields as they are now, from a save that may be older. */
  readonly read?: (fields: Plain, typeAt: TypeAt, what: string) => Plain;
}
/** The type of the building that is `entity` in a save; undefined for none. */
type TypeAt = (entity: unknown) => string | undefined;

function readHaul({ household, ...fields }: Plain, typeAt: TypeAt): Plain {
  const destTypeId = typeAt(fields.destEntity);
  const kind =
    savedHaulKind({ kind: fields.kind, household }, fields.sourceEntity === fields.destEntity, destTypeId) ??
    fail(`has a haul of unknown kind "${String(fields.kind)}"`);
  const { typeId, quantity, pickedUp, assignedVillager: hauler } = fields;
  const problem =
    fields.state === 'delivered'
      ? undefined
      : savedHaulProblem({ kind, typeId, quantity, pickedUp, hauler }, destTypeId);
  if (problem !== undefined) fail(`has a haul that ${problem}`);
  return { ...fields, kind };
}

/** The fields of a stockpile or pile, its stacks checked. */
function readStacks(fields: Plain): Plain {
  for (const [typeId, stack] of fields.stacks instanceof Map ? fields.stacks : []) {
    const problem = savedStackProblem(typeId, stack);
    if (problem !== undefined) fail(`has a stack whose ${problem}`);
  }
  return fields;
}

function readPosition(fields: Plain): Plain {
  const problem = savedPositionProblem(fields);
  if (problem !== undefined) fail(`has a position whose ${problem}`);
  return fields;
}

/** No step takes anywhere near this many ticks. */
const MAX_TICKS_OWED = 60;

/** The way of a walker: a settler's movement or a child's round. */
function readWalk(fields: Plain, _typeAt: TypeAt, what: string): Plain {
  const problem = savedWalkProblem(fields);
  if (problem !== undefined) fail(`${what}.${problem}`);
  return fields;
}

/** The fields of a walk; one from before loads slowed it owes no time. */
function readMovement(fields: Plain, typeAt: TypeAt, what: string): Plain {
  const { owed = 0 } = fields;
  if (typeof owed === 'number' && !(owed >= 0 && owed <= MAX_TICKS_OWED))
    fail(`has a walk that owes ${owed} ticks, not 0..${MAX_TICKS_OWED}`);
  return { ...readWalk(fields, typeAt, what), owed };
}

/** The fields of a villager, its traits and the loads in its hands checked. */
function readVillager(fields: Plain, _typeAt: TypeAt, what: string): Plain {
  for (const [trait, amount] of Object.entries(isPlain(fields.traits) ? fields.traits : {})) {
    if (typeof amount === 'number' && !isTraitAmount(amount)) fail(`${what}.traits.${trait} must be a number in 0..1`);
  }
  for (const load of Array.isArray(fields.inventory) ? fields.inventory : []) {
    const problem = savedLoadProblem(load);
    if (problem !== undefined) fail(`has a load whose ${problem}`);
  }
  return fields;
}

/** The fields of a building, its footprint, repair order and materials
 *  checked. */
function readBuilding(fields: Plain): Plain {
  const { footprint, repair, consumed } = fields;
  for (const tile of Array.isArray(footprint) ? (footprint as unknown[]) : []) {
    const problem = savedFootprintProblem(tile);
    if (problem !== undefined) fail(`has a building whose ${problem}`);
  }
  checkMaterials(consumed, 'consumed');
  if (repair !== undefined && repair !== null) {
    if (!isPlain(repair) || !(repair.materials instanceof Map) || typeof repair.stocked !== 'boolean')
      return fail('has a building whose repair is not null, or repair materials and a stocked flag');
    checkMaterials(repair.materials, 'repair materials');
  }
  return fields;
}

/** Material -> amount. Another kind of value is checkFields' to refuse. */
function checkMaterials(materials: unknown, what: string): void {
  for (const [typeId, amount] of materials instanceof Map ? materials : []) {
    if (typeof typeId !== 'string' || !Number.isFinite(amount) || (amount as number) < 0)
      fail(`has a building whose ${what} holds a bad amount`);
  }
}

const BLANK_VILLAGER = {
  name: '',
  sex: 'male',
  ageYears: 0,
  mother: null,
  father: null,
  spouse: null,
  children: [],
  traits: { diligence: 0, sociability: 0, bravery: 0, frugality: 0 },
  skills: { farming: 0, woodcutting: 0, building: 0, hunting: 0, crafting: 0, healing: 0, teaching: 0 },
  weightLimitKg: 0,
  home: null,
  workplace: null,
  homeTile: [0, 0],
};

/** Every component a town's entities can hold, by its name in the save (class
 *  names do not survive the production build's minifier). */
const COMPONENTS: Readonly<Record<string, ComponentSpec>> = {
  position: { klass: Position, read: readPosition },
  villager: { klass: Villager, blank: [BLANK_VILLAGER], read: readVillager },
  needs: { klass: NeedsComponent },
  clothing: { klass: Clothing },
  movement: { klass: Movement, read: readMovement },
  rounds: { klass: Rounds, read: readWalk },
  mind: { klass: MindComponent },
  knowledge: { klass: KnowledgeComponent },
  lifeStage: { klass: LifeStageComponent },
  pregnancy: { klass: PregnancyComponent },
  grave: { klass: GraveComponent },
  grief: { klass: GriefMemoryComponent },
  practice: { klass: SkillPracticeComponent },
  education: { klass: EducationComponent },
  relationships: { klass: RelationshipsComponent },
  mood: { klass: MoodComponent },
  hauling: { klass: Hauling },
  haulJob: { klass: HaulJob, read: readHaul },
  itemPile: { klass: ItemPile, read: readStacks },
  stockpile: { klass: Stockpile, read: readStacks },
  homeStock: { klass: HomeStock },
  building: { klass: Building, blank: [{ typeId: 'woodenHouse' }], read: readBuilding },
};

type Plain = Record<string, unknown>;

export interface SavedWorld {
  nextId: Entity;
  entities: Entity[];
  /** Component name -> [entity, its fields], in entity-id order. */
  components: Record<string, Array<[Entity, Plain]>>;
}

/** A deep plain-data copy; a Map becomes `{ $map: [[key, value], ...] }`. */
function encode(value: unknown): unknown {
  if (value instanceof Map) return { $map: [...value].map(([k, v]) => [k, encode(v)]) };
  if (Array.isArray(value)) return value.map(encode);
  if (typeof value === 'object' && value !== null) return encodeFields(value);
  return value;
}

function encodeFields(from: object): Plain {
  const out: Plain = {};
  for (const [key, value] of Object.entries(from)) if (value !== undefined) out[key] = encode(value);
  return out;
}

/** The value encode() was given, as a copy that shares nothing with the save.
 *  `field` is the one it came from, to name in a refusal. */
function decode(value: unknown, field: string): unknown {
  if (Array.isArray(value)) return value.map((v) => decode(v, field));
  if (typeof value !== 'object' || value === null) return value;
  const map = (value as Plain).$map;
  if (Array.isArray(map)) {
    return new Map(
      map.map((pair: unknown) =>
        Array.isArray(pair)
          ? [pair[0], decode(pair[1], field)]
          : fail(`${field} has a map entry that is not a [key, value] pair`),
      ),
    );
  }
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, decode(v, `${field}.${k}`)]));
}

/** Everything in `world`, sharing no object with it. */
export function snapshotWorld(world: World): SavedWorld {
  const names = new Map(Object.entries(COMPONENTS).map(([name, { klass }]) => [klass, name]));
  for (const klass of world.componentClasses()) {
    if (!names.has(klass))
      throw new Error(`world save: component ${klass.name} is not listed in world-save.ts COMPONENTS`);
  }
  const components: SavedWorld['components'] = {};
  for (const [name, { klass }] of Object.entries(COMPONENTS)) {
    const held: Array<[Entity, Plain]> = [];
    for (const [entity, component] of world.query(klass)) held.push([entity, encodeFields(component)]);
    if (held.length > 0) components[name] = held;
  }
  return { nextId: world.nextEntityId, entities: world.entities(), components };
}

// ---- reading a save ---------------------------------------------------------

const fail = (message: string): never => {
  throw new RangeError(`settlement.setState: world ${message}`);
};
const isPlain = (v: unknown): v is Plain => typeof v === 'object' && v !== null && !Array.isArray(v);
const kindOf = (v: unknown): string =>
  v instanceof Map ? 'map' : Array.isArray(v) ? 'array' : v === null ? 'null' : typeof v;

/** Check that `value` has every field a blank component has, each of the same
 *  kind. A field blank as null may hold anything. */
function checkFields(value: Plain, blank: object, what: string): void {
  for (const [key, expected] of Object.entries(blank)) {
    if (expected === undefined || expected === null) continue;
    const got = value[key];
    if (kindOf(got) !== kindOf(expected)) fail(`${what}.${key} must be a ${kindOf(expected)}, got ${kindOf(got)}`);
    if (isPlain(expected) && isPlain(got)) checkFields(got, expected, `${what}.${key}`);
  }
}

/** Build the world a save describes. Throws a RangeError on a malformed one;
 *  nothing outside the new world is touched. */
export function readWorld(value: unknown): World {
  if (!isPlain(value)) return fail('must be an object');
  const { nextId, entities, components } = value;
  if (!Number.isInteger(nextId) || (nextId as number) < 1) return fail('nextId must be a positive integer');
  if (!Array.isArray(entities) || !isPlain(components)) return fail('needs an entity list and components');
  for (const e of entities) {
    if (!Number.isInteger(e) || e < 1 || e >= (nextId as number))
      fail(`entity ${String(e)} is outside 1..${String(nextId)}`);
  }
  const world = World.withEntities(nextId as number, entities as Entity[]);
  const buildings = new Map(
    (Array.isArray(components.building) ? components.building : [])
      .filter(Array.isArray)
      .map(([entity, fields]) => [entity, isPlain(fields) ? fields.typeId : undefined]),
  );
  const typeAt: TypeAt = (entity) => {
    const typeId = buildings.get(entity);
    return typeof typeId === 'string' ? typeId : undefined;
  };
  for (const [name, held] of Object.entries(components)) {
    const spec = Object.hasOwn(COMPONENTS, name) ? COMPONENTS[name]! : fail(`has an unknown component "${name}"`);
    if (!Array.isArray(held)) return fail(`component "${name}" must be a list`);
    for (const entry of held as unknown[]) {
      const [entity, saved] = Array.isArray(entry)
        ? (entry as unknown[])
        : fail(`component "${name}" has a malformed entry`);
      if (!world.isAlive(entity as Entity) || !isPlain(saved)) return fail(`component "${name}" has a malformed entry`);
      const decoded = decode(saved, name) as Plain;
      const what = `${name} of entity ${String(entity)}`;
      const fields = spec.read?.(decoded, typeAt, what) ?? decoded;
      const component = world.addComponent(entity as Entity, spec.klass, ...(spec.blank ?? []));
      checkFields(fields, component, what);
      Object.assign(component, fields);
    }
  }
  checkPositions(world);
  return world;
}

/** The systems walk to a building, the stockpile and every settler. A villager
 *  born in town has no position in a save from before rounds.ts. */
function checkPositions(world: World): void {
  const need = (name: string, entity: Entity): void => {
    if (!world.getComponent(entity, Position)) fail(`${name} of entity ${entity} has no position`);
  };
  for (const [entity, villager] of world.query(Villager)) if (villager.mother === null) need('villager', entity);
  for (const [entity] of world.query(Building)) need('building', entity);
  for (const [entity] of world.query(Stockpile)) need('stockpile', entity);
}
