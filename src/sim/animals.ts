/**
 * Individual animals: every rabbit, deer, boar and wolf the ecology counts is a
 * real animal with an id, species, sex, age, hunger, a tile position, a home
 * territory and a behaviour (wander / feed / flee / breed).
 *
 * Stored struct-of-arrays. Animals move a few steps per day on passable (land)
 * tiles, driven by their own xoshiro128** stream, so their movement never
 * perturbs the species population dynamics (src/sim/animal-population.ts).
 * Those dynamics decide how many are born and die; this module decides which:
 * the hungriest starve, prey nearest a wolf is eaten, newborns appear next to a
 * parent. The individual count per species always equals the species population.
 */

import { Xoshiro128StarStar } from './rng.js';
import type { World } from './worldgen.js';
import simData from '../../data/sim.json';
import type { SimAnimalIndividual } from '../../data/sim.d.js';
import { SPECIES_COUNT, SPECIES_WOLF } from './animal-population.js';
import {
  type AnimalsState,
  type AnimalColumns,
  emptyColumns,
  parseAnimalsState,
  columnsToState,
  compactColumns,
  withRoom,
} from './animals-state.js';
import { type WolfGrid, buildWolfGrid, nearestWolf, nearestOfSpecies, markHungriest } from './animals-spatial.js';

export type { AnimalsState } from './animals-state.js';

export const ANIMAL_SPECIES = ['rabbit', 'deer', 'boar', 'wolf'] as const;
export type AnimalSpecies = (typeof ANIMAL_SPECIES)[number];
/** What an animal did in its latest step. 'wander' and 'flee' always mean it
 *  moved; 'feed', 'breed' and 'rest' mean it stood still (the renderer draws
 *  walk for the first two only). */
export const ANIMAL_BEHAVIOURS = ['wander', 'feed', 'flee', 'breed', 'rest'] as const;
export type AnimalBehaviour = (typeof ANIMAL_BEHAVIOURS)[number];

const WANDER = 0;
const FEED = 1;
const FLEE = 2;
const BREED = 3;
const REST = 4;

const tuning = (simData.ecology.animal as unknown as { individual: SimAnimalIndividual }).individual;

/** Read-only view of one animal, for inspection and rendering. */
export interface AnimalView {
  readonly id: number;
  readonly species: AnimalSpecies;
  readonly sex: 'female' | 'male';
  readonly ageDays: number;
  /** 0 = sated, 1 = starving. */
  readonly hunger: number;
  readonly x: number;
  readonly y: number;
  readonly homeX: number;
  readonly homeY: number;
  readonly state: AnimalBehaviour;
}

function sign(n: number): number {
  return n > 0 ? 1 : n < 0 ? -1 : 0;
}

/** The behaviour an animal shows after a step it meant as `intent`: one that
 *  moved flees or wanders (a grazer roaming for forage, a wolf stalking, a
 *  courting buck), one that stood still feeds, breeds or rests. */
function observedBehaviour(intent: number, moved: boolean): number {
  if (moved) return intent === FLEE ? FLEE : WANDER;
  return intent === FLEE || intent === WANDER ? REST : intent;
}

export class Animals {
  private readonly rng: Xoshiro128StarStar;
  private readonly width: number;
  private readonly height: number;
  /** 1 = land an animal may stand on. */
  private readonly passable: Uint8Array;
  /** 1 = grazing for herbivores (grass, meadow, wild food or forest). */
  private readonly forage: Uint8Array;
  readonly landTiles: number;
  private c: AnimalColumns = emptyColumns();
  /** The wolf buckets, rebuilt in place each step (a cache, never saved). */
  private wolfGrid: WolfGrid | undefined;

  constructor(seed: number, world: World, populations: readonly number[]) {
    // Own stream, decorrelated from the ecology stream (seed * 0x9e3779b1).
    this.rng = new Xoshiro128StarStar(Math.imul((seed + 0x6a09e667) | 0, 0x85ebca6b) >>> 0);
    this.width = world.width;
    this.height = world.height;
    const size = world.tiles.length;
    this.passable = new Uint8Array(size);
    this.forage = new Uint8Array(size);
    let land = 0;
    for (let i = 0; i < size; i++) {
      const t = world.tiles[i];
      if (t.terrain === 'water' || t.river || t.lake) continue;
      this.passable[i] = 1;
      land += 1;
      if (t.terrain === 'grass' || t.meadow || t.wildFood || t.forestDensity > 0.3) this.forage[i] = 1;
    }
    this.landTiles = land;
    if (land > 0) this.populate(populations);
  }

