/**
 * The running half of a settlement save: what only the live town knows. The
 * ECS world entity by entity (world-save.ts), who holds which job this hour,
 * moods as last worked out, the roads, and the disasters on record.
 *
 * Settlement.getState() alone rebuilds a town of the same people and
 * buildings, but with new entity ids, everyone out of work and in two minds,
 * so it drifted from the run it was saved from. With this part the town goes
 * on from the same tick. Saves from before it existed lack it and still load
 * the old way.
 */
import type { World, Entity } from './ecs.js';
import type { Job } from './jobs.js';
import type { DisasterEvent } from './disasters.js';
import type { SavedLoadJobs } from './work-loads.js';
import type { SavedCivic } from './civic.js';
import { Villager } from './villager.js';
import { Stockpile } from './storage.js';
import { HomeStock } from './home-stock.js';
import { Xoshiro128StarStar } from './rng.js';
import { readWorld, type SavedWorld } from './world-save.js';

type RngState = [number, number, number, number];

/** Everything here but the world itself, which a save holds as plain data. */
interface LiveParts {
  /** Each villager's entity, by genealogy id (null: it never had one). */
  villagers: Array<Entity | null>;
  /** The founders' tents, by home index. */
  tents: Entity[];
  stockpile: Entity | null;
  jobs: { hour: number; frozen: boolean; of: Array<[Entity, Job]> };
  loadJobs: SavedLoadJobs;
  /** Grief and joy per genealogy id, and the day, record count and
   *  population they were worked out for. */
  lifeMood: { day: number; records: number; population: number; offsets: number[] } | null;
  /** Mood offset of each villager's situation, as of the last full hour. */
  situationMood: Array<[Entity, number]> | null;
  genealogyRng: RngState;
  civic: SavedCivic;
  roadTiles: string[];
  buildings: Array<{ x: number; y: number; typeId: string; state: string }>;
  /** Every natural disaster so far, oldest first: the chronicle's rows. */
  disasterEvents: DisasterEvent[];
}

export interface LiveSave extends LiveParts {
  world: SavedWorld;
}

/** A checked LiveSave with its world built, ready to take over. */
export interface LiveTown extends LiveParts {
  world: World;
}

const fail = (message: string): never => {
  throw new RangeError(`settlement.setState: live ${message}`);
};
type Plain = Record<string, unknown>;
const isPlain = (v: unknown): v is Plain => typeof v === 'object' && v !== null && !Array.isArray(v);
const plain = (v: unknown, what: string): Plain => (isPlain(v) ? v : fail(`${what} must be an object`));
/** A copy with any gap filled by undefined, so that the reader of each entry sees it. */
const list = (v: unknown, what: string): unknown[] =>
  Array.isArray(v) ? Array.from(v) : fail(`${what} must be a list`);
const num = (v: unknown, what: string): number =>
  typeof v === 'number' && Number.isFinite(v) ? v : fail(`${what} must be a number`);
const int = (v: unknown, what: string): number =>
  Number.isInteger(num(v, what)) ? (v as number) : fail(`${what} must be a whole number`);
const bool = (v: unknown, what: string): boolean => (typeof v === 'boolean' ? v : fail(`${what} must be a boolean`));
const str = (v: unknown, what: string): string => (typeof v === 'string' ? v : fail(`${what} must be a string`));
const pair = (v: unknown, what: string): [unknown, unknown] => {
  const [a, b] = list(v, what);
  return [a, b];
};

/** Check the `live` part of a save against the `villagers` in its genealogy
 *  and build its world, before anything in the running town is touched.
 *  Undefined for a save from before it existed. */
