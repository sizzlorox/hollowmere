/**
 * The rounds of the town-born (rounds.ts). By day an infant plays by the door
 * or sits by a parent; an older child goes to school while one stands, helps
 * with light chores, plays, or keeps a parent company; a grown one goes to its
 * job. At dusk they all go home, and they sleep there.
 *
 * What children's hands bring in is reckoned at the harvest (needs.ts
 * harvestHands). Where one goes is a function of the clock and the town, with
 * no random draw, so the town round them lives as it would without them.
 */
import simData from '../../../data/tuning.js';
import { builtTiles, takenTiles } from '../built-tiles.js';
import { isStanding, type Building } from '../building.js';
import { buildingsOf } from '../buildings-by-type.js';
import { isInCrew } from '../crews.js';
import { World, type Entity } from '../ecs.js';
import { WORKERS_PER_WORKPLACE } from '../jobs.js';
import { Position, tileKey } from '../position.js';
import { Rounds } from '../rounds.js';
import { dayPart, type DayPart } from '../scorer.js';
import type { SkillId } from '../skills-social.js';
import { registerTownSystem, TICK_ORDER } from '../town-registry.js';
import type { Town } from '../town.js';
import { Villager, type Sex } from '../villager.js';
import { workTiles } from '../work-tiles.js';
import { staffFields } from './jobs.js';

type Pt = [number, number];

const tuning = simData.childhood;
const { infantMaxYears, childMaxYears } = simData.lifecycle;
const { schoolStartAgeYears } = simData.civic;

const WORK = 'work';
/** Minutes between the turns of consecutive ids. Coprime to `turnMinutes`, so
 *  the children do not all set off at once. */
const TURN_STAGGER = 7;
/** Tiles tried round a building for a place to stand. */
const STANDING_ROOM = 12;
/** The four sides of a tile. */
const SIDES: readonly Pt[] = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
];

const onRounds = World.standing(Villager, Rounds, Position);

/** What to be about, and where. */
interface Errand {
  readonly doing: string;
  readonly at: Pt;
}

/** One town-born villager as its turn comes. */
interface Outing {
  readonly town: Town;
  readonly villager: Villager;
  readonly id: number;
  /** One more each turn, so its choices come round in order. */
  readonly turn: number;
}

const isWalkable = (town: Town, x: number, y: number): boolean => town.moveGrid!.cost(x, y).walkable;

const stepsBetween = ([ax, ay]: Readonly<Pt>, [bx, by]: Readonly<Pt>): number => Math.abs(ax - bx) + Math.abs(ay - by);

const inReach = ({ villager }: Outing, at: Readonly<Pt>): boolean =>
  stepsBetween(villager.homeTile, at) <= (villager.ageYears < infantMaxYears ? tuning.infantReach : tuning.childReach);

/** A place beside `building` on `pos`, clear of its workers'. */
function beside({ town, id }: Outing, building: Building, pos: Position): Pt | null {
  const built = builtTiles(town.world);
  const isFree = (x: number, y: number): boolean => !built.has(tileKey(x, y)) && isWalkable(town, x, y);
  const ring = workTiles([pos.x, pos.y], building.footprint, STANDING_ROOM, isFree);
  const free = ring.length > WORKERS_PER_WORKPLACE ? ring.slice(WORKERS_PER_WORKPLACE) : ring;
  return free[id % free.length] ?? null;
}

/** Open ground near home, another spot each turn. */
function play({ town, villager, id, turn }: Outing): Errand | null {
  const [hx, hy] = villager.homeTile;
  const side = 2 * tuning.playReach + 1;
  const spots = side * side;
  const taken = takenTiles(town.world, town.campPlan);
  const trees = town.forest?.treeStages();
  for (let i = 0; i < spots; i++) {
    // A stride of 31 tries every spot once, each far from the last.
    const spot = ((id + turn + i) * 31) % spots;
    const x = hx - tuning.playReach + (spot % side);
    const y = hy - tuning.playReach + Math.floor(spot / side);
    if ((x === hx && y === hy) || !isWalkable(town, x, y) || taken.has(tileKey(x, y))) continue;
    if (trees !== undefined && trees[y * town.map!.width + x] >= 0) continue;
    const way = town.movement!.route([hx, hy], [x, y]);
    if (way.found && way.path.length <= 2 * side) return { doing: 'play near home', at: [x, y] };
  }
  return null;
}

