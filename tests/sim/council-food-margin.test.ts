import { describe, it, expect } from 'vitest';
import { Council, type TownBoardKnowledge } from '../../src/sim/council.js';

// M4 (docs/devlog/29): seed 4 kept 2 fields for four years while the town grew
// from 8 to 21. Two fields make 66 kg a month and 21 people eat 63, so the
// forecast saw no shortfall, and the founding store hid the gap until two failed
// harvests in a row emptied it; 20 of 24 starved, most of them children. Fields
// are planned for the town's mouths plus a margin for rot and bad years. The
// margin scales with mouths, not with the store, so a full granary does not
// order farms without end (docs/devlog/27 bug 4).

function board(population: number, foodStock: number, farms: number): TownBoardKnowledge {
  return {
    tick: 0,
    year: 4,
    month: 2,
    season: 0,
    population,
    stocks: new Map([['food', foodStock]]),
    consumptionPerMonth: new Map([['food', population * 0.1 * 30]]),
    productionPerMonth: new Map([['food', (farms * 400) / 12]]),
    housingCapacity: 100,
    housingOccupied: population,
  };
}

function projects(b: TownBoardKnowledge): string[] {
  const council = new Council(1); // the shipped tuning (data/sim.json council)
  return council
    .act(b.tick, b, council.prioritise(council.assess(b), b))
    .filter((d) => d.type === 'project')
    .map((d) => d.projectId ?? '');
}

describe('council: fields for mouths plus a margin', () => {
  it('orders a field when the fields only just cover what the town eats, even with a full store', () => {
    // Seed 4, year 4: 21 people, 2 fields, 1451 kg in store.
    expect(projects(board(21, 1451, 2))).toContain('expand-farming');
  });

  it('orders none when the fields cover the town with the margin to spare', () => {
    expect(projects(board(21, 1451, 4))).not.toContain('expand-farming');
  });

  it('a full granary alone never orders fields: the margin follows mouths, not the store', () => {
    expect(projects(board(21, 50_000, 4))).not.toContain('expand-farming');
  });
});