export function readLiveSave(value: unknown, villagers: number): LiveTown | undefined {
  if (value === undefined) return undefined;
  const v = plain(value, 'part');
  const world = readWorld(v.world);
  const entity = (e: unknown, what: string): Entity =>
    world.isAlive(e as Entity) ? (e as Entity) : fail(`${what} is not a living entity`);

  const of = list(v.villagers, 'villagers').map((e, i) => {
    if (e === null) return null;
    return world.hasComponent(e as Entity, Villager) ? (e as Entity) : fail(`villagers[${i}] is not a villager`);
  });
  if (of.length !== villagers) fail(`villagers has ${of.length} entries but the genealogy has ${villagers}`);
  const tents = list(v.tents, 'tents').map((e, i) =>
    world.hasComponent(e as Entity, HomeStock) ? (e as Entity) : fail(`tents[${i}] is not a home`),
  );
  if (v.stockpile !== null && !world.hasComponent(v.stockpile as Entity, Stockpile))
    fail('stockpile is not a stockpile');

  const jobs = plain(v.jobs, 'jobs');
  const loadJobs = plain(v.loadJobs, 'loadJobs');
  const civic = plain(v.civic, 'civic');
  const mood = v.lifeMood === null ? null : plain(v.lifeMood, 'lifeMood');
  return {
    world,
    villagers: of,
    tents,
    stockpile: v.stockpile as Entity | null,
    jobs: {
      hour: int(jobs.hour, 'jobs.hour'),
      frozen: bool(jobs.frozen, 'jobs.frozen'),
      of: list(jobs.of, 'jobs.of').map((raw, i) => {
        const [e, j] = pair(raw, `jobs.of[${i}]`);
        const job = plain(j, `job ${i}`);
        const [x, y] = pair(job.tile, `job ${i} tile`);
        return [
          entity(e, `job ${i} worker`),
          {
            workplace: int(job.workplace, `job ${i} workplace`),
            skill: str(job.skill, `job ${i} skill`) as Job['skill'],
            tile: [int(x, `job ${i} x`), int(y, `job ${i} y`)],
            ...(job.good === undefined ? {} : { good: str(job.good, `job ${i} good`) }),
          },
        ];
      }),
    },
    loadJobs: {
      jobs: list(loadJobs.jobs, 'loadJobs.jobs').map((raw, i) => {
        const [worker, job] = pair(raw, `loadJobs.jobs[${i}]`);
        return [int(worker, `load job ${i} worker`), int(job, `load job ${i}`)];
      }),
      owned: list(loadJobs.owned, 'loadJobs.owned').map((e) => int(e, 'an owned load job')),
    },
    lifeMood: mood && {
      day: int(mood.day, 'lifeMood.day'),
      records: int(mood.records, 'lifeMood.records'),
      population: int(mood.population, 'lifeMood.population'),
      offsets: list(mood.offsets, 'lifeMood.offsets').map((n) => num(n, 'a life mood')),
    },
    situationMood:
      v.situationMood === null
        ? null
        : list(v.situationMood, 'situationMood').map((raw) => {
            const [e, offset] = pair(raw, 'a situation mood');
            return [entity(e, 'a situation mood'), num(offset, 'a situation mood')];
          }),
    genealogyRng: Xoshiro128StarStar.validateState(v.genealogyRng as RngState),
    civic: {
      gathering: bool(civic.gathering, 'civic.gathering'),
      missingBurial: bool(civic.missingBurial, 'civic.missingBurial'),
      openTiles: list(civic.openTiles, 'civic.openTiles').map((raw) => {
        const [x, y] = pair(raw, 'an open tile');
        return [int(x, 'an open tile'), int(y, 'an open tile')];
      }),
    },
    roadTiles: list(v.roadTiles, 'roadTiles').map((t) => str(t, 'a road tile')),
    buildings: list(v.buildings, 'buildings').map((raw, i) => {
      const b = plain(raw, `building ${i}`);
      return {
        x: int(b.x, `building ${i} x`),
        y: int(b.y, `building ${i} y`),
        typeId: str(b.typeId, `building ${i} type`),
        state: str(b.state, `building ${i} state`),
      };
    }),
    disasterEvents: readDisasterEvents(v.disasterEvents),
  };
}

function readDisasterEvents(value: unknown): DisasterEvent[] {
  return list(value, 'disasterEvents').map((raw, i) => {
    const e = plain(raw, `disaster ${i}`);
    num(e.tick, `disaster ${i} tick`);
    str(e.type, `disaster ${i} type`);
    str(e.description, `disaster ${i} description`);
    return { ...e } as unknown as DisasterEvent;
  });
}
