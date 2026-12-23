/**
 * Jobs: which villager works where, and where they stand to do it.
 *
 * BRIEF: an emergent labour market, not hard job slots. The council's orders
 * (unfinished building sites) are the top-priority demand; every finished
 * workshop, field or lodge posts a couple of jobs. Villagers choose by skill
 * and by distance from home. Children do not work.
 *
 * The assignment is a pure function of the world (buildings, villagers'
 * skills, ages and home tiles), recomputed on a fixed schedule, so a loaded
 * town assigns exactly as a continuous run does and nothing extra needs
 * saving. Deterministic: entity order everywhere, no Math.random.
 */

import type { Entity, World } from './ecs.js';
import { Building, buildingType, type BuildingState } from './building.js';
import { ItemPile } from './haul.js';
import { Position } from './position.js';
import { Villager } from './villager.js';
import type { SkillId } from './skills-social.js';
import type { CampChore, CampChoreSite } from './camp.js';
import simData from '../../data/sim.json';

type Pt = [number, number];

/** The skill each kind of finished workplace trains. Buildings not listed
 *  (houses, storage, the well, the trading post) post no job. */
const JOB_SKILL: Readonly<Record<string, SkillId>> = {
  woodcutter: 'woodcutting',
  forester: 'woodcutting',
  charcoalKiln: 'woodcutting',
  field: 'farming',
  orchard: 'farming',
  pasture: 'farming',
  dairy: 'farming',
  foragerHut: 'farming',
  mill: 'crafting',
  bakery: 'crafting',
  bloomery: 'crafting',
  smithy: 'crafting',
  tanner: 'crafting',
  tailor: 'crafting',
  potter: 'crafting',
  smokehouse: 'crafting',
  malthouse: 'crafting',
  brewhouse: 'crafting',
  quarry: 'building',
  mine: 'building',
  herbalist: 'healing',
  hunterLodge: 'hunting',
  fisherHut: 'hunting',
};

/** States between the council's order and completion: a builder's job. */
const UNFINISHED: ReadonlySet<BuildingState> = new Set<BuildingState>([
  'planned',
  'cleared',
  'materials delivered',
  'under construction',
]);
/** States a finished workplace still works in (damaged works until repaired or ruined). */
const WORKING: ReadonlySet<BuildingState> = new Set<BuildingState>(['active', 'damaged']);

/** Workers a finished workplace takes. */
export const WORKERS_PER_WORKPLACE = 2;
/** Builders an unfinished site takes: construction advances with one villager
 *  on the site tile (construction.ts), and only one can stand there. */
const BUILDERS_PER_SITE = 1;
/** Social need below which a villager may seek company instead of working (the
 *  scorer's extra pull towards company starts here, scorer.ts). Company comes
 *  only from housemates, so one who lives alone leaves work for it every day
 *  (onWorkBreak): a site's only place goes to someone steadier. */
export const LONELY_BELOW = 0.5;
/** Minute of the day the first breaks start, and how long one lasts. */
const BREAKS_FROM = 12 * 60;
const BREAK_MINUTES = 60;
/** Minutes between the breaks of consecutive ids. Coprime to BREAK_MINUTES,
 *  so even a town of eight spreads its breaks over the hour. */
const BREAK_STAGGER = 7;

/**
 * Minutes since villager `id`'s daily break started (negative before it). The
 * breaks are staggered over the noon hour by villager (genealogy) id: entity
 * ids are renumbered by a load, which moved a loaded town's breaks.
 */
export function minutesIntoBreak(timeOfDay: number, id: number): number {
  return timeOfDay - BREAKS_FROM - ((id * BREAK_STAGGER) % BREAK_MINUTES);
}

/** False on the minutes when no villager's break can start or end, whatever its
 *  id: most of the day, so the per-tick check can skip the town. */
export function breaksMayTurn(timeOfDay: number): boolean {
  return timeOfDay >= BREAKS_FROM && timeOfDay < BREAKS_FROM + 2 * BREAK_MINUTES;
}

/**
 * True while villager `id` is on its break from work. Only then may a villager
 * with a job seek company or fret about a home. Standing about by day eases
 * neither need, so a lonely worker used to stand 'visiting friends' from dawn
 * to dusk, every day. A function of the clock and the villager alone: a town
 * loaded mid-break carries on as the run it was saved from.
 */
export function onWorkBreak(timeOfDay: number, id: number): boolean {
  const minutes = minutesIntoBreak(timeOfDay, id);
  return minutes >= 0 && minutes < BREAK_MINUTES;
}
/** Tiles of walking from home worth one full skill level when choosing a job. */
const TILES_PER_SKILL_LEVEL = 40;
/** Villagers younger than this are children and do not work. */
const CHILD_MAX_YEARS: number = simData.lifecycle.childMaxYears;

