/**
 * The versions of the save format, and how a file of an older one becomes one
 * of today. A change of format adds a step here, so players keep their towns.
 *
 * A step sees the file before anything has checked it: what does not look as
 * that version wrote it is passed on as it is, for load() to refuse.
 */
import { FOOD_POOL, unitKg } from '../sim/storage.js';
import { DISASTER_GRID_CENTRE, DISASTER_GRID_SIZE } from '../sim/town-types.js';

/** Increment whenever a field changes its place or meaning. A field that is
 *  only added is optional instead: load() says what a save without it gets. */
export const SAVE_SCHEMA_VERSION = 5;

type Plain = Record<string, unknown>;
const isPlain = (v: unknown): v is Plain => typeof v === 'object' && v !== null && !Array.isArray(v);
/** `from` with `change` made to its field `key`, when it has one. */
const changed = (from: unknown, key: string, change: (value: unknown) => unknown): unknown =>
  isPlain(from) && key in from ? { ...from, [key]: change(from[key]) } : from;
const each = (list: unknown, change: (entry: unknown) => unknown): unknown =>
  Array.isArray(list) ? list.map(change) : list;
/** A list of [key, value] pairs with `change` made to every value. */
const eachValue = (pairs: unknown, change: (value: unknown) => unknown): unknown =>
  each(pairs, (pair) => (Array.isArray(pair) ? [pair[0], change(pair[1])] : pair));

const weighedByUnit = (items: unknown): unknown =>
  each(items, (item) => (isPlain(item) ? { ...item, weightKg: unitKg(String(item.type)) } : item));

/** Version 4 has the food pool among the economy's stocks, and `weightKg` of a
 *  carried item is that of one unit. Before, the pool was the state's `food`,
 *  and some loads had the weight of all of it. */
function toVersion4(state: unknown): unknown {
  if (!isPlain(state)) return state;
  const { food, ...rest } = state;
  const pooled = changed(rest, 'economy', (economy) =>
    changed(economy, 'stocks', (stocks) => (Array.isArray(stocks) ? [[FOOD_POOL, food], ...stocks] : stocks)),
  );
  const carried = changed(pooled, 'construction', (construction) =>
    changed(construction, 'carried', (loads) => eachValue(loads, weighedByUnit)),
  );
  return changed(carried, 'live', (live) =>
    changed(live, 'world', (world) =>
      changed(world, 'components', (components) =>
        changed(components, 'villager', (villagers) =>
          eachValue(villagers, (villager) => changed(villager, 'inventory', weighedByUnit)),
        ),
      ),
    ),
  );
}

/** The fire grid of version 4: its size, and the tile on the camp. */
const GRID_4 = { size: 12, centre: 6 };
/** No tile of any grid. */
const OFF_GRID = -1;

/** Version 5 has the fires on a grid as wide as any map, the camp in its
 *  middle. Before, the grid was 12x12 tiles round the camp. */
function toVersion5(state: unknown): unknown {
  const moved = (at: unknown): unknown => (typeof at === 'number' ? at - GRID_4.centre + DISASTER_GRID_CENTRE : at);
  const tile = (index: unknown): unknown => {
    if (typeof index !== 'number') return index;
    const { size, centre } = GRID_4;
    if (!Number.isInteger(index) || index < 0 || index >= size * size) return OFF_GRID;
    const [x, y] = [index % size, Math.floor(index / size)];
    return (y - centre + DISASTER_GRID_CENTRE) * DISASTER_GRID_SIZE + (x - centre + DISASTER_GRID_CENTRE);
  };
  return changed(state, 'disasters', (disasters) => {
    const burning = changed(disasters, 'burning', (fires) =>
      each(fires, (fire) => (Array.isArray(fire) ? [tile(fire[0]), ...fire.slice(1)] : fire)),
    );
    const burnt = changed(burning, 'burnt', (tiles) => each(tiles, tile));
    return changed(burnt, 'pending', (events) =>
      each(events, (event) => changed(changed(event, 'x', moved), 'y', moved)),
    );
  });
}

/** By the version it reads: the step to the next one. */
const STEPS: Readonly<Record<number, (state: unknown) => unknown>> = { 3: toVersion4, 4: toVersion5 };

/** The town's `state` out of a save of `version`, in the format of today.
 *  Throws for a version nothing leads on from. */
export function upgradeState(version: number, state: unknown): unknown {
  if (version === SAVE_SCHEMA_VERSION) return state;
  if (!Object.hasOwn(STEPS, version)) {
    throw new Error(`load: unsupported save schema version ${version}; expected ${SAVE_SCHEMA_VERSION}`);
  }
  return upgradeState(version + 1, STEPS[version]!(state));
}