  /** Scatter the starting populations in herds around random land tiles. */
  private populate(populations: readonly number[]): void {
    for (let s = 0; s < SPECIES_COUNT; s++) {
      let remaining = populations[s];
      while (remaining > 0) {
        const home = this.randomLand();
        const herd = Math.min(remaining, tuning.herdSize[s]);
        for (let k = 0; k < herd; k++) {
          const at = this.landNear(home % this.width, Math.floor(home / this.width), tuning.spawnRadius);
          const age = this.rng.nextInt(0, tuning.matureAgeDays[s] * 2);
          this.spawn(s, at, home, age, this.rng.nextFloat() * 0.4);
        }
        remaining -= herd;
      }
    }
  }

  get count(): number {
    return this.c.n;
  }

  /** Individuals per species. */
  counts(): number[] {
    const out = new Array<number>(SPECIES_COUNT).fill(0);
    for (let i = 0; i < this.c.n; i++) out[this.c.species[i]] += 1;
    return out;
  }

  list(): AnimalView[] {
    const out: AnimalView[] = [];
    for (let i = 0; i < this.c.n; i++) out.push(this.view(i));
    return out;
  }

  get(id: number): AnimalView | undefined {
    const i = this.indexOf(id);
    return i < 0 ? undefined : this.view(i);
  }

  private view(i: number): AnimalView {
    const c = this.c;
    return {
      id: c.id[i],
      species: ANIMAL_SPECIES[c.species[i]],
      sex: c.sex[i] === 0 ? 'female' : 'male',
      ageDays: c.age[i],
      hunger: c.hunger[i],
      x: c.x[i],
      y: c.y[i],
      homeX: c.homeX[i],
      homeY: c.homeY[i],
      state: ANIMAL_BEHAVIOURS[c.state[i]],
    };
  }

  private indexOf(id: number): number {
    for (let i = 0; i < this.c.n; i++) if (this.c.id[i] === id) return i;
    return -1;
  }

  // ---- movement --------------------------------------------------------

  /** Behaviour steps taken so far today (0..stepsPerDay). */
  get stepsToday(): number {
    return this.c.stepsToday;
  }

  /**
   * Walk the herd through the day as it passes: take the steps due by
   * `dayFraction` (0..1) of the current day, so animals cover ground every
   * few game minutes instead of all at once at midnight. `season` is the
   * season of the day being walked (what moveDay will be given).
   */
  moveUntil(season: number, dayFraction: number): void {
    const due = Math.min(tuning.stepsPerDay, Math.floor(Math.max(0, dayFraction) * tuning.stepsPerDay));
    while (this.c.stepsToday < due) {
      this.step(season);
      this.c.stepsToday += 1;
    }
  }

  /** End of a day of movement: the `stepsPerDay` behaviour steps not yet
   *  taken by moveUntil, then the count starts over for the next day. A
   *  caller that never calls moveUntil gets the whole day here. */
  moveDay(season: number): void {
    this.moveUntil(season, 1);
    this.c.stepsToday = 0;
  }

  private step(season: number): void {
    const c = this.c;
    const fleeRadius = tuning.fleeRadius;
    const wolves = (this.wolfGrid = buildWolfGrid(c, SPECIES_WOLF, this.width, this.height, fleeRadius, this.wolfGrid));
    const { hungerPerStep, speedTilesPerStep, matureAgeDays, feedThreshold, migrateHunger } = tuning;
    const breeding = season === tuning.breedSeason;
    for (let i = 0; i < c.n; i++) {
      const s = c.species[i];
      const x0 = c.x[i];
      const y0 = c.y[i];
      c.hunger[i] = Math.min(1, c.hunger[i] + hungerPerStep[s]);
      const wolf = s === SPECIES_WOLF ? -1 : nearestWolf(wolves, c, x0, y0, fleeRadius);
      let intent: number;
      if (wolf >= 0) {
        intent = FLEE;
        const sp = speedTilesPerStep[s];
        this.tryMove(i, x0 + sign(x0 - c.x[wolf]) * sp, y0 + sign(y0 - c.y[wolf]) * sp, fleeRadius);
      } else if (c.hunger[i] > feedThreshold) {
        intent = FEED;
        this.feed(i);
      } else if (breeding && c.age[i] >= matureAgeDays[s]) {
        intent = BREED;
        this.wander(i, 1);
      } else {
        intent = WANDER;
        this.wander(i, speedTilesPerStep[s]);
      }
      c.state[i] = observedBehaviour(intent, c.x[i] !== x0 || c.y[i] !== y0);
      if (c.hunger[i] >= migrateHunger) this.migrate(i);
    }
  }

