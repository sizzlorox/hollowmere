/** The council's site search and the roads it lays: a building goes where its
 *  whole footprint is free ground, beside roads and never on one, and its road
 *  goes round water and buildings. */
import { describe, expect, it } from 'vitest';
import { buildingType } from '../../src/sim/building.js';
import { tilesUnder } from '../../src/sim/built-tiles.js';
import type { SiteContext } from '../../src/sim/council.js';
import { roadTo } from '../../src/sim/council-road.js';
import { bestSite, changedContext } from '../../src/sim/council-site.js';
import { tileKey } from '../../src/sim/position.js';
import { generateWorld } from '../../src/sim/worldgen.js';

const land = generateWorld(42).tiles.filter((t) => t.terrain !== 'water' && !t.river && !t.lake);
const base: SiteContext = {
  homes: [{ x: 124, y: 128 }],
  storage: [],
  resources: [],
  roads: new Set(),
  buildings: [],
  canPave: () => true,
  purpose: 'field',
  candidates: land,
};
const NONE: ReadonlySet<number> = new Set();
const field = buildingType('field');
const house = buildingType('woodenHouse');
const under = (site: { x: number; y: number }, type = house): Set<number> =>
  tilesUnder([{ x: site.x, y: site.y, footprint: type.footprint }]);

describe('a changed site context', () => {
  it('has the changes, and lists the candidates only when they are asked for', () => {
    let listed = 0;
    const lazy = Object.defineProperty({ ...base }, 'candidates', { enumerable: true, get: () => (listed++, land) });
    const { homes, buildings, purpose, canPave, ...rest } = Object.getOwnPropertyDescriptors(
      changedContext(changedContext(lazy, { buildings: [{ x: 1, y: 2 }] }), { purpose: 'house' }),
    );
    expect([homes.value, buildings.value, purpose.value]).toEqual([base.homes, [{ x: 1, y: 2 }], 'house']);
    expect(canPave.value).toBe(base.canPave);
    expect(listed).toBe(0);
    expect(rest.candidates.get!()).toBe(land);
    expect(listed).toBe(1);
  });
});

describe('the best site', () => {
  it.each([field, house])('$id: moves off every tile that is no candidate or was claimed at this meeting', (type) => {
    const best = bestSite(type, base, NONE)!;
    for (const f of type.footprint) {
      const blocked = tileKey(best.x + f.dx, best.y + f.dy);
      const without = land.filter((t) => tileKey(t.x, t.y) !== blocked);
      for (const moved of [
        bestSite(type, { ...base, candidates: without }, NONE)!,
        bestSite(type, base, new Set([blocked])),
      ]) {
        expect(moved).not.toBeNull();
        expect(under(moved!, type).has(blocked)).toBe(false);
      }
    }
  });

  it('is none when no free ground is as large as the building', () => {
    const strip = land.filter((t) => t.y === 128);
    expect(bestSite(field, { ...base, candidates: strip }, NONE)).not.toBeNull();
    expect(bestSite(house, { ...base, candidates: strip }, NONE)).toBeNull();
  });
});

describe('the road to a new building', () => {
  const at = { x: 10, y: 10 };
  const from = (x: number, y: number): SiteContext => ({ ...base, homes: [], roads: new Set([`${x},${y}`]) });

  it('runs tile by tile from the nearest road up to the house, not under it', () => {
    const road = roadTo(at, house, from(10, 5), NONE);
    expect(road).toEqual(['10,6', '10,7', '10,8', '10,9']);
  });

  it('goes round what cannot be paved and what this meeting has claimed', () => {
    const wall = tilesUnder([9, 10, 11, 12].map((x) => ({ x, y: 7 })));
    const walled = { ...from(10, 5), canPave: (x: number, y: number) => !wall.has(tileKey(x, y)) };
    for (const road of [roadTo(at, house, walled, NONE), roadTo(at, house, from(10, 5), wall)]) {
      const tiles = ['10,5', ...road].map((key) => key.split(',').map(Number));
      const [x, y] = tiles.at(-1)!;
      expect(under(at).has(tileKey(x, y + 1)) || under(at).has(tileKey(x + 1, y))).toBe(true);
      for (let i = 1; i < tiles.length; i++) {
        const [[ax, ay], [bx, by]] = [tiles[i - 1], tiles[i]];
        expect(Math.abs(ax - bx) + Math.abs(ay - by)).toBe(1);
        expect(wall.has(tileKey(bx, by))).toBe(false);
      }
    }
  });

  it('is none for a building already beside a road, or cut off from every road', () => {
    expect(roadTo(at, house, from(12, 11), NONE)).toEqual([]);
    expect(roadTo(at, house, { ...from(10, 5), canPave: () => false }, NONE)).toEqual([]);
  });
});