/** The skill a building of `typeId` in `state` trains its worker in, or null
 *  when it posts no job (a house, a ruin, the well). */
export function jobSkillOf(typeId: string, state: BuildingState | string): SkillId | null {
  if (UNFINISHED.has(state as BuildingState)) return 'building';
  if (!WORKING.has(state as BuildingState)) return null;
  return JOB_SKILL[typeId] ?? null;
}

/** One villager's job: the building, the skill it trains, the tile to stand on. */
export interface Job {
  readonly workplace: Entity;
  readonly skill: SkillId;
  readonly tile: Pt;
  /** What a camp chore carries to the stockpile; a workplace building's
   *  jobs carry its own product (data/sim.json workLoads.products). */
  readonly good?: string;
}

interface Opening {
  readonly entity: Entity;
  readonly skill: SkillId;
  readonly origin: Pt;
  readonly unfinished: boolean;
  /** Tiles workers stand on, slot by slot. */
  readonly tiles: readonly Pt[];
  filled: number;
}

/**
 * True when a builder standing on this site would move the work on now
 * (src/sim/construction.ts): a planned site to clear, a stocked site to build,
 * a repair whose materials are on site. A site still waiting for its haulers
 * (cleared, or a repair not yet stocked) posts no builder job: the builder
 * used to stand on it hammering for days without progress. Nor does any site
 * while the weather stops building (`frozen`, construction.ts buildingFrozen):
 * builders used to hammer at 0% all winter.
 */
export function builderCanWork(b: Building, pile: ItemPile | undefined, frozen = false): boolean {
  if (frozen) return false;
  switch (b.state) {
    case 'planned':
    case 'materials delivered':
      return true;
    case 'under construction': {
      // Progress is capped by what the site has consumed plus what is on it.
      for (const [typeId, required] of buildingType(b.typeId).materials) {
        if (required <= 0) continue;
        const supported = ((b.consumed.get(typeId) ?? 0) + (pile?.quantityOf(typeId) ?? 0)) / required;
        if (supported < 1 - 1e-9 && supported <= b.progress) return false;
      }
      return true;
    }
    case 'damaged': {
      const order = b.repair;
      if (order === null) return false;
      if (order.stocked) return true;
      for (const [typeId, qty] of order.materials) if ((pile?.quantityOf(typeId) ?? 0) < qty) return false;
      return true;
    }
    default:
      return false;
  }
}

/**
 * Tiles around a finished building's footprint where its workers stand, in a
 * fixed order: the row in front (south) first, then the sides and the back.
 * Skips tiles under any building and tiles `walkable` rejects.
 */
function workTiles(origin: Pt, footprint: readonly { dx: number; dy: number }[], blocked: ReadonlySet<string>, walkable: (x: number, y: number) => boolean): Pt[] {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const f of footprint) {
    minX = Math.min(minX, origin[0] + f.dx);
    maxX = Math.max(maxX, origin[0] + f.dx);
    minY = Math.min(minY, origin[1] + f.dy);
    maxY = Math.max(maxY, origin[1] + f.dy);
  }
  const ring: Pt[] = [];
  for (let x = minX - 1; x <= maxX + 1; x++) ring.push([x, maxY + 1]);
  for (let y = maxY; y >= minY; y--) ring.push([maxX + 1, y], [minX - 1, y]);
  for (let x = minX - 1; x <= maxX + 1; x++) ring.push([x, minY - 1]);
  return ring.filter(([x, y]) => !blocked.has(`${x},${y}`) && walkable(x, y));
}

/**
 * `tiles` with those that share a side with the footprint first, corners
 * last, each group in its given order. A worker on a corner tile only touches
 * its workshop diagonally and reads as standing beside it on the road (the
 * dairy in app-day495-work), so corners are the last resort.
 */
function sidesFirst(tiles: readonly Pt[], origin: Pt, footprint: readonly { dx: number; dy: number }[]): Pt[] {
  const side = (t: Pt): boolean => footprint.some((f) => Math.abs(origin[0] + f.dx - t[0]) + Math.abs(origin[1] + f.dy - t[1]) === 1);
  return [...tiles.filter(side), ...tiles.filter((t) => !side(t))];
}

/** States a house is lived in (a damaged house still shelters until ruined). */
const LIVED_IN: ReadonlySet<BuildingState> = WORKING;

/** Where homes are: the camp's tents and spots (src/sim/camp.ts). */
export interface HomeCamp {
  /** Home indices below this are the founders' tents (data/sim.json
   *  settlement.startingHouses); index `tents + k` is the k-th house. */
  readonly tents: number;
  /** Camp spots by the fire, where tent dwellers sleep and idle. */
  readonly spots: readonly Pt[];
}

