/** Saves in an older format. tests/saves/version-3-mid-haul.save was written by
 *  the game at commit d2aecb0: seed 42, tick 716, two loggers each on their way
 *  to the yard with 7 logs. It lists the food pool beside the economy, and a
 *  carried item's `weightKg` is the weight of the whole load. */
import { readFileSync } from 'node:fs';
import { gunzipSync, gzipSync } from 'node:zlib';
import { beforeEach, describe, expect, it } from 'vitest';
import { unitKg } from '../src/sim/storage.js';
import { Villager } from '../src/sim/villager.js';
import { init, load, save, SAVE_SCHEMA_VERSION, tick } from '../src/worker/index.js';
import { ww } from '../src/worker/state.js';

const OLD = readFileSync(new URL('./saves/version-3-mid-haul.save', import.meta.url));
const LOAD_KG = 7 * unitKg('log');

const unpack = (bytes: Uint8Array): any => JSON.parse(gunzipSync(bytes).toString('utf8'));
/** The old file with `change` made to it. */
function oldFile(change: (file: any) => void): Uint8Array {
  const file = unpack(OLD);
  change(file);
  return gzipSync(JSON.stringify(file));
}
const withoutLiveTown = (): Uint8Array => oldFile((file) => delete file.state.live);

const carriers = (): Villager[] =>
  [...ww.settlement!.world.query(Villager)].map(([, v]) => v).filter((v) => v.inventory.length > 0);

beforeEach(() => init(7));

describe('a version 3 save', () => {
  it('is what this file says it is', () => {
    const { version, state } = unpack(OLD);
    expect(version).toBe(3);
    expect(state.food).toBe(1989);
    expect(state.economy.stocks.map(([id]: [string]) => id)).not.toContain('food');
    expect(state.construction.carried.map(([, items]: [number, unknown]) => items)).toEqual(
      Array(2).fill([{ type: 'log', quantity: 7, weightKg: LOAD_KG }]),
    );
  });

  it.each([
    ['with the live town', () => OLD],
    ['without it', withoutLiveTown],
  ])('%s loads its food, and loads in flight at their true weight', async (_name, bytes) => {
    await load(bytes());
    expect(ww.settlement!.state.food).toBe(1989);
    expect(ww.settlement!.economy.getStock('log')).toBe(54);
    expect(carriers().map((v) => v.carriedWeightKg())).toEqual([LOAD_KG, LOAD_KG]);
  });

  it('plays on: the loads are put down, and the town saves in the format of today', async () => {
    await load(OLD);
    const loaded = new Set(carriers());
    for (let t = 0; t < 120; t++) tick();
    expect(
      [...loaded].filter((v) => v.inventory.some((i) => i.type === 'log' && i.weightKg !== unitKg('log'))),
    ).toEqual([]);
    const again = unpack(await save());
    expect(again.version).toBe(SAVE_SCHEMA_VERSION);
    expect(again.state).not.toHaveProperty('food');
    expect(new Map(again.state.economy.stocks).get('food')).toBe(ww.settlement!.state.food);
  });

  it('has the fires of its 12x12 grid round the camp burn on where they were', async () => {
    const tile = (gx: number, gy: number): number => gy * 12 + gx;
    await load(
      oldFile((file) => {
        file.state.disasters.burning = [
          [tile(5, 6), 2],
          [tile(0, 11), 1],
        ];
        file.state.disasters.burnt = [tile(7, 4)];
        file.state.disasters.pending = [
          { type: 'fire', tick: 1, dayOfYear: 0, season: 0, severity: 1, x: 5, y: 6, description: 'fire breaks out' },
        ];
      }),
    );
    const town = ww.settlement!;
    const { x, y } = town.getCamp();
    expect(town.getBurningTiles()).toEqual([
      { x: x - 1, y },
      { x: x - 6, y: y + 5 },
    ]);
    const { burnt, pending } = town.disasters.getState();
    const width = town.disasters.gridWidth;
    expect(burnt.map((i) => town.disasterToWorld(i % width, Math.floor(i / width)))).toEqual([{ x: x + 1, y: y - 2 }]);
    expect(pending.map((e) => town.disasterToWorld(e.x!, e.y!))).toEqual([{ x: x - 1, y }]);
  });

  it.each([
    ['a fire off its 12x12 grid', (file: any) => (file.state.disasters.burning = [[144, 1]])],
    ['burnt ground off its 12x12 grid', (file: any) => (file.state.disasters.burnt = [150])],
    ['negative food', (file: any) => (file.state.food = -5)],
    ['no food', (file: any) => delete file.state.food],
    ['a carried load of an unreadable kind', (file: any) => (file.state.construction.carried[0][1] = [null])],
    ['no state', (file: any) => delete file.state],
    ['a live town that is no object', (file: any) => (file.state.live = 5)],
  ])('with %s is refused and leaves the running town alone', async (_name, change) => {
    const before = JSON.stringify(ww.settlement!.getState());
    await expect(load(oldFile(change))).rejects.toThrow(/setState/);
    expect(JSON.stringify(ww.settlement!.getState())).toBe(before);
  });
});

/** The first load in the hands of a villager of the live town. */
const liveLoad = (file: any): any =>
  file.state.live.world.components.villager.find(([, v]: [number, any]) => v.inventory.length > 0)[1].inventory[0];

describe.each([3, SAVE_SCHEMA_VERSION])('a version %i save, spoiled by hand', (version) => {
  let file: any;
  beforeEach(async () => {
    await load(OLD);
    file = unpack(version === 3 ? OLD : await save());
    expect(file.version).toBe(version);
    init(7);
  });

  it.each<[string, RegExp, (file: any) => void]>([
    ['no economy', /economy\.setState: state must be an object/, (file) => delete file.state.economy],
    [
      'an unknown good in the books',
      /unknown stock item "moonstone"/,
      (file) => file.state.economy.stocks.push(['moonstone', 3]),
    ],
    [
      'an unknown good on its way',
      /construction carried 0 item 0 .*"moonstone" is unknown/,
      (file) => (file.state.construction.carried[0][1][0].type = 'moonstone'),
    ],
    [
      'an unknown good in the hands of the live town',
      /world has a load whose .*"moonstone" is unknown/,
      (file) => (liveLoad(file).type = 'moonstone'),
    ],
    [
      'a load of the live town with no amount',
      /world has a load whose quantity/,
      (file) => (liveLoad(file).quantity = null),
    ],
  ])('with %s is refused by name and leaves the running town alone', async (_name, message, spoil) => {
    spoil(file);
    const before = JSON.stringify(ww.settlement!.getState());
    await expect(load(gzipSync(JSON.stringify(file)))).rejects.toThrow(message);
    expect(JSON.stringify(ww.settlement!.getState())).toBe(before);
  });
});
