/** A barter in a town with no room left: what the chronicle says the town got,
 *  it got. */
import { describe, expect, it } from 'vitest';
import type { Deal } from '../../src/sim/barter.js';
import { Settlement } from '../../src/sim/settlement.js';
import { unitKg } from '../../src/sim/storage.js';
import { traderOf } from '../../src/sim/systems/trader.js';
import { generateWorld } from '../../src/sim/worldgen.js';

describe('a barter with full stores', () => {
  it('brings in all that was paid for, heavier than the payment as it may be', () => {
    const town = new Settlement(42, generateWorld(42));
    town.economy.putBack('tool', 10);
    town.economy.putBack('log', 1_000_000);
    town.economy.putBack('stone', 1_000_000);
    const grain = town.economy.getStock('grain');
    const deal: Deal = { paid: [{ id: 'tool', units: 2 }], bought: [{ id: 'grain', units: 40 }] };
    expect(40 * unitKg('grain')).toBeGreaterThan(2 * unitKg('tool') + 1);

    const trader = traderOf(town) as unknown as { exchange(visit: { pack: unknown[] }, deal: Deal): void };
    trader.exchange({ pack: [{ id: 'grain', units: 40 }] }, deal);

    expect(town.economy.getStock('grain') - grain).toBeCloseTo(40, 6);
  });
});