/**
 * Give every living villager the tile of the home it has (`homeTile`: where
 * it sleeps, idles and is 'at home'). `Villager.home` indexes the town's
 * homes: the tents first, then housing buildings in entity order (the order
 * the council ordered them). A villager in a standing house sleeps on a tile
 * round it, housemates spread over the ring; one in a tent, with no home, or
 * given a house still being built, takes the next camp spot (entity order).
 * Pure in the world, so a loaded town assigns exactly as a continuous run.
 */
export function assignHomeTiles(world: World, camp: HomeCamp, walkable: (x: number, y: number) => boolean): void {
  const blocked = new Set<string>();
  const houses: { building: Building; origin: Pt }[] = [];
  for (const [, b, pos] of world.query(Building, Position)) {
    for (const f of b.footprint) blocked.add(`${pos.x + f.dx},${pos.y + f.dy}`);
    if (buildingType(b.typeId).category === 'housing') houses.push({ building: b, origin: [pos.x, pos.y] });
  }
  const rings = new Map<number, Pt[]>();
  const residents = new Map<number, number>();
  let campers = 0;
  for (const [, v] of world.query(Villager)) {
    if (v.dead) continue;
    const k = v.home === null ? -1 : v.home - camp.tents;
    const house = k >= 0 ? houses[k] : undefined;
    let ring: Pt[] | undefined;
    if (house !== undefined && LIVED_IN.has(house.building.state)) {
      ring = rings.get(k);
      if (ring === undefined) {
        ring = workTiles(house.origin, house.building.footprint, blocked, walkable);
        rings.set(k, ring);
      }
    }
    if (ring !== undefined && ring.length > 0) {
      const n = residents.get(k) ?? 0;
      residents.set(k, n + 1);
      const tile = ring[n % ring.length];
      v.homeTile = [tile[0], tile[1]];
    } else if (camp.spots.length > 0) {
      const spot = camp.spots[campers++ % camp.spots.length];
      v.homeTile = [spot[0], spot[1]];
    }
  }
}

/**
 * Assign every working-age villager a job. Unfinished sites are filled first,
 * each by the best builder (building skill, then nearest home, then lowest
 * id); everyone else, in entity order, takes the open job that best trades
 * skill against walking distance. A villager with no open job stays
 * unemployed (workplace null), unless `chores` offers a camp chore site it
 * can reach. Writes `Villager.workplace`; returns each worker's job.
 *
 * `staffFirst`: the workplaces that cannot wait, most urgent first (the huts
 * of a town short of logs, the field plots in their farming year;
 * systems/jobs.ts). Right after the builders each takes its first worker, the
 * best one free (its skill, then nearest home): without it both farming jobs
 * of the nearest field took the town's farmers and the other fields grew with
 * nobody on them.
 *
 * `frozen`: frost has stopped all building, so no site posts a builder job.
 *
 * `lonely`: villagers whose social need is below LONELY_BELOW. A site has one
 * builder's place, so it goes to one of them only when nobody else is free.
 */