  /** Herbivores graze where they stand if it is forage, else roam; wolves stalk prey. */
  private feed(i: number): void {
    const c = this.c;
    const s = c.species[i];
    if (s === SPECIES_WOLF) {
      const prey = this.samplePrey(c.x[i], c.y[i]);
      const sp = tuning.speedTilesPerStep[s];
      if (prey >= 0) this.tryMove(i, c.x[i] + sign(c.x[prey] - c.x[i]) * sp, c.y[i] + sign(c.y[prey] - c.y[i]) * sp, 0);
      else this.wander(i, sp);
      return;
    }
    if (this.forage[c.y[i] * this.width + c.x[i]] === 1) {
      c.hunger[i] = Math.max(0, c.hunger[i] - tuning.feedPerStep[s]);
    } else {
      this.wander(i, tuning.speedTilesPerStep[s]);
    }
  }

  /** Random step within the home territory; outside it, head home. */
  private wander(i: number, speed: number): void {
    const c = this.c;
    const radius = tuning.wanderRadius[c.species[i]];
    // One draw picks the step uniformly over the (2 speed + 1)^2 offsets: the
    // herd steps every few game minutes, so this is the hottest call site.
    const span = 2 * speed + 1;
    const k = Math.floor(this.rng.nextFloat() * span * span);
    const dx = (k % span) - speed;
    const dy = Math.floor(k / span) - speed;
    let nx = c.x[i] + dx;
    let ny = c.y[i] + dy;
    if (Math.max(Math.abs(nx - c.homeX[i]), Math.abs(ny - c.homeY[i])) > radius) {
      nx = c.x[i] + sign(c.homeX[i] - c.x[i]) * speed;
      ny = c.y[i] + sign(c.homeY[i] - c.y[i]) * speed;
    }
    this.tryMove(i, nx, ny, 0);
  }

  /** Starving animals shift their home territory to new ground around them. */
  private migrate(i: number): void {
    const c = this.c;
    const home = this.landNear(c.x[i], c.y[i], tuning.wanderRadius[c.species[i]]);
    c.homeX[i] = home % this.width;
    c.homeY[i] = Math.floor(home / this.width);
  }

  /** Move to (nx, ny) when it is land and within `slack` tiles beyond the home territory. */
  private tryMove(i: number, nx: number, ny: number, slack: number): void {
    const c = this.c;
    if (nx < 0 || ny < 0 || nx >= this.width || ny >= this.height) return;
    if (this.passable[ny * this.width + nx] === 0) return;
    const radius = tuning.wanderRadius[c.species[i]] + slack;
    const far = Math.max(Math.abs(nx - c.homeX[i]), Math.abs(ny - c.homeY[i]));
    if (far > radius && far >= Math.max(Math.abs(c.x[i] - c.homeX[i]), Math.abs(c.y[i] - c.homeY[i]))) return;
    c.x[i] = nx;
    c.y[i] = ny;
  }

  /** A wolf glances around: the nearest herbivore among a few random animals. */
  private samplePrey(x: number, y: number): number {
    let best = -1;
    let bestD = Infinity;
    for (let k = 0; k < 4 && this.c.n > 0; k++) {
      const j = this.rng.nextInt(0, this.c.n - 1);
      if (this.c.species[j] === SPECIES_WOLF) continue;
      const d = Math.max(Math.abs(this.c.x[j] - x), Math.abs(this.c.y[j] - y));
      if (d < bestD) {
        bestD = d;
        best = j;
      }
    }
    return best;
  }

  // ---- births and deaths ----------------------------------------------

  /**
   * Apply one day of population change to the individuals: everyone ages,
   * `died[s]` of the hungriest starve, `eaten[s]` prey nearest a wolf are
   * eaten, then births next to a parent (or culls) bring each species to `target[s]`.
   */
  applyDay(died: readonly number[], eaten: readonly number[], target: readonly number[]): void {
    const c = this.c;
    for (let i = 0; i < c.n; i++) c.age[i] += 1;
    const dead = new Uint8Array(c.n);
    for (let s = 0; s < SPECIES_COUNT; s++) {
      for (let k = 0; k < eaten[s]; k++) this.markEaten(s, dead);
      markHungriest(c, s, died[s], dead);
    }
    compactColumns(this.c, dead);
    this.reconcile(target);
  }

  /** Bring each species' individual count to `target` (removals: hungriest; additions: births). */
  reconcile(target: readonly number[]): void {
    const counts = this.counts();
    const dead = new Uint8Array(this.c.n);
    for (let s = 0; s < SPECIES_COUNT; s++) {
      if (counts[s] > target[s]) markHungriest(this.c, s, counts[s] - target[s], dead);
    }
    compactColumns(this.c, dead);
    for (let s = 0; s < SPECIES_COUNT; s++) {
      for (let k = counts[s]; k < target[s]; k++) this.birth(s);
    }
  }

