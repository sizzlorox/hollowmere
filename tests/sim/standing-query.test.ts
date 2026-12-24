import { describe, expect, it } from 'vitest';
import { World } from '../../src/sim/ecs.js';
import { StandingQuery } from '../../src/sim/standing-query.js';

class Hat {
  constructor(..._args: unknown[]) {}
}
class Coat {
  constructor(..._args: unknown[]) {}
}

const dressed = new StandingQuery(Hat, Coat);
const ids = (world: World): number[] => dressed.rows(world).map(([entity]) => entity);

function dress(world: World): number {
  const e = world.createEntity();
  world.addComponent(e, Hat);
  world.addComponent(e, Coat);
  return e;
}

describe('StandingQuery', () => {
  it('hands out the same list as World.query until something comes or goes', () => {
    const world = new World();
    const a = dress(world);
    expect(dressed.rows(world)).toBe(world.query(Hat, Coat));
    const b = dress(world);
    expect(ids(world)).toEqual([a, b]);
    world.removeComponent(a, Coat);
    expect(ids(world)).toEqual([b]);
    world.destroyEntity(b);
    expect(ids(world)).toEqual([]);
  });

  it('answers for the world it is asked about, also when two are at the same version', () => {
    const one = new World();
    const two = new World();
    const a = dress(one);
    two.createEntity();
    const b = dress(two);
    expect(one.structureVersion).toBe(two.structureVersion);
    expect([ids(one), ids(two), ids(one)]).toEqual([[a], [b], [a]]);
  });
});