export function assignJobs(
  world: World,
  walkable: (x: number, y: number) => boolean,
  chores?: CampChores,
  staffFirst: Iterable<Entity> = [],
  frozen = false,
  lonely?: ReadonlySet<Entity>,
): Map<Entity, Job> {
  const blocked = new Set<string>();
  const buildings: [Entity, Building, Position][] = [];
  for (const [entity, b, pos] of world.query(Building, Position)) {
    buildings.push([entity, b, pos]);
    for (const f of b.footprint) blocked.add(`${pos.x + f.dx},${pos.y + f.dy}`);
  }
  const openings: Opening[] = [];
  for (const [entity, b, pos] of buildings) {
    // A damaged building under a repair order is a builder's job, like an
    // unfinished site, until the repair is done; but only while a builder
    // there can work (not while the site waits for its materials).
    const unfinished = b.wantsBuilder();
    if (unfinished && !builderCanWork(b, world.getComponent(entity, ItemPile), frozen)) continue;
    const skill = unfinished ? 'building' : jobSkillOf(b.typeId, b.state);
    if (skill === null) continue;
    const origin: Pt = [pos.x, pos.y];
    const tiles = unfinished
      ? [origin].slice(0, BUILDERS_PER_SITE)
      : sidesFirst(workTiles(origin, b.footprint, blocked, walkable), origin, b.footprint).slice(0, WORKERS_PER_WORKPLACE);
    if (tiles.length === 0) continue;
    // Neighbouring workshops share ring tiles; the first claims it.
    for (const [x, y] of tiles) blocked.add(`${x},${y}`);
    openings.push({ entity, skill, origin, unfinished, tiles, filled: 0 });
  }

  const workers: [Entity, Villager][] = [];
  for (const [entity, v] of world.query(Villager)) {
    if (v.dead) continue;
    if (v.ageYears >= CHILD_MAX_YEARS) workers.push([entity, v]);
    else v.workplace = null;
  }

  const jobs = new Map<Entity, Job>();
  const distance = (v: Villager, to: Pt): number => Math.abs(v.homeTile[0] - to[0]) + Math.abs(v.homeTile[1] - to[1]);
  const take = (entity: Entity, v: Villager, o: Opening): void => {
    v.workplace = o.entity;
    jobs.set(entity, { workplace: o.entity, skill: o.skill, tile: o.tiles[o.filled] });
    o.filled++;
  };

  /** Fill `o` up to `upTo` workers with the free villagers that rank highest
   *  (then nearest home, then entity order). */
  const fillBest = (o: Opening, upTo: number, rank: (v: Villager, entity: Entity) => number): void => {
    while (o.filled < Math.min(upTo, o.tiles.length)) {
      let best: [Entity, Villager] | null = null;
      for (const w of workers) {
        if (jobs.has(w[0])) continue;
        if (best === null) {
          best = w;
          continue;
        }
        const ds = rank(w[1], w[0]) - rank(best[1], best[0]);
        if (ds > 0 || (ds === 0 && distance(w[1], o.origin) < distance(best[1], o.origin))) best = w;
      }
      if (best === null) break;
      take(best[0], best[1], o);
    }
  };

  // The council's orders come first: one builder per unfinished site. Skills
  // are 0..1, so 2 off puts a lonely master behind even the unskilled.
  for (const o of openings) {
    if (o.unfinished) fillBest(o, o.tiles.length, (v, entity) => v.skills.building - (lonely?.has(entity) ? 2 : 0));
  }
  // Then one worker on every workplace that cannot wait, ranked by whole skill
  // levels (tenths): skills move by the hour (most near the top), and ranking
  // the raw value swapped farmers between fields, each swap leaving both idle
  // until their next think. Last hour's jobs cannot settle it: they are not
  // saved, and a loaded town must assign as the run it was saved from.
  for (const entity of staffFirst) {
    const o = openings.find((p) => p.entity === entity && !p.unfinished);
    if (o) fillBest(o, 1, (v) => Math.round(v.skills[o.skill] * 10));
  }

  // Everyone else picks the open job that suits them best.
  for (const [entity, v] of workers) {
    if (jobs.has(entity)) continue;
    let best: Opening | null = null;
    let bestScore = -Infinity;
    for (const o of openings) {
      if (o.filled >= o.tiles.length) continue;
      const score = v.skills[o.skill] - distance(v, o.origin) / TILES_PER_SKILL_LEVEL;
      if (score > bestScore) {
        best = o;
        bestScore = score;
      }
    }
    if (best === null) v.workplace = null;
    else take(entity, v, best);
  }

  // While the camp stands, whoever is left does a camp chore, one per site,
  // choosing like any job (skill against the walk). Without this the
  // founders had two sites between eight and six sat by the fire all day 1.
  if (chores !== undefined) {
    const sites = chores.sites.filter((s) => !blocked.has(`${s.x},${s.y}`) && walkable(s.x, s.y));
    const free = new Set(sites.keys());
    for (const [entity, v] of workers) {
      if (jobs.has(entity)) continue;
      let best = -1;
      let bestScore = -Infinity;
      for (const i of free) {
        const s = sites[i];
        const score = v.skills[CHORE_SKILL[s.chore]] - distance(v, [s.x, s.y]) / TILES_PER_SKILL_LEVEL;
        if (score > bestScore) {
          best = i;
          bestScore = score;
        }
      }
      if (best < 0) break;
      free.delete(best);
      const s = sites[best];
      v.workplace = chores.workplace;
      jobs.set(entity, { workplace: chores.workplace, skill: CHORE_SKILL[s.chore], tile: [s.x, s.y], good: CHORE_GOOD[s.chore] });
    }
  }
  return jobs;
}

/** The skill a camp chore trains. */
const CHORE_SKILL: Readonly<Record<CampChore, SkillId>> = { chop: 'woodcutting', gather: 'farming' };
/** What a camp chore's worker carries to the stockpile (haul.ts work loads). */
const CHORE_GOOD: Readonly<Record<CampChore, string>> = { chop: 'log', gather: 'wildFood' };

/** Camp chores for settlers with no job (camp.ts campChoreSites): the
 *  entity they work for (the town stockpile they gather into) and the sites. */
export interface CampChores {
  readonly workplace: Entity;
  readonly sites: ReadonlyArray<CampChoreSite>;
}
