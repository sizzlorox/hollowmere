/**
 * A 12-year probe of seeds 42 and 3 never built a fisher's or a forager's hut,
 * though both have water and meadow in reach. Now their councils order both in
 * the first year, and the chronicle row of each order leads to its hut.
 */
import { describe, expect, it } from 'vitest';
import { Building } from '../../src/sim/building.js';
import { TICKS_PER_DAY } from '../../src/sim/config.js';
import { gatheringOf } from '../../src/sim/systems/gathering.js';
import { buildChronicleEntries, jumpTarget } from '../../src/ui/chronicle.js';
import type { SimBindings } from '../../src/ui/types.js';
import { init, tick } from '../../src/worker/index.js';
import { ww } from '../../src/worker/state.js';

/** The last order is given on day 210 and takes some days to build. */
const DAYS = 240;

describe.each([42, 3])('seed %i as played', (seed) => {
  it('has both huts up and working within the first year', () => {
    init(seed);
    for (let t = 0; t < DAYS * TICKS_PER_DAY; t++) tick();
    const s = ww.settlement!;
    const huts = [...s.world.query(Building)]
      .filter(([, b]) => /^(fisher|forager)Hut$/.test(b.typeId))
      .map(([, b]) => `${b.typeId} ${b.state}`);
    expect(huts.sort()).toEqual(['fisherHut active', 'foragerHut active']);
    const { brought } = gatheringOf(s)!;
    expect(brought.fish).toBeGreaterThan(20);
    expect(brought.wildFood).toBeGreaterThan(20);

    const sites = s.getBuildingSites();
    const sim = {
      chronicle: () => ww.council!.chronicle(),
      buildings: () => sites.map((b, id) => ({ id, typeId: b.typeId, x: b.x, y: b.y })),
      villagers: () => [],
      villagerPosition: () => null,
      townEvents: () => [],
      disasterEvents: () => [],
      yearlyRecords: () => [],
      deceased: () => [],
    } as unknown as SimBindings;
    const row = buildChronicleEntries(sim, 'council').find((e) => /orders build-fisherHut/.test(e.decision))!;
    expect(row.reasons.join(' ')).toMatch(/fishing water in reach.*food groups/);
    expect(jumpTarget(row)).toBe(`building:${sites.findIndex((b) => b.typeId === 'fisherHut')}`);
  }, 120_000);
});
