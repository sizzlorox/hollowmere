/**
 * Struct-of-arrays storage for individual animals and its save format.
 *
 * In memory each field is a typed-array column; on disk (save files, the state
 * hash) each column is a plain number array. parseAnimalsState validates a
 * serialised state completely before anything is applied, so a rejected load
 * leaves the simulation untouched.
 */

import { Xoshiro128StarStar } from './rng.js';

/** Typed-array columns; entries [0, n) are live. */
export interface AnimalColumns {
  n: number;
  nextId: number;
  /** Game minutes of today the herd has walked through (Animals.moveUntil;
   *  each animal steps at its own minutes). Named for the old meaning, the
   *  herd's shared step count, so saves keep their field. */
  stepsToday: number;
  id: Int32Array;
  species: Uint8Array;
  /** 0 = female, 1 = male. */
  sex: Uint8Array;
  age: Int32Array;
  hunger: Float64Array;
  x: Int32Array;
  y: Int32Array;
  homeX: Int32Array;
  homeY: Int32Array;
  /** Index into ANIMAL_BEHAVIOURS: 0 wander, 1 feed, 2 flee, 3 breed, 4 rest. */
  state: Uint8Array;
}

/** Serialisable animals: one plain array per column, all the same length. */
export interface AnimalsState {
  nextId: number;
  /** Behaviour steps taken so far today. Absent in saves from before animals
   *  walked through the day, when every step ran at midnight: 0. Game
   *  minutes walked since animals kept their own rhythm; an older mid-day
   *  save (then a shared step count) just replays part of that day's steps. */
  stepsToday?: number;
  rng: [number, number, number, number];
  id: number[];
  species: number[];
  sex: number[];
  ageDays: number[];
  hunger: number[];
  x: number[];
  y: number[];
  homeX: number[];
  homeY: number[];
  state: number[];
}

const SPECIES_COUNT = 4;
const BEHAVIOUR_COUNT = 5;
/** Far above any steps-per-day setting: rejects absurd saves. */
const MAX_STEPS_TODAY = 100_000;
/** Far above any carrying capacity: rejects absurd saves before allocating. */
const MAX_ANIMALS = 100_000;

export function emptyColumns(capacity = 0): AnimalColumns {
  return {
    n: 0,
    nextId: 0,
    stepsToday: 0,
    id: new Int32Array(capacity),
    species: new Uint8Array(capacity),
    sex: new Uint8Array(capacity),
    age: new Int32Array(capacity),
    hunger: new Float64Array(capacity),
    x: new Int32Array(capacity),
    y: new Int32Array(capacity),
    homeX: new Int32Array(capacity),
    homeY: new Int32Array(capacity),
    state: new Uint8Array(capacity),
  };
}

const COLUMN_KEYS = ['id', 'species', 'sex', 'age', 'hunger', 'x', 'y', 'homeX', 'homeY', 'state'] as const;

/** Drop the entries marked in `dead`, keeping the survivors' order. */
export function compactColumns(c: AnimalColumns, dead: Uint8Array): void {
  let w = 0;
  for (let r = 0; r < c.n; r++) {
    if (dead[r] === 1) continue;
    if (w !== r) {
      for (const k of COLUMN_KEYS) c[k][w] = c[k][r];
    }
    w += 1;
  }
  c.n = w;
}

/** `c` when it has room for one more entry, else a copy with double the capacity. */
export function withRoom(c: AnimalColumns): AnimalColumns {
  if (c.n < c.id.length) return c;
  const bigger = emptyColumns(Math.max(64, c.id.length * 2));
  for (const k of COLUMN_KEYS) bigger[k].set(c[k]);
  bigger.n = c.n;
  bigger.nextId = c.nextId;
  bigger.stepsToday = c.stepsToday;
  return bigger;
}

export function columnsToState(c: AnimalColumns, rng: [number, number, number, number]): AnimalsState {
  const take = (a: ArrayLike<number>): number[] => Array.from({ length: c.n }, (_, i) => a[i]);
  return {
    nextId: c.nextId,
    stepsToday: c.stepsToday,
    rng,
    id: take(c.id),
    species: take(c.species),
    sex: take(c.sex),
    ageDays: take(c.age),
    hunger: take(c.hunger),
    x: take(c.x),
    y: take(c.y),
    homeX: take(c.homeX),
    homeY: take(c.homeY),
    state: take(c.state),
  };
}

