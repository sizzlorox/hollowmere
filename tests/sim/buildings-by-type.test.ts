import { describe, expect, it } from 'vitest';
import { Building } from '../../src/sim/building.js';
import { buildingsOf } from '../../src/sim/buildings-by-type.js';
import { World } from '../../src/sim/ecs.js';
import { Position } from '../../src/sim/position.js';

function build(world: World, typeId: string, state = 'active'): number {
  const e = world.createEntity();
  world.addComponent(e, Building, { typeId, state });
  world.addComponent(e, Position, { x: e, y: 0 });
  return e;
}

const found = (world: World, typeId: string): number[] => buildingsOf(world, typeId).map(([entity]) => entity);

describe('the buildings of one kind', () => {
  it('are listed in entity order, ordered and ruined ones too, and no other kind', () => {
    const world = new World();
    const first = build(world, 'field', 'planned');
    const mill = build(world, 'mill');
    const second = build(world, 'field', 'ruin');
    expect(found(world, 'field')).toEqual([first, second]);
    expect(found(world, 'mill')).toEqual([mill]);
    expect(found(world, 'quarry')).toEqual([]);
  });

  it('follow every building that comes, goes or is replaced by another kind', () => {
    const world = new World();
    const house = build(world, 'woodenHouse');
    expect(found(world, 'woodenHouse')).toEqual([house]);
    const next = build(world, 'woodenHouse');
    expect(found(world, 'woodenHouse')).toEqual([house, next]);
    world.addComponent(house, Building, { typeId: 'stoneHouse' });
    expect(found(world, 'woodenHouse')).toEqual([next]);
    expect(found(world, 'stoneHouse')).toEqual([house]);
    world.destroyEntity(next);
    expect(found(world, 'woodenHouse')).toEqual([]);
  });
});