/** Beside its mother or father, by turns: at their work, or else at home. */
function withParent(outing: Outing): Errand | null {
  const { town, villager, id, turn } = outing;
  const parents = [villager.mother, villager.father].flatMap((entity) => {
    const parent = entity === null ? undefined : town.world.getComponent(entity, Villager);
    return parent === undefined || parent.dead ? [] : [{ entity: entity!, parent }];
  });
  if (parents.length === 0) return null;
  const { entity, parent } = parents[turn % parents.length];
  const [px, py] = town.jobs.get(entity)?.tile ?? parent.homeTile;
  const built = builtTiles(town.world);
  const free = SIDES.map(([dx, dy]): Pt => [px + dx, py + dy]).filter(
    ([x, y]) => isWalkable(town, x, y) && !built.has(tileKey(x, y)),
  );
  const at = free[id % free.length];
  if (at === undefined || !inReach(outing, at)) return null;
  return { doing: `keep ${parent.sex === 'female' ? 'mother' : 'father'} company`, at };
}

function atSchool(outing: Outing): Errand | null {
  const { town } = outing;
  const hour = town.clock.timeOfDay / 60;
  if (hour < tuning.schoolFromHour || hour >= tuning.schoolToHour) return null;
  for (const [, school, pos] of buildingsOf(town.world, 'school')) {
    const at = isStanding(school.state) ? beside(outing, school, pos) : null;
    if (at !== null) return { doing: 'go to school', at };
  }
  return null;
}

/** The light chores: where each is done, and what it is. */
const CHORES = [
  { typeId: 'field', doing: 'help in the field' },
  { typeId: 'well', doing: 'fetch water' },
  { typeId: 'pasture', doing: 'feed the animals' },
];

/** A light chore within reach of home, by turns. */
function chore(outing: Outing): Errand | null {
  const { town, villager, id, turn } = outing;
  const fieldsWithWork = new Set(staffFields(town).first);
  const errands = CHORES.flatMap(({ typeId, doing }): Errand[] => {
    let nearest: Pt | null = null;
    for (const [entity, building, pos] of buildingsOf(town.world, typeId)) {
      if (!isStanding(building.state) || (typeId === 'field' && !fieldsWithWork.has(entity))) continue;
      const at = beside(outing, building, pos);
      if (at === null || !inReach(outing, at)) continue;
      if (nearest === null || stepsBetween(villager.homeTile, at) < stepsBetween(villager.homeTile, nearest))
        nearest = at;
    }
    return nearest === null ? [] : [{ doing, at: nearest }];
  });
  return errands[(id + turn) % errands.length] ?? null;
}

/** What a child does by day, turn and turn about. */
const INFANT_DAY = [play, withParent];
const CHILD_DAY = [chore, play, withParent];

function errandNow(outing: Outing, entity: Entity, part: DayPart): Errand {
  const { town, villager, id, turn } = outing;
  const atHome = (doing: string): Errand => ({ doing, at: [villager.homeTile[0], villager.homeTile[1]] });
  if (part === 'night') return atHome('sleep');
  if (part === 'evening') return atHome('spend the evening at home');
  if (villager.ageYears >= childMaxYears) {
    const job = town.jobs.get(entity);
    return job ? { doing: WORK, at: [job.tile[0], job.tile[1]] } : atHome('rest at home');
  }
  const isPupil = villager.ageYears >= schoolStartAgeYears;
  const lesson = isPupil ? atSchool(outing) : null;
  if (lesson !== null) return lesson;
  const day = isPupil ? CHILD_DAY : INFANT_DAY;
  for (let i = 0; i < day.length; i++) {
    const errand = day[(id + turn + i) % day.length](outing);
    if (errand !== null) return errand;
  }
  return atHome('rest at home');
}

