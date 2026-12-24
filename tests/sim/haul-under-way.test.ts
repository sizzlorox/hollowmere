import { describe, it, expect } from 'vitest';
import { World } from '../../src/sim/ecs.js';
import { HaulJob } from '../../src/sim/haul.js';
import { haulsUnderWay } from '../../src/sim/haul-under-way.js';

describe('haulsUnderWay', () => {
  it('keeps assigned and carrying jobs in entity order, and drops delivered ones', () => {
    const world = new World();
    const jobs = (['delivered', 'carrying', 'delivered', 'assigned'] as const).map((state) => {
      const entity = world.createEntity();
      world.addComponent(entity, HaulJob).state = state;
      return entity;
    });
    const underWay = (): number[] => haulsUnderWay(world.query(HaulJob)).map(([entity]) => entity);
    expect(underWay()).toEqual([jobs[1], jobs[3]]);

    // A worker's load job is reused: its next load puts it back under way.
    world.getComponent(jobs[0], HaulJob)!.state = 'carrying';
    world.getComponent(jobs[3], HaulJob)!.state = 'delivered';
    expect(underWay()).toEqual([jobs[0], jobs[1]]);

    for (const job of jobs) world.getComponent(job, HaulJob)!.state = 'delivered';
    expect(underWay()).toEqual([]);
  });
});
