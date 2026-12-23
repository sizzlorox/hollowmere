import { describe, expect, it } from 'vitest';
import { CostGrid } from '../../src/sim/pathfind.js';

describe('CostGrid.minCost follows tile changes', () => {
  it('is the cheapest walkable tile after each setTile, not the first answer', () => {
    const grid = new CostGrid(4, 4, () => ({ walkable: true, cost: 2 }));
    expect(grid.minCost()).toBe(2);

    grid.setTile(1, 1, { walkable: true, cost: 0.5 }); // a road
    expect(grid.minCost()).toBe(0.5);

    grid.setTile(1, 1, { walkable: false, cost: 0 }); // built over
    expect(grid.minCost()).toBe(2);
  });

  it('is 1 with nothing walkable, and drops once a tile opens', () => {
    const grid = new CostGrid(2, 2, () => ({ walkable: false, cost: 0 }));
    expect(grid.minCost()).toBe(1);
    grid.setTile(0, 0, { walkable: true, cost: 3 });
    expect(grid.minCost()).toBe(3);
  });
});