/** One tile along the way to its destination. */
function walk(town: Town, rounds: Rounds, pos: Position): void {
  const to = rounds.destination;
  if (to === null || (pos.x === to[0] && pos.y === to[1])) return;
  if (rounds.path[rounds.pathIndex] === undefined) {
    const { found, path } = town.movement!.route([pos.x, pos.y], to);
    if (!found || path.length < 2) {
      rounds.destination = [pos.x, pos.y]; // no way there: it stays until its next turn
      return;
    }
    rounds.path = path;
    rounds.pathIndex = 1;
  }
  [pos.x, pos.y] = rounds.path[rounds.pathIndex++];
}

function keepRounds(town: Town): void {
  const { clock, world } = town;
  const part = dayPart(clock.dayOfYear, clock.timeOfDay);
  const rows = onRounds(world);
  for (let i = 0; i < rows.length; i++) {
    const [entity, villager, rounds, pos] = rows[i];
    if (villager.dead) continue;
    const id = town.entityToGenealogy.get(entity) ?? entity;
    const minutes = clock.ticks + id * TURN_STAGGER;
    if (rounds.destination === null || rounds.part !== part || minutes % tuning.turnMinutes === 0) {
      const turn = Math.floor(minutes / tuning.turnMinutes);
      const { doing, at } = errandNow({ town, villager, id, turn }, entity, part);
      const isSamePlace = rounds.destination?.[0] === at[0] && rounds.destination[1] === at[1];
      Object.assign(rounds, { doing, part }, isSamePlace ? {} : { destination: at, path: [], pathIndex: 0 });
    }
    walk(town, rounds, pos);
  }
}

registerTownSystem({
  name: 'rounds',
  order: TICK_ORDER.movement + 10,
  create: (town) => (town.movement ? { name: 'rounds', onTick: () => keepRounds(town) } : null),
});

/** A town-born villager as it is seen: what Settlement.getVillagers() tells of
 *  a settler, as far as it has it. */
export interface RoundsView {
  readonly entity: Entity;
  readonly name: string;
  readonly sex: Sex;
  readonly ageYears: number;
  readonly dead: false;
  readonly currentPlan: string[];
  readonly workSkill: SkillId | null;
  readonly atWork: boolean;
  readonly carrying: false;
  readonly carryingItem: null;
  readonly asleep: boolean;
  readonly indoors: boolean;
}

/** Every living villager born in the town. It is at work only while the
 *  economy counts it in a crew (crews.ts). Pure read. */
export function seenOnRounds(town: Town): RoundsView[] {
  return onRounds(town.world).flatMap(([entity, villager, rounds, pos]): RoundsView[] => {
    if (villager.dead) return [];
    const { name, sex, ageYears, home } = villager;
    const job = town.jobs.get(entity);
    const isAtHome = town.isAtHome(entity);
    const isAtJob = rounds.doing === WORK && job?.tile[0] === pos.x && job.tile[1] === pos.y;
    const atWork = isAtJob && isInCrew(town, entity);
    return [
      {
        entity,
        name,
        sex,
        ageYears,
        dead: false,
        currentPlan: atWork ? ['work at job'] : [],
        workSkill: job?.skill ?? null,
        atWork,
        carrying: false,
        carryingItem: null,
        asleep: rounds.part === 'night' && isAtHome,
        indoors: rounds.part === 'evening' && isAtHome && town.households.isHouse(home),
      },
    ];
  });
}

/** What `entity` is about on its round, and which step of it, for the
 *  inspector; null for a settler. Pure read. */
export function roundOf(town: Town, entity: Entity): { goal: string; plan: string[]; step: number } | null {
  const rounds = town.world.getComponent(entity, Rounds);
  const pos = town.world.getComponent(entity, Position);
  if (rounds === undefined || pos === undefined || rounds.doing === '') return null;
  const isThere = rounds.destination?.[0] === pos.x && rounds.destination[1] === pos.y;
  return { goal: rounds.doing, plan: ['walk there', rounds.doing], step: isThere ? 1 : 0 };
}
