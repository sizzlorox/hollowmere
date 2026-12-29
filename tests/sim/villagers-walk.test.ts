/**
 * Seen in the running game (wololo app step app-day495-work-running, seed 42,
 * day 495 10:00 at 3x for 30 s, about 4 game days): every villager stayed on
 * exactly the same pixel. In the sim every worker held goal 'work' on its job
 * tile day and night: needs never fell below the motive threshold, so 'work'
 * was the only goal ever chosen, and nobody went home to sleep.
 *
 * The brief wants settlers walking to jobs and home. Over 4 game days, read
 * every tick:
 *  - every worker living 3+ tiles from its job travels between stops (stands of
 *    30+ game minutes) that far apart several times: real trips, not a wobble
 *    beside one building. How many live that far is the town's layout;
 *  - every worker, also one living next door to its job, gets 3+ tiles from
 *    home and back once a day;
 *  - every move is one tile at a time (walked along a path, never a jump);
 *  - a worker sleeps at home at night and stands at its job by day.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { init, tick, fastForward } from '../../src/worker/index.js';
import { ww } from '../../src/worker/state.js';
import { TICKS_PER_DAY } from '../../src/sim/config.js';
import { Villager } from '../../src/sim/villager.js';
import { Position } from '../../src/sim/position.js';

const SEED = 42;
/** The app step's date: day 495, 10:00. */
const START_TICK = 495 * TICKS_PER_DAY + 10 * 60;
const DAYS = 4;
/** Standing this many game minutes on one tile is a stop (at work, at home). */
const STOP_TICKS = 30;
/** Two stops at least this far apart (Chebyshev) make a trip, not a wobble. */
const TRIP_TILES = 3;
/** A walker makes at least this many trips in 4 days (out and back, twice). */
const MIN_TRIPS = 4;

interface Track {
  /** Tile it stands on, and since which tick. */
  tile: [number, number];
  since: number;
  /** The last stop, once one was made. */
  lastStop: [number, number] | null;
  trips: number;
  stops: Set<string>;
  /** Been TRIP_TILES or more from home since it last stood there. */
  away: boolean;
  /** Times it came home from TRIP_TILES or more away. */
  outings: number;
}

const chebyshev = (a: readonly [number, number], b: readonly [number, number]): number =>
  Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]));

describe(`seed ${SEED} from day 495 10:00: villagers walk between work and home (${DAYS} game days)`, () => {
  const tracks = new Map<number, Track>();
  const jumps: string[] = [];
  /** Each worker at the start, and how far its home is from its job. */
  const commutes = new Map<number, number>();
  /** Worker samples at 02:00 (asleep) and 11:00 (working), and where they stood. */
  let nightSamples = 0;
  let nightAtHome = 0;
  let daySamples = 0;
  let dayAtJob = 0;

  beforeAll(() => {
    init(SEED);
    fastForward(START_TICK);
    const world = ww.settlement!.agentView().world;
    for (const [entity, v] of world.query(Villager)) {
      if (v.dead || v.workplace === null) continue;
      const job = ww.settlement!.jobTileOf(entity);
      commutes.set(entity, v.homeTile && job ? chebyshev(v.homeTile, job) : 0);
    }

    for (let t = 1; t <= DAYS * TICKS_PER_DAY; t++) {
      tick();
      const now = START_TICK + t;
      const minute = now % TICKS_PER_DAY;
      for (const [entity, v, pos] of world.query(Villager, Position)) {
        if (v.dead) continue;
        const here: [number, number] = [pos.x, pos.y];
        let tr = tracks.get(entity);
        if (!tr) {
          tr = { tile: here, since: now, lastStop: null, trips: 0, stops: new Set(), away: false, outings: 0 };
          tracks.set(entity, tr);
          continue;
        }
        if (v.homeTile) {
          const fromHome = chebyshev(v.homeTile, here);
          if (fromHome >= TRIP_TILES) tr.away = true;
          else if (fromHome === 0 && tr.away) {
            tr.away = false;
            tr.outings++;
          }
        }
        if (chebyshev(tr.tile, here) > 1) jumps.push(`tick ${now}: villager ${entity} jumped ${tr.tile} -> ${here}`);
        if (here[0] !== tr.tile[0] || here[1] !== tr.tile[1]) {
          tr.tile = here;
          tr.since = now;
        } else if (now - tr.since === STOP_TICKS) {
          tr.stops.add(`${here}`);
          if (tr.lastStop !== null && chebyshev(tr.lastStop, here) >= TRIP_TILES) tr.trips++;
          tr.lastStop = here;
        }
        if (v.workplace !== null && v.homeTile && (minute === 2 * 60 || minute === 11 * 60)) {
          const job = ww.settlement!.jobTileOf(entity);
          if (minute === 2 * 60) {
            nightSamples++;
            if (pos.x === v.homeTile[0] && pos.y === v.homeTile[1]) nightAtHome++;
          } else if (job) {
            daySamples++;
            if (pos.x === job[0] && pos.y === job[1]) dayAtJob++;
          }
        }
      }
    }
  }, 300_000);

  /** What the workers whose track fails `ok` did, for the failure message. */
  const failing = (ids: number[], ok: (t: Track) => boolean): string[] =>
    ids
      .filter((id) => !ok(tracks.get(id)!))
      .map((id) => {
        const t = tracks.get(id)!;
        return `${id}: ${t.trips} trips, ${t.stops.size} stops, ${t.outings} outings, home ${commutes.get(id)} from job`;
      });
  const commuters = (): number[] => [...commutes].filter(([, far]) => far >= TRIP_TILES).map(([id]) => id);

  it('the town has workers and commuters to watch (the check is not vacuous)', () => {
    expect(commutes.size).toBeGreaterThanOrEqual(6);
    expect(commuters().length).toBeGreaterThanOrEqual(4);
  });

  it(`every worker living ${TRIP_TILES}+ tiles from its job makes ${MIN_TRIPS}+ trips that far between stops`, () => {
    expect(failing(commuters(), (t) => t.trips >= MIN_TRIPS)).toEqual([]);
  });

  it(`every worker gets ${TRIP_TILES}+ tiles from home and back once a day`, () => {
    expect(failing([...commutes.keys()], (t) => t.outings >= DAYS)).toEqual([]);
  });

  it('every move is one tile: villagers walk a path, never jump', () => {
    expect(jumps.slice(0, 8)).toEqual([]);
  });

  it('workers sleep at home at night and stand at their job by day', () => {
    expect(nightSamples).toBeGreaterThan(0);
    expect(daySamples).toBeGreaterThan(0);
    expect(nightAtHome / nightSamples).toBeGreaterThanOrEqual(0.75);
    expect(dayAtJob / daySamples).toBeGreaterThanOrEqual(0.5);
  });
});
