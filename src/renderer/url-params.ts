import { TICKS_PER_DAY } from '../sim/config.js';
import { DEFAULT_SEED, OVERLAY_IDS, SPEEDS, type OverlayId, type Speed } from '../ui/types.js';
import type { RegionId } from '../ui/observer.js';

// Page URL parameters that put the game into a reproducible state: which world
// (seed), which moment (day, hour: the worker fast-forwards to it, simulating
// every tick), what is selected, which panel is open and which debug overlays
// are on. `npm run screenshot` drives the game through these.
//
//   ?seed=42&day=200&hour=12&select=villager:3&panel=statistics&debug=fertility,disease
//   ?day=495&hour=10&speed=3   fast-forward, then keep running at 3x
//   ?bench=500   (dev builds) a 500-villager world with the fps counter
//
// An invalid value never breaks the page: it is reported in `errors` and the
// default is used instead.

/** What `select=` picks: an entity by id, or a tile/tree by tile coordinates. */
export type UrlSelection =
  | { readonly kind: 'villager' | 'animal' | 'building'; readonly id: number }
  | { readonly kind: 'tile' | 'tree'; readonly x: number; readonly y: number };

export interface UrlParams {
  /** World seed. */
  readonly seed: number;
  /** Day (0-based) to fast-forward to, or null for no fast-forward. */
  readonly day: number | null;
  /** Hour of that day (0..23), or null for hour 0. */
  readonly hour: number | null;
  readonly select: UrlSelection | null;
  /** Observer panel to open. */
  readonly panel: RegionId | null;
  /** Debug overlays to switch on. */
  readonly debug: readonly OverlayId[];
  /** Performance bench (dev builds only): found the world with this many
   *  villagers and show the fps counter. null: a normal world. */
  readonly bench: number | null;
  /** Clock speed once the world is live (after any fast-forward). null: the
   *  default, see startSpeed(). */
  readonly speed: Speed | null;
}

export interface ParsedUrlParams {
  readonly params: UrlParams;
  /** One message per rejected parameter, naming it. */
  readonly errors: readonly string[];
}

const PANELS: readonly RegionId[] = ['inspector', 'chronicle', 'overlays', 'controls', 'statistics'];
const ID_KINDS = ['villager', 'animal', 'building'] as const;
const TILE_KINDS = ['tile', 'tree'] as const;
const HOURS_PER_DAY = 24;
/** Largest bench world: 10x the M8 target, so a typo cannot hang the page. */
export const MAX_BENCH_VILLAGERS = 5000;

/** A non-negative decimal integer that a double holds exactly, or null. */
function nonNegativeInt(raw: string): number | null {
  if (!/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) ? n : null;
}

function parseSelect(raw: string): UrlSelection | null {
  const colon = raw.indexOf(':');
  if (colon < 0) return null;
  const kind = raw.slice(0, colon);
  const rest = raw.slice(colon + 1);
  if ((ID_KINDS as readonly string[]).includes(kind)) {
    const id = nonNegativeInt(rest);
    return id === null ? null : { kind: kind as (typeof ID_KINDS)[number], id };
  }
  if ((TILE_KINDS as readonly string[]).includes(kind)) {
    const parts = rest.split(',');
    if (parts.length !== 2) return null;
    const x = nonNegativeInt(parts[0]);
    const y = nonNegativeInt(parts[1]);
    return x === null || y === null ? null : { kind: kind as (typeof TILE_KINDS)[number], x, y };
  }
  return null;
}

function parseDebug(raw: string): OverlayId[] | null {
  if (raw === 'all') return [...OVERLAY_IDS];
  // debug=1 is debug mode (the disaster menu, ui/debug-menu.ts), no overlays.
  if (raw === '1') return [];
  const ids = raw.split(',').filter((s) => s !== '');
  return ids.every((id) => (OVERLAY_IDS as readonly string[]).includes(id)) ? (ids as OverlayId[]) : null;
}

/** Parse a `location.search` string (with or without the leading `?`). */
export function parseUrlParams(search: string): ParsedUrlParams {
  const q = new URLSearchParams(search);
  const errors: string[] = [];
  /** Parse `key` with `parse`; record an error and return `fallback` when it fails. */
  function read<T>(key: string, parse: (raw: string) => T | null, fallback: T, expected: string): T {
    const raw = q.get(key);
    if (raw === null) return fallback;
    const value = parse(raw);
    if (value === null) {
      errors.push(`url param ${key}=${raw} is invalid: expected ${expected}`);
      return fallback;
    }
    return value;
  }
  const params: UrlParams = {
    seed: read('seed', nonNegativeInt, DEFAULT_SEED, 'a non-negative integer'),
    day: read('day', nonNegativeInt, null, 'a non-negative integer'),
    hour: read(
      'hour',
      (raw) => {
        const h = nonNegativeInt(raw);
        return h !== null && h < HOURS_PER_DAY ? h : null;
      },
      null,
      'an integer 0..23',
    ),
    select: read(
      'select',
      parseSelect,
      null,
      'villager:<id>, animal:<id>, building:<id>, tile:<x>,<y> or tree:<x>,<y>',
    ),
    panel: read(
      'panel',
      (raw) => ((PANELS as readonly string[]).includes(raw) ? (raw as RegionId) : null),
      null,
      PANELS.join(', '),
    ),
    debug: read('debug', parseDebug, [], `"all" or a comma list of ${OVERLAY_IDS.join(', ')}`),
    bench: read(
      'bench',
      (raw) => {
        const n = nonNegativeInt(raw);
        return n !== null && n >= 1 && n <= MAX_BENCH_VILLAGERS ? n : null;
      },
      null,
      `a villager count 1..${MAX_BENCH_VILLAGERS}`,
    ),
    speed: read(
      'speed',
      (raw) => {
        const n = nonNegativeInt(raw);
        return n !== null && (SPEEDS as readonly number[]).includes(n) ? (n as Speed) : null;
      },
      null,
      `one of ${SPEEDS.join(', ')}`,
    ),
  };
  return { params, errors };
}

/** Clock speed once the world is live: speed= when given; otherwise a
 *  requested date (?day=/?hour=) opens paused so a still screenshot shows that
 *  moment, and no date runs at 1x. A watched sequence passes speed= to keep
 *  the world running after the fast-forward. */
export function startSpeed(params: UrlParams): Speed {
  if (params.speed !== null) return params.speed;
  return targetTick(params) === null ? 1 : 0;
}

/** The sim tick to fast-forward to, or null when neither day nor hour is set. */
export function targetTick(params: UrlParams): number | null {
  if (params.day === null && params.hour === null) return null;
  return (params.day ?? 0) * TICKS_PER_DAY + ((params.hour ?? 0) * TICKS_PER_DAY) / HOURS_PER_DAY;
}