function intColumn(state: Record<string, unknown>, key: string, n: number, min: number, max: number): number[] {
  const v = state[key];
  if (!Array.isArray(v)) {
    throw new TypeError(`ecology.setState: animals.${key} must be an array`);
  }
  if (v.length !== n) {
    throw new RangeError(`ecology.setState: animals.${key} must have ${n} entries (one per animal), got ${v.length}`);
  }
  for (let i = 0; i < n; i++) {
    const x: unknown = v[i];
    if (typeof x !== 'number' || !Number.isInteger(x) || x < min || x > max) {
      throw new RangeError(`ecology.setState: animals.${key}[${i}] must be an integer in [${min}, ${max}]`);
    }
  }
  return v as number[];
}

/** Validate a serialised animals state against the world; throws without side effects. */
export function parseAnimalsState(
  value: unknown,
  width: number,
  height: number,
  passable: Uint8Array,
): { columns: AnimalColumns; rng: [number, number, number, number] } {
  if (typeof value !== 'object' || value === null) {
    throw new TypeError('ecology.setState: animals must be an object');
  }
  const s = value as Record<string, unknown>;
  if (!Array.isArray(s.id)) {
    throw new TypeError('ecology.setState: animals.id must be an array');
  }
  const n = s.id.length;
  if (n > MAX_ANIMALS) {
    throw new RangeError(`ecology.setState: at most ${MAX_ANIMALS} animals, got ${n}`);
  }
  const nextId = s.nextId;
  if (typeof nextId !== 'number' || !Number.isInteger(nextId) || nextId < 0 || nextId > 0x7fffffff) {
    throw new RangeError('ecology.setState: animals.nextId must be a non-negative 32-bit integer');
  }
  const stepsToday = s.stepsToday ?? 0;
  if (
    typeof stepsToday !== 'number' ||
    !Number.isInteger(stepsToday) ||
    stepsToday < 0 ||
    stepsToday > MAX_STEPS_TODAY
  ) {
    throw new RangeError(`ecology.setState: animals.stepsToday must be an integer in [0, ${MAX_STEPS_TODAY}]`);
  }
  const id = intColumn(s, 'id', n, 0, nextId - 1);
  if (new Set(id).size !== n) {
    throw new RangeError('ecology.setState: animals.id must be unique');
  }
  const species = intColumn(s, 'species', n, 0, SPECIES_COUNT - 1);
  const sex = intColumn(s, 'sex', n, 0, 1);
  const age = intColumn(s, 'ageDays', n, 0, 0x7fffffff);
  const x = intColumn(s, 'x', n, 0, width - 1);
  const y = intColumn(s, 'y', n, 0, height - 1);
  const homeX = intColumn(s, 'homeX', n, 0, width - 1);
  const homeY = intColumn(s, 'homeY', n, 0, height - 1);
  const state = intColumn(s, 'state', n, 0, BEHAVIOUR_COUNT - 1);
  const hunger = s.hunger;
  if (!Array.isArray(hunger) || hunger.length !== n) {
    throw new RangeError(`ecology.setState: animals.hunger must have ${n} entries`);
  }
  for (let i = 0; i < n; i++) {
    const h: unknown = hunger[i];
    if (typeof h !== 'number' || !Number.isFinite(h) || h < 0 || h > 1) {
      throw new RangeError(`ecology.setState: animals.hunger[${i}] must be in [0, 1]`);
    }
    if (passable[y[i] * width + x[i]] !== 1) {
      throw new RangeError(`ecology.setState: animal ${id[i]} stands on water at ${x[i]},${y[i]}`);
    }
  }
  const rng = Xoshiro128StarStar.validateState(s.rng as [number, number, number, number]);

  const c = emptyColumns(n);
  c.n = n;
  c.nextId = nextId;
  c.stepsToday = stepsToday;
  c.id.set(id);
  c.species.set(species);
  c.sex.set(sex);
  c.age.set(age);
  c.hunger.set(hunger as number[]);
  c.x.set(x);
  c.y.set(y);
  c.homeX.set(homeX);
  c.homeY.set(homeY);
  c.state.set(state);
  return { columns: c, rng };
}
