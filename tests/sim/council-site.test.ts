/** The council's site search and roads: a building type that keeps off roads
 *  goes beside one, any other may take the road tile itself. */
import { describe, expect, it } from 'vitest';
import { buildingType } from '../../src/sim/building.js';
import type { SiteContext } from '../../src/sim/council.js';
import { bestSite, changedContext } from '../../src/sim/council-site.js';
import { generateWorld } from '../../src/sim/worldgen.js';

const land = generateWorld(42).tiles.filter((t) => t.terrain !== 'water' && !t.river && !t.lake);
const base: SiteContext = {
  homes: [{ x: 124, y: 128 }],
  storage: [],
  resources: [],
  roads: new Set(),
  buildings: [],
  purpose: 'field',
  candidates: land,
};
const at = (site: { x: number; y: number }): string => `${site.x},${site.y}`;

describe('a changed site context', () => {
  it('has the changes, and lists the candidates only when they are asked for', () => {
    let listed = 0;
    const lazy = Object.defineProperty({ ...base }, 'candidates', { enumerable: true, get: () => (listed++, land) });
    const { homes, buildings, purpose, ...rest } = Object.getOwnPropertyDescriptors(
      changedContext(changedContext(lazy, { buildings: [{ x: 1, y: 2 }] }), { purpose: 'house' }),
    );
    expect([homes.value, buildings.value, purpose.value]).toEqual([base.homes, [{ x: 1, y: 2 }], 'house']);
    expect(listed).toBe(0);
    expect(rest.candidates.get!()).toBe(land);
    expect(listed).toBe(1);
  });
});

describe('siting and roads', () => {
  it('a field goes elsewhere when a road takes its best tile; the same type without the rule stays on it', () => {
    const field = buildingType('field');
    const free = bestSite(field, base, new Set())!;
    const crossed = { ...base, roads: new Set([at(free)]) };
    expect(at(bestSite({ ...field, keepsOffRoads: false }, crossed, new Set())!)).toBe(at(free));
    const moved = bestSite(field, crossed, new Set());
    expect(moved).not.toBeNull();
    expect(at(moved!)).not.toBe(at(free));
  });
});