  private markEaten(prey: number, dead: Uint8Array): void {
    const c = this.c;
    const wolves: number[] = [];
    for (let i = 0; i < c.n; i++) if (c.species[i] === SPECIES_WOLF && dead[i] === 0) wolves.push(i);
    if (wolves.length === 0) {
      markHungriest(c, prey, 1, dead);
      return;
    }
    const wolf = wolves[this.rng.nextInt(0, wolves.length - 1)];
    const victim = nearestOfSpecies(c, prey, c.x[wolf], c.y[wolf], dead);
    if (victim < 0) return;
    dead[victim] = 1;
    c.hunger[wolf] = 0;
    c.state[wolf] = FEED;
  }

  /** A newborn next to a random mature mother (else any adult of the species, else a founder herd). */
  private birth(s: number): void {
    if (this.landTiles === 0) return;
    const c = this.c;
    const mothers: number[] = [];
    const adults: number[] = [];
    for (let i = 0; i < c.n; i++) {
      if (c.species[i] !== s || c.age[i] === 0) continue;
      adults.push(i);
      if (c.sex[i] === 0 && c.age[i] >= tuning.matureAgeDays[s]) mothers.push(i);
    }
    const pool = mothers.length > 0 ? mothers : adults;
    if (pool.length === 0) {
      const home = this.randomLand();
      this.spawn(s, home, home, 0, 0);
      return;
    }
    const p = pool[this.rng.nextInt(0, pool.length - 1)];
    c.state[p] = BREED;
    const at = this.landNear(c.x[p], c.y[p], tuning.spawnRadius);
    // Newborns share the parent's territory, unless they were born outside it.
    const far = Math.max(Math.abs((at % this.width) - c.homeX[p]), Math.abs(Math.floor(at / this.width) - c.homeY[p]));
    const home = far > tuning.wanderRadius[s] ? at : c.homeY[p] * this.width + c.homeX[p];
    this.spawn(s, at, home, 0, c.hunger[p]);
  }

  /** Remove the animal with this id. Returns its species index, or -1 if there is none. */
  remove(id: number): number {
    const i = this.indexOf(id);
    if (i < 0) return -1;
    const s = this.c.species[i];
    const dead = new Uint8Array(this.c.n);
    dead[i] = 1;
    compactColumns(this.c, dead);
    return s;
  }

  /** Remove up to `k` animals of species `s` nearest (x, y). Returns how many were removed. */
  removeNear(s: number, x: number, y: number, k: number): number {
    const dead = new Uint8Array(this.c.n);
    let removed = 0;
    for (; removed < k; removed++) {
      const i = nearestOfSpecies(this.c, s, x, y, dead);
      if (i < 0) break;
      dead[i] = 1;
    }
    compactColumns(this.c, dead);
    return removed;
  }

  private spawn(s: number, at: number, home: number, age: number, hunger: number): void {
    const c = (this.c = withRoom(this.c));
    const i = c.n;
    c.id[i] = c.nextId++;
    c.species[i] = s;
    c.sex[i] = this.rng.nextBoolean() ? 0 : 1;
    c.age[i] = age;
    c.hunger[i] = hunger;
    c.x[i] = at % this.width;
    c.y[i] = Math.floor(at / this.width);
    c.homeX[i] = home % this.width;
    c.homeY[i] = Math.floor(home / this.width);
    c.state[i] = WANDER;
    c.n += 1;
  }

  // ---- tiles -----------------------------------------------------------

  private randomLand(): number {
    for (let tries = 0; tries < 256; tries++) {
      const i = this.rng.nextInt(0, this.passable.length - 1);
      if (this.passable[i] === 1) return i;
    }
    return this.passable.indexOf(1);
  }

  /** A random land tile within `radius` of (x, y); (x, y) itself when none is found. */
  private landNear(x: number, y: number, radius: number): number {
    for (let tries = 0; tries < 8; tries++) {
      const nx = x + this.rng.nextInt(-radius, radius);
      const ny = y + this.rng.nextInt(-radius, radius);
      if (nx < 0 || ny < 0 || nx >= this.width || ny >= this.height) continue;
      if (this.passable[ny * this.width + nx] === 1) return ny * this.width + nx;
    }
    return y * this.width + x;
  }

  // ---- save / load ------------------------------------------------------

  getState(): AnimalsState {
    return columnsToState(this.c, this.rng.getState());
  }

  /** Validate a serialised state without applying it; throws on bad input. */
  parseState(state: unknown): { columns: AnimalColumns; rng: [number, number, number, number] } {
    return parseAnimalsState(state, this.width, this.height, this.passable);
  }

  applyParsed(parsed: { columns: AnimalColumns; rng: [number, number, number, number] }): void {
    this.c = parsed.columns;
    this.rng.setState(parsed.rng);
  }
}
